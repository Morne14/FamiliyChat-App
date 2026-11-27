-- Security hardening (applied 2026-11-05, one transaction).
-- 1) New sign-ups start INACTIVE (pending admin approval) instead of instantly joining the family.
-- 2) A disabled/pending account is refused by every data function (the "Disable account" button did nothing before).
-- 3) Storage: you can only create/change/delete files inside your own folder (any signed-in user could previously
--    overwrite or delete anyone's photos).
BEGIN;

CREATE OR REPLACE FUNCTION familychat.fc_require_active() RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'familychat','public','auth' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "User" WHERE id = auth.uid()::text AND "isActive" = true) THEN
    RAISE EXCEPTION 'Your account is not active';
  END IF;
END; $$;

CREATE OR REPLACE FUNCTION familychat.handle_new_auth_user() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat' AS $function$
BEGIN
  INSERT INTO "User" (id, name, email, role, "isChild", about, "isActive", "privacyLastSeen", "privacyAvatar", "privacyStatus",
    "notifyMessages", "notifyCalls", "notifyGroups", "createdAt", "updatedAt")
  VALUES (NEW.id::text, COALESCE(NEW.raw_user_meta_data->>'name', split_part(NEW.email,'@',1)), NEW.email, 'MEMBER', false,
    $txt$Hey there! I'm using FamilyChat$txt$,
    -- the very first account bootstraps the family; everyone after waits for an admin to approve them
    NOT EXISTS (SELECT 1 FROM "User" WHERE "isActive" = true),
    'everyone','everyone','everyone', true, true, true, NOW(), NOW())
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END; $function$;

CREATE OR REPLACE FUNCTION public.fc_add_group_members(p_conv_id text, p_user_ids text[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'auth'
AS $function$
DECLARE v_uid text;
BEGIN
  PERFORM familychat.fc_require_active();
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

CREATE OR REPLACE FUNCTION public.fc_create_group(p_name text, p_participant_ids text[], p_icon_url text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'auth'
AS $function$
  DECLARE
    v_me text := auth.uid()::text;
    v_conv_id text;
    v_uid text;
  BEGIN
  PERFORM familychat.fc_require_active();
    INSERT INTO "Conversation" (id, "isGroup", name, icon, "createdBy", "createdAt", "updatedAt")
    VALUES (gen_random_uuid()::text, true, p_name, p_icon_url, v_me, NOW(), NOW())
    RETURNING id INTO v_conv_id;

    INSERT INTO "ConversationParticipant" (id, "conversationId", "userId", role, "joinedAt")
    VALUES (gen_random_uuid()::text, v_conv_id, v_me, 'ADMIN', NOW());

    FOREACH v_uid IN ARRAY p_participant_ids LOOP
      IF v_uid != v_me THEN
        INSERT INTO "ConversationParticipant" (id, "conversationId", "userId", role, "joinedAt")
        VALUES (gen_random_uuid()::text, v_conv_id, v_uid, 'MEMBER', NOW())
        ON CONFLICT ("conversationId", "userId") DO NOTHING;
      END IF;
    END LOOP;

    RETURN public.fc_get_conversation(v_conv_id);
  END;
  $function$;

CREATE OR REPLACE FUNCTION public.fc_create_status(p_type text, p_content text DEFAULT NULL::text, p_bg_color text DEFAULT NULL::text, p_font text DEFAULT NULL::text, p_media_url text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'auth'
AS $function$
  DECLARE v_id text; v_result JSONB;
  BEGIN
  PERFORM familychat.fc_require_active();
    INSERT INTO "Status" (id, "userId", type, content, "mediaUrl", "bgColor", font, "expiresAt", "createdAt")
    VALUES (gen_random_uuid()::text, auth.uid()::text, p_type, p_content, p_media_url, p_bg_color, p_font, NOW() + INTERVAL '24 hours', NOW())
    RETURNING id INTO v_id;
    SELECT row_to_json(s)::jsonb INTO v_result FROM "Status" s WHERE s.id = v_id;
    RETURN v_result;
  END;
  $function$;

CREATE OR REPLACE FUNCTION public.fc_get_conversation(p_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'auth'
AS $function$
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN (SELECT jsonb_build_object(
    'id', c.id, 'isGroup', c."isGroup", 'name', c.name, 'icon', c.icon,
    'description', c.description, 'createdBy', c."createdBy",
    'participants', (
      SELECT jsonb_agg(jsonb_build_object(
        'userId', cp2."userId", 'role', cp2.role,
        'user', jsonb_build_object(
          'id', u.id, 'name', u.name,
          'avatar', CASE WHEN familychat.fc_privacy_ok(u.id, auth.uid()::text, u."privacyAvatar") THEN u.avatar END,
          'about', u.about,
          'lastSeen', CASE WHEN familychat.fc_privacy_ok(u.id, auth.uid()::text, u."privacyLastSeen") THEN u."lastSeen" END,
          'lastSeenHidden', NOT familychat.fc_privacy_ok(u.id, auth.uid()::text, u."privacyLastSeen"),
          'isActive', u."isActive"
        )
      ))
      FROM "ConversationParticipant" cp2
      JOIN "User" u ON u.id = cp2."userId"
      WHERE cp2."conversationId" = c.id AND cp2."leftAt" IS NULL
    )
  )
  FROM "Conversation" c
  JOIN "ConversationParticipant" cp ON cp."conversationId" = c.id
  WHERE c.id = p_id AND cp."userId" = auth.uid()::text AND cp."leftAt" IS NULL
  LIMIT 1);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_get_conversations()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'auth'
AS $function$
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN (SELECT COALESCE(jsonb_agg(sub.data ORDER BY sub.lma DESC NULLS LAST), '[]'::jsonb)
  FROM (
    SELECT c."lastMessageAt" AS lma,
      jsonb_build_object(
        'id', c.id, 'isGroup', c."isGroup", 'name', c.name, 'icon', c.icon,
        'description', c.description, 'lastMessageAt', c."lastMessageAt", 'createdAt', c."createdAt",
        'isArchived', cp."archivedAt" IS NOT NULL,
        'participants', (
          SELECT jsonb_agg(jsonb_build_object(
              'userId', cp2."userId", 'role', cp2.role,
              'user', jsonb_build_object(
                'id', u.id, 'name', u.name, 'email', u.email,
                'avatar', CASE WHEN familychat.fc_privacy_ok(u.id, auth.uid()::text, u."privacyAvatar") THEN u.avatar END,
                'about', u.about,
                'lastSeen', CASE WHEN familychat.fc_privacy_ok(u.id, auth.uid()::text, u."privacyLastSeen") THEN u."lastSeen" END,
                'lastSeenHidden', NOT familychat.fc_privacy_ok(u.id, auth.uid()::text, u."privacyLastSeen"),
                'isActive', u."isActive", 'isChild', u."isChild")))
            FROM "ConversationParticipant" cp2
            JOIN "User" u ON u.id = cp2."userId"
            WHERE cp2."conversationId" = c.id AND cp2."leftAt" IS NULL),
        'lastMessage', (
          SELECT jsonb_build_object('id', m.id, 'type', m.type, 'content', m.content,
              'mediaUrl', m."mediaUrl", 'senderId', m."senderId",
              'createdAt', m."createdAt", 'deletedForEveryone', m."deletedForEveryone")
            FROM "Message" m WHERE m."conversationId" = c.id
            ORDER BY m."createdAt" DESC LIMIT 1),
        'unreadCount', COALESCE((
          SELECT COUNT(*)::int FROM "Message" m
          WHERE m."conversationId" = c.id AND m."senderId" != auth.uid()::text
            AND m."deletedForEveryone" = false
            AND NOT EXISTS (SELECT 1 FROM "MessageStatus" ms
              WHERE ms."messageId" = m.id AND ms."userId" = auth.uid()::text AND ms."readAt" IS NOT NULL)), 0),
        'isMuted', EXISTS (
          SELECT 1 FROM "MutedConversation" mc
          WHERE mc."conversationId" = c.id AND mc."userId" = auth.uid()::text
            AND (mc."mutedUntil" IS NULL OR mc."mutedUntil" > NOW()))
      ) AS data
    FROM "Conversation" c
    JOIN "ConversationParticipant" cp ON cp."conversationId" = c.id
    WHERE cp."userId" = auth.uid()::text AND cp."leftAt" IS NULL
  ) sub);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_get_media_gallery(p_conv_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'auth'
AS $function$
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', m.id, 'type', m.type, 'mediaUrl', m."mediaUrl",
      'mediaType', m."mediaType", 'createdAt', m."createdAt"
    ) ORDER BY m."createdAt" DESC), '[]'::jsonb)
    FROM "Message" m
    WHERE m."conversationId" = p_conv_id
      AND m.type IN ('IMAGE','VIDEO','FILE','AUDIO')
      AND m."deletedForEveryone" = false
      AND EXISTS (
        SELECT 1 FROM "ConversationParticipant" cp
        WHERE cp."conversationId" = p_conv_id AND cp."userId" = auth.uid()::text AND cp."leftAt" IS NULL
      ));
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_get_messages(p_conv_id text, p_cursor timestamp with time zone DEFAULT NULL::timestamp with time zone, p_limit integer DEFAULT 40)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'auth'
AS $function$
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN (SELECT COALESCE(jsonb_agg(r ORDER BY r->>'createdAt' ASC), '[]'::jsonb)
  FROM (
    SELECT jsonb_build_object(
      'id', m.id, 'conversationId', m."conversationId",
      'senderId', m."senderId", 'type', m.type,
      'content', m.content, 'mediaUrl', m."mediaUrl",
      'mediaType', m."mediaType", 'mediaSize', m."mediaSize",
      'mediaDuration', m."mediaDuration", 'replyToId', m."replyToId",
      'deletedForEveryone', m."deletedForEveryone",
      'deletedFor', m."deletedFor", 'isForwarded', m."isForwarded",
      'createdAt', m."createdAt", 'updatedAt', m."updatedAt",
      'sender', jsonb_build_object('id', s.id, 'name', s.name,
        'avatar', CASE WHEN familychat.fc_privacy_ok(s.id, auth.uid()::text, s."privacyAvatar") THEN s.avatar END),
      'reactions', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('emoji', mr.emoji, 'userId', mr."userId"))
        FROM "MessageReaction" mr WHERE mr."messageId" = m.id
      ), '[]'::jsonb),
      '_read', CASE WHEN m."senderId" <> auth.uid()::text THEN false ELSE (
        SELECT NOT EXISTS (
          SELECT 1 FROM "ConversationParticipant" cp
          WHERE cp."conversationId" = m."conversationId"
            AND cp."userId" <> m."senderId"
            AND cp."leftAt" IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM "MessageStatus" ms
              WHERE ms."messageId" = m.id AND ms."userId" = cp."userId" AND ms."readAt" IS NOT NULL
            )
        )
      ) END,
      'replyTo', CASE WHEN r.id IS NOT NULL THEN jsonb_build_object(
        'id', r.id, 'type', r.type, 'content', r.content, 'mediaUrl', r."mediaUrl",
        'sender', jsonb_build_object('name', rs.name)
      ) ELSE NULL END
    ) AS r
    FROM "Message" m
    JOIN "User" s ON s.id = m."senderId"
    LEFT JOIN "Message" r ON r.id = m."replyToId"
    LEFT JOIN "User" rs ON rs.id = r."senderId"
    WHERE m."conversationId" = p_conv_id
      AND (p_cursor IS NULL OR m."createdAt" < p_cursor)
      AND NOT (m."deletedFor" @> ARRAY[auth.uid()::text])
      AND EXISTS (
        SELECT 1 FROM "ConversationParticipant" cp
        WHERE cp."conversationId" = p_conv_id AND cp."userId" = auth.uid()::text AND cp."leftAt" IS NULL
      )
    ORDER BY m."createdAt" DESC
    LIMIT p_limit
  ) subq);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_get_or_create_dm(p_target_user_id text)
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

CREATE OR REPLACE FUNCTION public.fc_get_statuses()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'auth'
AS $function$
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'userId', u.id, 'user', jsonb_build_object('id', u.id, 'name', u.name,
      'avatar', CASE WHEN familychat.fc_privacy_ok(u.id, auth.uid()::text, u."privacyAvatar") THEN u.avatar END),
    'statuses', (
      SELECT jsonb_agg(jsonb_build_object(
        'id', s.id, 'type', s.type, 'content', s.content,
        'mediaUrl', s."mediaUrl", 'bgColor', s."bgColor", 'font', s.font,
        'expiresAt', s."expiresAt", 'createdAt', s."createdAt",
        'viewCount', (SELECT COUNT(*) FROM "StatusView" sv WHERE sv."statusId" = s.id),
        'viewedByMe', EXISTS (SELECT 1 FROM "StatusView" sv WHERE sv."statusId" = s.id AND sv."viewerId" = auth.uid()::text)
      ) ORDER BY s."createdAt" ASC)
      FROM "Status" s WHERE s."userId" = u.id AND s."expiresAt" > NOW()
    )
  ) ORDER BY u.id = auth.uid()::text DESC),
  '[]'::jsonb)
  FROM (SELECT DISTINCT u2.id FROM "User" u2
        JOIN "Status" s2 ON s2."userId" = u2.id
        WHERE s2."expiresAt" > NOW()
          AND familychat.fc_privacy_ok(u2.id, auth.uid()::text, u2."privacyStatus")) sub
  JOIN "User" u ON u.id = sub.id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_react_to_message(p_msg_id text, p_emoji text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'auth'
AS $function$
    DECLARE v_me text := auth.uid()::text; v_existing text;
    BEGIN
  PERFORM familychat.fc_require_active();
      IF NOT EXISTS (SELECT 1 FROM "Message" m
                     JOIN "ConversationParticipant" cp ON cp."conversationId"=m."conversationId"
                     WHERE m.id=p_msg_id AND cp."userId"=v_me AND cp."leftAt" IS NULL)
      THEN RAISE EXCEPTION 'Not allowed'; END IF;

      SELECT emoji INTO v_existing FROM "MessageReaction"
        WHERE "messageId"=p_msg_id AND "userId"=v_me;

      IF v_existing IS NULL THEN
        INSERT INTO "MessageReaction"("messageId","userId",emoji) VALUES (p_msg_id, v_me, p_emoji);
      ELSIF v_existing = p_emoji THEN
        DELETE FROM "MessageReaction" WHERE "messageId"=p_msg_id AND "userId"=v_me;  -- toggle off
      ELSE
        UPDATE "MessageReaction" SET emoji=p_emoji, "createdAt"=NOW()
          WHERE "messageId"=p_msg_id AND "userId"=v_me;
      END IF;
    END; $function$;

CREATE OR REPLACE FUNCTION public.fc_search_messages(p_conv_id text, p_query text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'auth'
AS $function$
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', m.id, 'content', m.content, 'type', m.type, 'createdAt', m."createdAt",
      'sender', jsonb_build_object('name', u.name)
    ) ORDER BY m."createdAt" DESC), '[]'::jsonb)
    FROM "Message" m JOIN "User" u ON u.id = m."senderId"
    WHERE m."conversationId" = p_conv_id
      AND m.content ILIKE '%' || p_query || '%'
      AND m."deletedForEveryone" = false
      AND NOT (m."deletedFor" @> ARRAY[auth.uid()::text])
      AND EXISTS (
        SELECT 1 FROM "ConversationParticipant" cp
        WHERE cp."conversationId" = p_conv_id AND cp."userId" = auth.uid()::text AND cp."leftAt" IS NULL
      )
    LIMIT 50);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_search_users(p_query text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'auth'
AS $function$
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', u.id, 'name', u.name, 'email', u.email,
    'avatar', CASE WHEN familychat.fc_privacy_ok(u.id, auth.uid()::text, u."privacyAvatar") THEN u.avatar END,
    'about', u.about, 'isChild', u."isChild"
  )), '[]'::jsonb)
  FROM "User" u
  WHERE u.id != auth.uid()::text
    AND u."isActive" = true
    AND (u.name ILIKE '%' || p_query || '%' OR u.email ILIKE '%' || p_query || '%')
  LIMIT 30);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_send_message(p_conv_id text, p_type text DEFAULT 'TEXT'::text, p_content text DEFAULT NULL::text, p_media_url text DEFAULT NULL::text, p_media_type text DEFAULT NULL::text, p_media_size integer DEFAULT NULL::integer, p_media_duration integer DEFAULT NULL::integer, p_reply_to_id text DEFAULT NULL::text, p_is_forwarded boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'auth'
AS $function$
DECLARE
  v_me text := auth.uid()::text;
  v_msg_id text; v_result jsonb; v_type familychat."MessageType"; v_is_group boolean; v_reply text;
BEGIN
  PERFORM familychat.fc_require_active();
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

-- ── Storage: own-folder only ────────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "media delete auth" ON storage.objects;
DROP POLICY IF EXISTS "media update auth" ON storage.objects;
DROP POLICY IF EXISTS "media upload auth" ON storage.objects;
DROP POLICY IF EXISTS "storage_avatar_insert" ON storage.objects;
DROP POLICY IF EXISTS "storage_media_insert" ON storage.objects;
DROP POLICY IF EXISTS "storage_status_insert" ON storage.objects;

-- familychat-media: messages/<uid>/..., groups/<uid>/...   familychat-status: status/<uid>/...   avatars: <uid>/...
CREATE POLICY fc_media_write ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id IN ('familychat-media','familychat-status') AND (storage.foldername(name))[2] = auth.uid()::text);
CREATE POLICY fc_media_update ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id IN ('familychat-media','familychat-status') AND (storage.foldername(name))[2] = auth.uid()::text);
CREATE POLICY fc_media_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id IN ('familychat-media','familychat-status') AND (storage.foldername(name))[2] = auth.uid()::text);
CREATE POLICY fc_avatar_write ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'familychat-avatars' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY fc_avatar_update ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'familychat-avatars' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY fc_avatar_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'familychat-avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

COMMIT;
