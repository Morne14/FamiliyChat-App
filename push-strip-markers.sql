-- Push text: hide Jarvis markers like [[jarvis-photo:...]] / [[jarvis-action:...]] (applied after push-trigger-mute.sql)
CREATE OR REPLACE FUNCTION familychat.send_push_notification()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'net', 'extensions'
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
      WHEN 'TEXT'  THEN COALESCE(LEFT(btrim(regexp_replace(CASE WHEN NEW.format = 'html' THEN familychat.fc_strip_html(NEW.content) ELSE NEW.content END, '\[\[jarvis-[a-z]+:[^]]*\]\]', '', 'g')), 120), 'New message')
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
        -- A chat the recipient muted (forever, or until a time that hasn't passed yet) must not push at all.
        AND NOT EXISTS (
          SELECT 1 FROM familychat."MutedConversation" mc
          WHERE mc."conversationId" = NEW."conversationId" AND mc."userId" = u.id
            AND (mc."mutedUntil" IS NULL OR mc."mutedUntil" > NOW()))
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
$function$
;
