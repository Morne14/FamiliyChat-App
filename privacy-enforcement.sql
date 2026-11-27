-- Enforces the Privacy settings (last seen / profile photo / status) that the app has always saved but
-- never honoured. Values: 'everyone', 'contacts' (someone you share an active chat with), 'nobody'.
-- You always see your own data. Applied live in one transaction; ACLs are preserved by CREATE OR REPLACE.

BEGIN;

CREATE OR REPLACE FUNCTION familychat.fc_privacy_ok(p_owner text, p_viewer text, p_level text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $$
  SELECT CASE
    WHEN p_owner = p_viewer THEN true
    WHEN p_level IS NULL OR p_level = 'everyone' THEN true
    WHEN p_level = 'nobody' THEN false
    WHEN p_level = 'contacts' THEN EXISTS (
      SELECT 1 FROM "ConversationParticipant" a
      JOIN "ConversationParticipant" b ON a."conversationId" = b."conversationId"
      WHERE a."userId" = p_owner AND b."userId" = p_viewer AND a."leftAt" IS NULL AND b."leftAt" IS NULL)
    ELSE true
  END;
$$;

CREATE OR REPLACE FUNCTION public.fc_get_conversation(p_id text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
  SELECT jsonb_build_object(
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
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.fc_get_conversations()
RETURNS jsonb LANGUAGE sql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
  SELECT COALESCE(jsonb_agg(sub.data ORDER BY sub.lma DESC NULLS LAST), '[]'::jsonb)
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
  ) sub;
$function$;

CREATE OR REPLACE FUNCTION public.fc_search_users(p_query text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', u.id, 'name', u.name, 'email', u.email,
    'avatar', CASE WHEN familychat.fc_privacy_ok(u.id, auth.uid()::text, u."privacyAvatar") THEN u.avatar END,
    'about', u.about, 'isChild', u."isChild"
  )), '[]'::jsonb)
  FROM "User" u
  WHERE u.id != auth.uid()::text
    AND u."isActive" = true
    AND (u.name ILIKE '%' || p_query || '%' OR u.email ILIKE '%' || p_query || '%')
  LIMIT 30;
$function$;

CREATE OR REPLACE FUNCTION public.fc_get_blocked_users()
RETURNS jsonb LANGUAGE sql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', u.id, 'name', u.name,
    'avatar', CASE WHEN familychat.fc_privacy_ok(u.id, auth.uid()::text, u."privacyAvatar") THEN u.avatar END)), '[]'::jsonb)
  FROM "BlockedUser" b JOIN "User" u ON u.id = b."blockedId"
  WHERE b."userId" = auth.uid()::text;
$function$;

CREATE OR REPLACE FUNCTION public.fc_get_messages(p_conv_id text, p_cursor timestamp with time zone DEFAULT NULL, p_limit integer DEFAULT 40)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
  SELECT COALESCE(jsonb_agg(r ORDER BY r->>'createdAt' ASC), '[]'::jsonb)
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
  ) subq;
$function$;

CREATE OR REPLACE FUNCTION public.fc_get_starred_messages()
RETURNS jsonb LANGUAGE sql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', m.id, 'conversationId', m."conversationId", 'type', m.type,
    'content', m.content, 'mediaUrl', m."mediaUrl", 'senderId', m."senderId",
    'createdAt', m."createdAt",
    'sender', jsonb_build_object('name', u.name,
      'avatar', CASE WHEN familychat.fc_privacy_ok(u.id, auth.uid()::text, u."privacyAvatar") THEN u.avatar END),
    'starredAt', sm."starredAt"
  ) ORDER BY sm."starredAt" DESC), '[]'::jsonb)
  FROM "StarredMessage" sm
  JOIN "Message" m ON m.id = sm."messageId"
  JOIN "User" u ON u.id = m."senderId"
  WHERE sm."userId" = auth.uid()::text AND m."deletedForEveryone" = false;
$function$;

-- Status: people whose status privacy excludes the viewer simply don't appear in the list at all.
CREATE OR REPLACE FUNCTION public.fc_get_statuses()
RETURNS jsonb LANGUAGE sql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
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
  JOIN "User" u ON u.id = sub.id;
$function$;

CREATE OR REPLACE FUNCTION public.fc_view_status(p_status_id text)
RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
  INSERT INTO "StatusView" (id, "statusId", "viewerId", "viewedAt")
  SELECT gen_random_uuid()::text, s.id, auth.uid()::text, NOW()
  FROM "Status" s JOIN "User" o ON o.id = s."userId"
  WHERE s.id = p_status_id AND familychat.fc_privacy_ok(o.id, auth.uid()::text, o."privacyStatus")
  ON CONFLICT ("statusId", "viewerId") DO NOTHING;
$function$;

CREATE OR REPLACE FUNCTION public.fc_get_status_views(p_status_id text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth'
AS $function$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'userId', sv."viewerId",
    'viewedAt', sv."viewedAt",
    'user', jsonb_build_object('id', u.id, 'name', u.name,
      'avatar', CASE WHEN familychat.fc_privacy_ok(u.id, auth.uid()::text, u."privacyAvatar") THEN u.avatar END)
  )), '[]'::jsonb)
  FROM "StatusView" sv
  JOIN "User" u ON u.id = sv."viewerId"
  WHERE sv."statusId" = p_status_id
    AND EXISTS (SELECT 1 FROM "Status" s WHERE s.id = p_status_id AND s."userId" = auth.uid()::text);
$function$;

COMMIT;
