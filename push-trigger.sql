-- ═══════════════════════════════════════════════════════════════════
-- FamilyChat — Push Notification Trigger (canonical, single source of
-- truth — this file previously disagreed with what was actually live;
-- this version was pulled from and re-applied to the live DB on 2026-10-31
-- and matches it exactly). Run in the Supabase SQL editor if rebuilding
-- from scratch: https://supabase.com/dashboard/project/pzbgpvihuqdhsoseiqko/sql/new
--
-- Realtime publication + RLS policy + pg_net extension (previously split
-- out into realtime-and-push-fix.sql, now folded in here) are included
-- below and are idempotent — safe to re-run.
-- ═══════════════════════════════════════════════════════════════════

-- ── 1. Add Message table to Supabase Realtime publication ───────────
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'familychat' AND tablename = 'Message'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE familychat."Message";
  END IF;
END $$;

-- ── 2. RLS SELECT policy so Realtime can filter events per user ─────
DROP POLICY IF EXISTS "conv_members_can_read_messages" ON familychat."Message";
CREATE POLICY "conv_members_can_read_messages" ON familychat."Message"
FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM familychat."ConversationParticipant" cp
    WHERE cp."conversationId" = "Message"."conversationId"
    AND cp."userId" = auth.uid()::text
    AND cp."leftAt" IS NULL
  )
);

-- ── 3. Enable pg_net extension (for push notifications) ─────────────
CREATE EXTENSION IF NOT EXISTS pg_net SCHEMA extensions;

-- ── 4. push_log: visibility for push attempts ────────────────────────
-- The previous trigger wrapped everything in `EXCEPTION WHEN OTHERS THEN
-- NULL`, so a genuine failure (bad token, net.http_post throwing, etc.)
-- was completely invisible — no log, no error, nothing. This table is
-- written to on every attempt (status 'sent' or 'error') so failures are
-- actually diagnosable. Message.id/conversationId are TEXT in this schema
-- (not native uuid), so these columns match that.
CREATE TABLE IF NOT EXISTS familychat.push_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  message_id text,
  conversation_id text,
  recipient_id text,
  status text NOT NULL,
  detail text
);

-- ── 5. Push notification trigger function ───────────────────────────
CREATE OR REPLACE FUNCTION familychat.send_push_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
DECLARE
  v_sender_name  text;
  v_conv_name    text;
  v_is_group     boolean;
  v_token        text;
  v_user_id      uuid;
  v_body         text;
  v_title        text;
BEGIN
  BEGIN
    SELECT name INTO v_sender_name FROM familychat."User" WHERE id = NEW."senderId";
    SELECT name, "isGroup" INTO v_conv_name, v_is_group
      FROM familychat."Conversation" WHERE id = NEW."conversationId";

    v_body := CASE NEW.type::text
      WHEN 'TEXT'  THEN COALESCE(LEFT(NEW.content, 120), 'New message')
      WHEN 'IMAGE' THEN '📷 Photo'
      WHEN 'VIDEO' THEN '🎥 Video'
      WHEN 'AUDIO' THEN '🎵 Voice message'
      WHEN 'FILE'  THEN '📎 File'
      ELSE 'New message'
    END;

    -- WhatsApp-style title: group pushes say "Sender in Group", DMs just say "Sender"
    v_title := CASE
      WHEN v_is_group AND v_conv_name IS NOT NULL AND v_conv_name != ''
        THEN COALESCE(v_sender_name, 'Someone') || ' in ' || v_conv_name
      ELSE COALESCE(v_sender_name, 'FamilyChat')
    END;

    FOR v_user_id, v_token IN
      SELECT u.id, u."pushToken"
      FROM familychat."ConversationParticipant" cp
      JOIN familychat."User" u ON u.id = cp."userId"
      WHERE cp."conversationId" = NEW."conversationId"
        AND cp."userId" != NEW."senderId"
        -- Someone who left the conversation should never be pushed again —
        -- the previous live trigger had no such check at all.
        AND cp."leftAt" IS NULL
        AND u."pushToken" IS NOT NULL
        AND u."notifyMessages" = true
        -- The Settings screen has had a "Group notifications" toggle for a
        -- while (persists fine to notifyGroups), but the trigger never once
        -- checked it — turning it off did nothing. This is that check.
        AND (NOT v_is_group OR u."notifyGroups" = true)
    LOOP
      -- Per-recipient try/catch: previously one bad token aborted the WHOLE
      -- loop (jumping straight to the outer handler), silently skipping
      -- every recipient after the one that failed. Now a single failure
      -- only affects that one recipient.
      BEGIN
        PERFORM net.http_post(
          url := 'https://exp.host/--/api/v2/push/send',
          body := jsonb_build_object(
            'to', v_token,
            'title', v_title,
            'body', v_body,
            'sound', 'default',
            'data', jsonb_build_object('conversationId', NEW."conversationId", 'messageId', NEW.id)
          ),
          headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb
        );
        INSERT INTO familychat.push_log (message_id, conversation_id, recipient_id, status)
        VALUES (NEW.id, NEW."conversationId", v_user_id::text, 'sent');
      EXCEPTION WHEN OTHERS THEN
        INSERT INTO familychat.push_log (message_id, conversation_id, recipient_id, status, detail)
        VALUES (NEW.id, NEW."conversationId", v_user_id::text, 'error', SQLERRM);
      END;
    END LOOP;

  EXCEPTION WHEN OTHERS THEN
    -- Catches failures in the lookups above (sender/conversation name) —
    -- still must never block the message insert itself.
    INSERT INTO familychat.push_log (message_id, conversation_id, status, detail)
    VALUES (NEW.id, NEW."conversationId", 'error', SQLERRM);
  END;

  RETURN NEW;
END;
$function$;

-- ── 6. Attach trigger to Message table ──────────────────────────────
DROP TRIGGER IF EXISTS on_new_message_push ON familychat."Message";
CREATE TRIGGER on_new_message_push
  AFTER INSERT ON familychat."Message"
  FOR EACH ROW
  EXECUTE FUNCTION familychat.send_push_notification();

-- ── Done ─────────────────────────────────────────────────────────────
-- Note: net.http_post() is fire-and-forget (pg_net queues the request and
-- delivers it asynchronously) — a 200 from Expo's /push/send only means
-- Expo *accepted* the request, not that it reached the device. Real
-- delivery errors only show up by later polling Expo's receipts API
-- (https://exp.host/--/api/v2/push/getReceipts) with the ticket ids
-- Expo returns, which nothing in this codebase does yet. Out of scope for
-- this fix, but worth knowing if "sent" in push_log doesn't match what the
-- user actually saw.
SELECT 'Push trigger (with per-recipient error logging + leftAt fix) installed.' AS result;
