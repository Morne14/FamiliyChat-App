-- Patched versions of existing functions (generated when bots.sql was applied; for the record)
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
    AND u."isActive" = true AND u."isBot" = false
    AND (u.name ILIKE '%' || p_query || '%' OR u.email ILIKE '%' || p_query || '%')
  LIMIT 30);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.fc_admin_list_users()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'auth'
AS $function$
    DECLARE v_me text := auth.uid()::text;
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM "User" WHERE id = v_me AND role = 'ADMIN') THEN
        RAISE EXCEPTION 'Admin only';
      END IF;
      RETURN COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', u.id, 'name', u.name, 'email', u.email, 'avatar', u.avatar,
          'role', u.role, 'isActive', u."isActive", 'isChild', u."isChild"
        ) ORDER BY u.name)
        FROM "User" u WHERE NOT u."isBot"
      ), '[]'::jsonb);
    END; $function$
;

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
          'isActive', u."isActive", 'isBot', u."isBot"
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
$function$
;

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
                'isActive', u."isActive", 'isBot', u."isBot", 'isChild', u."isChild")))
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
$function$
;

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
      'deletedFor', m."deletedFor", 'isForwarded', m."isForwarded", 'format', m.format,
      'createdAt', m."createdAt", 'updatedAt', m."updatedAt",
      'sender', jsonb_build_object('id', s.id, 'name', s.name, 'isBot', s."isBot",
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
$function$
;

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
      WHEN 'TEXT'  THEN COALESCE(LEFT(CASE WHEN NEW.format = 'html' THEN familychat.fc_strip_html(NEW.content) ELSE NEW.content END, 120), 'New message')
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
                'isActive', u."isActive", 'isBot', u."isBot", 'isChild', u."isChild")))
            FROM "ConversationParticipant" cp2
            JOIN "User" u ON u.id = cp2."userId"
            WHERE cp2."conversationId" = c.id AND cp2."leftAt" IS NULL),
        'lastMessage', (
          SELECT jsonb_build_object('id', m.id, 'type', m.type, 'content', CASE WHEN m.format = 'html' THEN familychat.fc_strip_html(m.content) ELSE m.content END, 'format', m.format,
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
$function$
;
