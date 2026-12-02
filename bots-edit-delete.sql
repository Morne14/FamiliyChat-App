-- Deleting a bot now also takes its private chat out of the owner's chat list (its messages in groups stay).
CREATE OR REPLACE FUNCTION public.fc_revoke_bot(p_bot_id text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
BEGIN
  PERFORM familychat.fc_require_active();
  UPDATE "Bot" SET "revokedAt" = now() WHERE id = p_bot_id AND "ownerId" = auth.uid()::text AND "revokedAt" IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bot not found'; END IF;
  UPDATE "User" SET "isActive" = false WHERE id = p_bot_id;
  -- the owner's private chat with this bot disappears from the list
  UPDATE "ConversationParticipant" cp SET "leftAt" = NOW()
    WHERE cp."leftAt" IS NULL AND cp."userId" = auth.uid()::text
      AND EXISTS (SELECT 1 FROM "Conversation" c WHERE c.id = cp."conversationId" AND c."isGroup" = false)
      AND EXISTS (SELECT 1 FROM "ConversationParticipant" b WHERE b."conversationId" = cp."conversationId" AND b."userId" = p_bot_id);
  UPDATE "ConversationParticipant" SET "leftAt" = NOW() WHERE "userId" = p_bot_id AND "leftAt" IS NULL;
  DELETE FROM "BotUpdate" WHERE "botId" = p_bot_id;
END;
$function$;

-- tidy up bots that were deleted before this change: hide their private chats for the owner
UPDATE "ConversationParticipant" cp SET "leftAt" = NOW()
FROM "Bot" bt
WHERE bt."revokedAt" IS NOT NULL AND cp."userId" = bt."ownerId" AND cp."leftAt" IS NULL
  AND EXISTS (SELECT 1 FROM "Conversation" c WHERE c.id = cp."conversationId" AND c."isGroup" = false)
  AND EXISTS (SELECT 1 FROM "ConversationParticipant" b WHERE b."conversationId" = cp."conversationId" AND b."userId" = bt.id);

-- rename a bot (the username stays the same) and change its description
CREATE OR REPLACE FUNCTION public.fc_update_bot(p_bot_id text, p_name text, p_description text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
BEGIN
  PERFORM familychat.fc_require_active();
  IF btrim(coalesce(p_name, '')) = '' THEN RAISE EXCEPTION 'Give the bot a name'; END IF;
  IF length(btrim(p_name)) > 40 THEN RAISE EXCEPTION 'Name is too long (40 letters at most)'; END IF;
  UPDATE "Bot" SET description = nullif(btrim(coalesce(p_description, '')), '')
    WHERE id = p_bot_id AND "ownerId" = auth.uid()::text AND "revokedAt" IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bot not found'; END IF;
  UPDATE "User" SET name = btrim(p_name), about = nullif(btrim(coalesce(p_description, '')), ''), "updatedAt" = NOW() WHERE id = p_bot_id;
  RETURN jsonb_build_object('id', p_bot_id, 'name', btrim(p_name));
END;
$function$;
REVOKE ALL ON FUNCTION public.fc_update_bot(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fc_update_bot(text, text, text) TO authenticated;
