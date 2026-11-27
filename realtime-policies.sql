-- Fixes "infinite recursion detected in policy for relation ConversationParticipant".
-- cp_select asked "am I in this conversation?" by querying ConversationParticipant — the very table it protects —
-- and every other SELECT policy (Message, Conversation, MessageReaction) asked the same question through that
-- table, so the first read as a signed-in user looped. Nothing noticed because clients only ever read through the
-- SECURITY DEFINER fc_* functions; Realtime reads as the user, so it hit the loop.
--
-- The membership test now lives in a SECURITY DEFINER function (runs as the owner, bypasses RLS, so no loop).
-- It is the ONLY familychat function authenticated may execute.
--
-- ROLLBACK: re-create the previous policies from push/permissions history, or simply
--   REVOKE SELECT ON familychat."Message", familychat."MessageReaction", familychat."MessageStatus",
--                    familychat."Conversation" FROM authenticated;

BEGIN;

CREATE OR REPLACE FUNCTION familychat.fc_is_member(p_conv_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM "ConversationParticipant" cp
    WHERE cp."conversationId" = p_conv_id AND cp."userId" = auth.uid()::text AND cp."leftAt" IS NULL);
$$;
REVOKE EXECUTE ON FUNCTION familychat.fc_is_member(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION familychat.fc_is_member(text) TO authenticated;

DROP POLICY IF EXISTS cp_select ON familychat."ConversationParticipant";
CREATE POLICY cp_select ON familychat."ConversationParticipant" FOR SELECT TO authenticated
  USING ("userId" = auth.uid()::text OR familychat.fc_is_member("conversationId"));

DROP POLICY IF EXISTS conv_select ON familychat."Conversation";
CREATE POLICY conv_select ON familychat."Conversation" FOR SELECT TO authenticated
  USING (familychat.fc_is_member(id));

DROP POLICY IF EXISTS msg_select ON familychat."Message";
DROP POLICY IF EXISTS conv_members_can_read_messages ON familychat."Message";
CREATE POLICY msg_select ON familychat."Message" FOR SELECT TO authenticated
  USING (NOT ("deletedFor" @> ARRAY[auth.uid()::text]) AND familychat.fc_is_member("conversationId"));

DROP POLICY IF EXISTS react_select ON familychat."MessageReaction";
CREATE POLICY react_select ON familychat."MessageReaction" FOR SELECT TO authenticated
  USING (familychat.fc_is_member((SELECT m."conversationId" FROM familychat."Message" m WHERE m.id = "messageId")));

COMMIT;
