-- Scheduled messages: write a message now, it is sent at the date/time you choose.
-- Text messages only (v1). Sent by a pg_cron job every minute; the app doesn't need to be open.

CREATE TABLE IF NOT EXISTS familychat."ScheduledMessage" (
  id               text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "userId"         text NOT NULL,
  "conversationId" text NOT NULL REFERENCES familychat."Conversation"(id) ON DELETE CASCADE,
  content          text NOT NULL,
  "replyToId"      text,
  "scheduledFor"   timestamptz NOT NULL,
  status           text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SENT','CANCELLED','FAILED')),
  error            text,
  "messageId"      text,
  "createdAt"      timestamptz NOT NULL DEFAULT now(),
  "sentAt"         timestamptz
);
CREATE INDEX IF NOT EXISTS scheduled_message_due_idx ON familychat."ScheduledMessage" (status, "scheduledFor");
CREATE INDEX IF NOT EXISTS scheduled_message_user_idx ON familychat."ScheduledMessage" ("userId", status);

-- Same model as the rest of the app: no direct table access, everything goes through the functions below.
ALTER TABLE familychat."ScheduledMessage" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON familychat."ScheduledMessage" FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.fc_schedule_message(p_conv_id text, p_content text, p_send_at timestamptz, p_reply_to_id text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth'
AS $function$
DECLARE
  v_me text := auth.uid()::text;
  v_id text;
BEGIN
  PERFORM familychat.fc_require_active();
  IF NOT EXISTS (SELECT 1 FROM "ConversationParticipant" cp
                 WHERE cp."conversationId" = p_conv_id AND cp."userId" = v_me AND cp."leftAt" IS NULL)
  THEN RAISE EXCEPTION 'Not a participant'; END IF;
  IF p_content IS NULL OR btrim(p_content) = '' THEN RAISE EXCEPTION 'Write a message first'; END IF;
  IF length(p_content) > 4000 THEN RAISE EXCEPTION 'Message is too long'; END IF;
  IF p_send_at IS NULL OR p_send_at < now() + interval '20 seconds' THEN RAISE EXCEPTION 'Pick a time in the future'; END IF;
  IF p_send_at > now() + interval '366 days' THEN RAISE EXCEPTION 'Pick a date within the next year'; END IF;
  IF (SELECT count(*) FROM "ScheduledMessage" WHERE "userId" = v_me AND status = 'PENDING') >= 50
  THEN RAISE EXCEPTION 'You already have 50 scheduled messages'; END IF;

  INSERT INTO "ScheduledMessage" ("userId", "conversationId", content, "replyToId", "scheduledFor")
  VALUES (v_me, p_conv_id, btrim(p_content), p_reply_to_id, p_send_at)
  RETURNING id INTO v_id;

  RETURN (SELECT jsonb_build_object('id', s.id, 'conversationId', s."conversationId", 'content', s.content,
                                    'scheduledFor', s."scheduledFor", 'status', s.status)
          FROM "ScheduledMessage" s WHERE s.id = v_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_get_scheduled_messages(p_conv_id text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth'
AS $function$
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', s.id, 'conversationId', s."conversationId", 'content', s.content,
                                        'scheduledFor', s."scheduledFor", 'status', s.status,
                                        'conversationName', c.name) ORDER BY s."scheduledFor")
    FROM "ScheduledMessage" s JOIN "Conversation" c ON c.id = s."conversationId"
    WHERE s."userId" = auth.uid()::text AND s.status = 'PENDING'
      AND (p_conv_id IS NULL OR s."conversationId" = p_conv_id)
  ), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_cancel_scheduled_message(p_id text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth'
AS $function$
BEGIN
  PERFORM familychat.fc_require_active();
  UPDATE "ScheduledMessage" SET status = 'CANCELLED'
  WHERE id = p_id AND "userId" = auth.uid()::text AND status = 'PENDING';
  IF NOT FOUND THEN RAISE EXCEPTION 'Scheduled message not found (it may already have been sent)'; END IF;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.fc_schedule_message(text, text, timestamptz, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fc_get_scheduled_messages(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fc_cancel_scheduled_message(text) TO authenticated;

-- Internal: called by pg_cron, never by the apps. Sends everything that is due, re-checking at SEND time that the
-- sender is still active, still in the chat, and (for a one-to-one chat) not blocked.
CREATE OR REPLACE FUNCTION familychat.fc_send_due_scheduled()
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth'
AS $function$
DECLARE
  r record; v_sent int := 0; v_is_group boolean; v_reply text; v_msg_id text;
BEGIN
  FOR r IN
    SELECT * FROM "ScheduledMessage"
    WHERE status = 'PENDING' AND "scheduledFor" <= now()
    ORDER BY "scheduledFor" LIMIT 200
    FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM "User" WHERE id = r."userId" AND "isActive" = true) THEN RAISE EXCEPTION 'Sender is no longer active'; END IF;
      IF NOT EXISTS (SELECT 1 FROM "ConversationParticipant" cp
                     WHERE cp."conversationId" = r."conversationId" AND cp."userId" = r."userId" AND cp."leftAt" IS NULL)
      THEN RAISE EXCEPTION 'Sender left the chat'; END IF;
      SELECT "isGroup" INTO v_is_group FROM "Conversation" WHERE id = r."conversationId";
      IF NOT COALESCE(v_is_group, false) AND EXISTS (
        SELECT 1 FROM "ConversationParticipant" cp
        JOIN "BlockedUser" b ON b."userId" = cp."userId" AND b."blockedId" = r."userId"
        WHERE cp."conversationId" = r."conversationId" AND cp."userId" <> r."userId" AND cp."leftAt" IS NULL)
      THEN RAISE EXCEPTION 'Blocked'; END IF;

      SELECT m.id INTO v_reply FROM "Message" m WHERE m.id = r."replyToId" AND m."conversationId" = r."conversationId";

      INSERT INTO "Message" (id,"conversationId","senderId",type,content,"replyToId","isForwarded","deletedForEveryone","deletedFor","createdAt","updatedAt")
      VALUES (gen_random_uuid()::text, r."conversationId", r."userId", 'TEXT', r.content, v_reply, false, false, '{}', NOW(), NOW())
      RETURNING id INTO v_msg_id;

      UPDATE "Conversation" SET "lastMessage" = r.content, "lastMessageAt" = NOW(), "updatedAt" = NOW() WHERE id = r."conversationId";
      UPDATE "ConversationParticipant" SET "archivedAt" = NULL WHERE "conversationId" = r."conversationId";
      UPDATE "ScheduledMessage" SET status = 'SENT', "messageId" = v_msg_id, "sentAt" = now() WHERE id = r.id;
      v_sent := v_sent + 1;
    EXCEPTION WHEN OTHERS THEN
      UPDATE "ScheduledMessage" SET status = 'FAILED', error = left(SQLERRM, 200) WHERE id = r.id;
    END;
  END LOOP;
  RETURN v_sent;
END;
$function$;

DO $$ BEGIN PERFORM cron.unschedule('fc-send-scheduled'); EXCEPTION WHEN OTHERS THEN NULL; END $$;
SELECT cron.schedule('fc-send-scheduled', '* * * * *', 'select familychat.fc_send_due_scheduled()');
