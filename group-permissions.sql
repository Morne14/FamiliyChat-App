-- Group admin rights + RPC hardening. Applied to the live Supabase project in one transaction.
-- Everything the app can do goes through these SECURITY DEFINER functions (anon/authenticated have
-- no table grants on the familychat schema), so the checks here ARE the permission model.

BEGIN;

-- ── Helpers (familychat schema: not exposed as RPC) ─────────────────────────────────────────────

CREATE OR REPLACE FUNCTION familychat.fc_is_group_admin(p_conv_id text, p_user text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM "ConversationParticipant" cp
    JOIN "Conversation" c ON c.id = cp."conversationId"
    WHERE cp."conversationId" = p_conv_id AND cp."userId" = p_user
      AND cp.role = 'ADMIN' AND cp."leftAt" IS NULL AND c."isGroup" = true);
$$;

-- A group must never be left without an admin: if the last one goes, the longest-standing member inherits.
CREATE OR REPLACE FUNCTION familychat.fc_ensure_group_admin(p_conv_id text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "ConversationParticipant"
             WHERE "conversationId" = p_conv_id AND "leftAt" IS NULL AND role = 'ADMIN') THEN
    RETURN;
  END IF;
  UPDATE "ConversationParticipant" SET role = 'ADMIN'
  WHERE id = (SELECT id FROM "ConversationParticipant"
              WHERE "conversationId" = p_conv_id AND "leftAt" IS NULL
              ORDER BY "joinedAt" ASC, id ASC LIMIT 1);
END;
$$;

-- ── Group management ────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fc_update_group(
  p_conv_id text, p_name text DEFAULT NULL, p_icon text DEFAULT NULL, p_description text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
BEGIN
  IF NOT familychat.fc_is_group_admin(p_conv_id, auth.uid()::text) THEN
    RAISE EXCEPTION 'Only group admins can edit this group';
  END IF;
  IF p_name IS NOT NULL AND btrim(p_name) = '' THEN
    RAISE EXCEPTION 'Group name cannot be empty';
  END IF;
  UPDATE "Conversation" SET
    name = COALESCE(p_name, name),
    icon = CASE WHEN p_icon IS NOT NULL THEN p_icon ELSE icon END,
    -- NULL = leave alone, '' = clear it (previously a description could never be cleared)
    description = CASE WHEN p_description IS NULL THEN description
                       WHEN btrim(p_description) = '' THEN NULL
                       ELSE p_description END,
    "updatedAt" = NOW()
  WHERE id = p_conv_id;
  RETURN public.fc_get_conversation(p_conv_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_add_group_members(p_conv_id text, p_user_ids text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
DECLARE v_uid text;
BEGIN
  IF NOT familychat.fc_is_group_admin(p_conv_id, auth.uid()::text) THEN
    RAISE EXCEPTION 'Only group admins can add members';
  END IF;
  FOREACH v_uid IN ARRAY p_user_ids LOOP
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM "User" WHERE id = v_uid AND "isActive" = true);
    INSERT INTO "ConversationParticipant" (id, "conversationId", "userId", role, "joinedAt")
    VALUES (gen_random_uuid()::text, p_conv_id, v_uid, 'MEMBER', NOW())
    -- Re-adding someone who left brings them back as a plain member (never with a stale ADMIN role);
    -- someone already active is left untouched.
    ON CONFLICT ("conversationId", "userId")
    DO UPDATE SET "leftAt" = NULL, role = 'MEMBER', "joinedAt" = NOW()
    WHERE "ConversationParticipant"."leftAt" IS NOT NULL;
  END LOOP;
END;
$function$;

-- Anyone may remove THEMSELVES (leave); removing someone else needs admin.
CREATE OR REPLACE FUNCTION public.fc_remove_group_member(p_conv_id text, p_user_id text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
DECLARE v_me text := auth.uid()::text;
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF NOT EXISTS (SELECT 1 FROM "Conversation" WHERE id = p_conv_id AND "isGroup" = true) THEN
    RAISE EXCEPTION 'Not a group';
  END IF;
  IF p_user_id <> v_me AND NOT familychat.fc_is_group_admin(p_conv_id, v_me) THEN
    RAISE EXCEPTION 'Only group admins can remove members';
  END IF;
  UPDATE "ConversationParticipant" SET "leftAt" = NOW()
  WHERE "conversationId" = p_conv_id AND "userId" = p_user_id AND "leftAt" IS NULL;
  PERFORM familychat.fc_ensure_group_admin(p_conv_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_set_group_admin(p_conv_id text, p_user_id text, p_admin boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
DECLARE v_me text := auth.uid()::text;
BEGIN
  IF NOT familychat.fc_is_group_admin(p_conv_id, v_me) THEN
    RAISE EXCEPTION 'Only group admins can change admin rights';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "ConversationParticipant"
                 WHERE "conversationId" = p_conv_id AND "userId" = p_user_id AND "leftAt" IS NULL) THEN
    RAISE EXCEPTION 'That person is not in this group';
  END IF;
  IF NOT p_admin AND NOT EXISTS (
       SELECT 1 FROM "ConversationParticipant"
       WHERE "conversationId" = p_conv_id AND "userId" <> p_user_id AND "leftAt" IS NULL AND role = 'ADMIN') THEN
    RAISE EXCEPTION 'A group needs at least one admin';
  END IF;
  UPDATE "ConversationParticipant"
  SET role = (CASE WHEN p_admin THEN 'ADMIN' ELSE 'MEMBER' END)::familychat."Role"
  WHERE "conversationId" = p_conv_id AND "userId" = p_user_id AND "leftAt" IS NULL;
END;
$function$;

-- "Delete chat" on a group is really "leave group" — hand the admin role on if the last admin walks out.
CREATE OR REPLACE FUNCTION public.fc_delete_conversation(p_conv_id text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
BEGIN
  UPDATE "ConversationParticipant" SET "leftAt" = NOW()
  WHERE "conversationId" = p_conv_id AND "userId" = auth.uid()::text AND "leftAt" IS NULL;
  IF EXISTS (SELECT 1 FROM "Conversation" WHERE id = p_conv_id AND "isGroup" = true) THEN
    PERFORM familychat.fc_ensure_group_admin(p_conv_id);
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_get_or_create_dm(p_target_user_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
DECLARE
  v_me text := auth.uid()::text;
  v_conv_id text;
BEGIN
  IF p_target_user_id = v_me THEN RAISE EXCEPTION 'You cannot start a chat with yourself'; END IF;
  IF NOT EXISTS (SELECT 1 FROM "User" WHERE id = p_target_user_id AND "isActive" = true) THEN
    RAISE EXCEPTION 'That user does not exist or is disabled';
  END IF;

  SELECT cp1."conversationId" INTO v_conv_id
  FROM "ConversationParticipant" cp1
  JOIN "ConversationParticipant" cp2 ON cp1."conversationId" = cp2."conversationId"
  JOIN "Conversation" c ON c.id = cp1."conversationId"
  WHERE cp1."userId" = v_me AND cp2."userId" = p_target_user_id
    AND c."isGroup" = false AND cp1."leftAt" IS NULL AND cp2."leftAt" IS NULL
  LIMIT 1;

  IF v_conv_id IS NULL THEN
    INSERT INTO "Conversation" (id, "isGroup", "createdAt", "updatedAt")
    VALUES (gen_random_uuid()::text, false, NOW(), NOW())
    RETURNING id INTO v_conv_id;

    INSERT INTO "ConversationParticipant" (id, "conversationId", "userId", role, "joinedAt")
    VALUES
      (gen_random_uuid()::text, v_conv_id, v_me, 'MEMBER', NOW()),
      (gen_random_uuid()::text, v_conv_id, p_target_user_id, 'MEMBER', NOW());
  END IF;

  RETURN jsonb_build_object('id', v_conv_id);
END;
$function$;

-- ── Message-level checks (these accepted ids from conversations the caller isn't in) ────────────

CREATE OR REPLACE FUNCTION public.fc_pin_message(p_conv_id text, p_msg_id text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "ConversationParticipant" cp
    JOIN "Message" m ON m."conversationId" = cp."conversationId"
    WHERE cp."conversationId" = p_conv_id AND cp."userId" = auth.uid()::text
      AND cp."leftAt" IS NULL AND m.id = p_msg_id) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  INSERT INTO "PinnedMessage" (id, "conversationId", "messageId", "pinnedBy", "pinnedAt")
  VALUES (gen_random_uuid()::text, p_conv_id, p_msg_id, auth.uid()::text, NOW())
  ON CONFLICT ("conversationId", "messageId") DO NOTHING;
END;
$function$;

-- Starring any message id used to work and fc_get_starred_messages then returned its content: a read
-- hole for anyone who learned a message id.
CREATE OR REPLACE FUNCTION public.fc_star_message(p_msg_id text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "Message" m
    JOIN "ConversationParticipant" cp ON cp."conversationId" = m."conversationId"
    WHERE m.id = p_msg_id AND cp."userId" = auth.uid()::text AND cp."leftAt" IS NULL) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  INSERT INTO "StarredMessage" (id, "userId", "messageId", "starredAt")
  VALUES (gen_random_uuid()::text, auth.uid()::text, p_msg_id, NOW())
  ON CONFLICT ("userId", "messageId") DO NOTHING;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_mark_messages_read(p_conv_id text, p_msg_ids text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
BEGIN
  INSERT INTO "MessageStatus" (id, "messageId", "userId", "readAt")
  SELECT gen_random_uuid()::text, m.id, auth.uid()::text, NOW()
  FROM "Message" m
  WHERE m.id = ANY(p_msg_ids) AND m."conversationId" = p_conv_id
    AND EXISTS (SELECT 1 FROM "ConversationParticipant" cp
                WHERE cp."conversationId" = p_conv_id AND cp."userId" = auth.uid()::text AND cp."leftAt" IS NULL)
  ON CONFLICT ("messageId", "userId") DO UPDATE SET "readAt" = NOW();
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_delete_message(p_msg_id text, p_for_everyone boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
BEGIN
  IF p_for_everyone THEN
    UPDATE "Message" SET "deletedForEveryone" = true, content = NULL, "mediaUrl" = NULL, "updatedAt" = NOW()
    WHERE id = p_msg_id AND "senderId" = auth.uid()::text;
  ELSE
    UPDATE "Message" m SET "deletedFor" = array_append(m."deletedFor", auth.uid()::text), "updatedAt" = NOW()
    WHERE m.id = p_msg_id
      AND NOT (auth.uid()::text = ANY(m."deletedFor"))
      AND EXISTS (SELECT 1 FROM "ConversationParticipant" cp
                  WHERE cp."conversationId" = m."conversationId" AND cp."userId" = auth.uid()::text);
  END IF;
END;
$function$;

-- Same body as before, plus: a reply may only point at a message from the SAME conversation (a foreign id
-- would have leaked that message's text/media/sender name to this chat via fc_get_messages' replyTo join).
CREATE OR REPLACE FUNCTION public.fc_send_message(
  p_conv_id text, p_type text DEFAULT 'TEXT', p_content text DEFAULT NULL, p_media_url text DEFAULT NULL,
  p_media_type text DEFAULT NULL, p_media_size integer DEFAULT NULL, p_media_duration integer DEFAULT NULL,
  p_reply_to_id text DEFAULT NULL, p_is_forwarded boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
DECLARE
  v_me text := auth.uid()::text;
  v_msg_id text; v_result jsonb; v_type familychat."MessageType"; v_is_group boolean; v_reply text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "ConversationParticipant" cp
                 WHERE cp."conversationId" = p_conv_id AND cp."userId" = v_me AND cp."leftAt" IS NULL)
  THEN RAISE EXCEPTION 'Not a participant'; END IF;

  SELECT "isGroup" INTO v_is_group FROM "Conversation" WHERE id = p_conv_id;

  IF NOT COALESCE(v_is_group,false) AND EXISTS (
    SELECT 1 FROM "ConversationParticipant" cp
    JOIN "BlockedUser" b ON b."userId" = cp."userId" AND b."blockedId" = v_me
    WHERE cp."conversationId" = p_conv_id AND cp."userId" <> v_me AND cp."leftAt" IS NULL)
  THEN RAISE EXCEPTION 'You cannot send messages to this contact'; END IF;

  v_type := CASE WHEN p_type = 'VOICE' THEN 'AUDIO' ELSE p_type END::familychat."MessageType";

  SELECT m.id INTO v_reply FROM "Message" m WHERE m.id = p_reply_to_id AND m."conversationId" = p_conv_id;

  INSERT INTO "Message" (id,"conversationId","senderId",type,content,"mediaUrl","mediaType",
    "mediaSize","mediaDuration","replyToId","isForwarded","deletedForEveryone","deletedFor","createdAt","updatedAt")
  VALUES (gen_random_uuid()::text, p_conv_id, v_me, v_type, p_content, p_media_url, p_media_type,
    p_media_size, p_media_duration, v_reply, p_is_forwarded, false, '{}', NOW(), NOW())
  RETURNING id INTO v_msg_id;

  UPDATE "Conversation" SET "lastMessage" = COALESCE(p_content, p_type),
    "lastMessageAt" = NOW(), "updatedAt" = NOW() WHERE id = p_conv_id;

  UPDATE "ConversationParticipant" SET "archivedAt" = NULL WHERE "conversationId" = p_conv_id;

  SELECT jsonb_build_object(
    'id', m.id, 'conversationId', m."conversationId", 'senderId', m."senderId", 'type', m.type,
    'content', m.content, 'mediaUrl', m."mediaUrl", 'mediaType', m."mediaType",
    'mediaSize', m."mediaSize", 'mediaDuration', m."mediaDuration", 'replyToId', m."replyToId",
    'deletedForEveryone', m."deletedForEveryone", 'deletedFor', m."deletedFor",
    'isForwarded', m."isForwarded", 'createdAt', m."createdAt",
    'reactions', '[]'::jsonb,
    'sender', jsonb_build_object('id', u.id, 'name', u.name, 'avatar', u.avatar))
  INTO v_result
  FROM "Message" m JOIN "User" u ON u.id = m."senderId" WHERE m.id = v_msg_id;
  RETURN v_result;
END;
$function$;

-- One physical device can only belong to one account: if a push token is re-registered under a different
-- login, the previous owner stops receiving that device's notifications (they used to get both).
CREATE OR REPLACE FUNCTION public.fc_update_push_token(p_token text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
BEGIN
  IF p_token IS NOT NULL THEN
    UPDATE "User" SET "pushToken" = NULL WHERE "pushToken" = p_token AND id <> auth.uid()::text;
  END IF;
  UPDATE "User" SET "pushToken" = p_token, "updatedAt" = NOW() WHERE id = auth.uid()::text;
END;
$function$;

-- A blank name used to be saved as-is (COALESCE only guards NULL), leaving the account nameless everywhere.
CREATE OR REPLACE FUNCTION public.fc_update_profile(p_name text, p_about text, p_avatar text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
DECLARE v_result jsonb;
BEGIN
  UPDATE "User" SET
    name = COALESCE(NULLIF(btrim(p_name), ''), name),
    about = COALESCE(p_about, about),
    avatar = CASE WHEN p_avatar IS NOT NULL THEN p_avatar ELSE avatar END,
    "updatedAt" = NOW()
  WHERE id = auth.uid()::text;
  SELECT row_to_json(u)::jsonb INTO v_result FROM "User" u WHERE u.id = auth.uid()::text;
  RETURN v_result;
END;
$function$;

-- ── Lock-down ───────────────────────────────────────────────────────────────────────────────────

-- Every fc_* function used to be callable with just the public anon key that ships in the app.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p
           WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'fc\_%' AND p.proname <> 'fc_health'
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', r.sig);
  END LOOP;
END $$;

-- NOTE: any NEW fc_* function must repeat the REVOKE/GRANT above (Supabase defaults new public functions
-- to anon-executable). Default privileges are deliberately left alone: this project is shared with other apps.

-- push_log has no policies and is only written by the (SECURITY DEFINER) push trigger.
ALTER TABLE familychat.push_log ENABLE ROW LEVEL SECURITY;

COMMIT;
