-- "Saved messages": a private chat with yourself (like WhatsApp's "Message yourself") for links, photos and notes.
-- It is an ordinary one-member group flagged with description '__saved__'. Created on demand, one per user.

CREATE OR REPLACE FUNCTION public.fc_get_or_create_saved()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'auth'
AS $function$
DECLARE
  v_me text := auth.uid()::text;
  v_conv_id text;
BEGIN
  PERFORM familychat.fc_require_active();

  SELECT c.id INTO v_conv_id
  FROM "Conversation" c
  JOIN "ConversationParticipant" cp ON cp."conversationId" = c.id AND cp."userId" = v_me
  WHERE c."isGroup" = true AND c.description = '__saved__' AND c."createdBy" = v_me
  LIMIT 1;

  IF v_conv_id IS NULL THEN
    INSERT INTO "Conversation" (id, "isGroup", name, description, "createdBy", "createdAt", "updatedAt")
    VALUES (gen_random_uuid()::text, true, 'Saved messages', '__saved__', v_me, NOW(), NOW())
    RETURNING id INTO v_conv_id;

    INSERT INTO "ConversationParticipant" (id, "conversationId", "userId", role, "joinedAt")
    VALUES (gen_random_uuid()::text, v_conv_id, v_me, 'ADMIN', NOW());
  ELSE
    -- re-join if the user had left/archived it
    UPDATE "ConversationParticipant" SET "leftAt" = NULL, "archivedAt" = NULL
    WHERE "conversationId" = v_conv_id AND "userId" = v_me;
  END IF;

  RETURN jsonb_build_object('id', v_conv_id);
END;
$function$;

GRANT EXECUTE ON FUNCTION public.fc_get_or_create_saved() TO authenticated;

-- Nobody but the owner may ever be added to a Saved messages chat (it would expose private notes).
CREATE OR REPLACE FUNCTION familychat.fc_block_saved_members()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'familychat', 'public' AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM "Conversation" c WHERE c.id = NEW."conversationId" AND c.description = '__saved__' AND c."createdBy" <> NEW."userId") THEN
    RAISE EXCEPTION 'Saved messages is private - others cannot be added';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS fc_block_saved_members ON familychat."ConversationParticipant";
CREATE TRIGGER fc_block_saved_members BEFORE INSERT ON familychat."ConversationParticipant"
  FOR EACH ROW EXECUTE FUNCTION familychat.fc_block_saved_members();
