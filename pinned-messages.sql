-- Pinned messages: fc_pin_message existed but nothing could list or remove pins, so Pin was write-only.

BEGIN;

CREATE OR REPLACE FUNCTION public.fc_get_pinned_messages(p_conv_id text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', m.id, 'type', m.type, 'content', m.content,
    'senderName', u.name, 'pinnedAt', pm."pinnedAt"
  ) ORDER BY pm."pinnedAt" DESC), '[]'::jsonb)
  FROM "PinnedMessage" pm
  JOIN "Message" m ON m.id = pm."messageId"
  JOIN "User" u ON u.id = m."senderId"
  WHERE pm."conversationId" = p_conv_id
    AND m."deletedForEveryone" = false
    AND NOT (m."deletedFor" @> ARRAY[auth.uid()::text])
    AND EXISTS (SELECT 1 FROM "ConversationParticipant" cp
                WHERE cp."conversationId" = p_conv_id AND cp."userId" = auth.uid()::text AND cp."leftAt" IS NULL);
$function$;

CREATE OR REPLACE FUNCTION public.fc_unpin_message(p_conv_id text, p_msg_id text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "ConversationParticipant" cp
                 WHERE cp."conversationId" = p_conv_id AND cp."userId" = auth.uid()::text AND cp."leftAt" IS NULL) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  DELETE FROM "PinnedMessage" WHERE "conversationId" = p_conv_id AND "messageId" = p_msg_id;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.fc_get_pinned_messages(text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.fc_unpin_message(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fc_get_pinned_messages(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fc_unpin_message(text, text) TO authenticated, service_role;

COMMIT;
