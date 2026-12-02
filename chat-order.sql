-- Personal chat order: each person can arrange their own chat list. Chats that have a sortOrder keep that order (1 = top);
-- chats without one (new chats) sit above them, newest activity first. Stored per person on their participant row.
ALTER TABLE familychat."ConversationParticipant" ADD COLUMN IF NOT EXISTS "sortOrder" integer;

CREATE OR REPLACE FUNCTION public.fc_set_chat_order(p_ids text[])
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'auth'
AS $function$
BEGIN
  PERFORM familychat.fc_require_active();
  IF p_ids IS NULL OR array_length(p_ids, 1) IS NULL THEN RAISE EXCEPTION 'No chats given'; END IF;
  IF array_length(p_ids, 1) > 500 THEN RAISE EXCEPTION 'Too many chats'; END IF;
  -- clear this person's order, then number the given chats 1..n (only their own chats can be touched)
  UPDATE "ConversationParticipant" SET "sortOrder" = NULL WHERE "userId" = auth.uid()::text;
  UPDATE "ConversationParticipant" cp SET "sortOrder" = x.ord
    FROM unnest(p_ids) WITH ORDINALITY AS x(id, ord)
    WHERE cp."conversationId" = x.id AND cp."userId" = auth.uid()::text AND cp."leftAt" IS NULL;
  RETURN jsonb_build_object('ok', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_reset_chat_order()
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'auth'
AS $function$
BEGIN
  PERFORM familychat.fc_require_active();
  UPDATE "ConversationParticipant" SET "sortOrder" = NULL WHERE "userId" = auth.uid()::text;
  RETURN jsonb_build_object('ok', true);
END;
$function$;

GRANT EXECUTE ON FUNCTION public.fc_set_chat_order(text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fc_reset_chat_order() TO authenticated;

CREATE OR REPLACE FUNCTION public.fc_get_conversations()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'auth'
AS $function$
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN (SELECT COALESCE(jsonb_agg(sub.data ORDER BY sub.so ASC NULLS FIRST, sub.lma DESC NULLS LAST), '[]'::jsonb)
  FROM (
    SELECT c."lastMessageAt" AS lma, cp."sortOrder" AS so,
      jsonb_build_object(
        'id', c.id, 'isGroup', c."isGroup", 'name', c.name, 'icon', c.icon,
        'description', c.description, 'lastMessageAt', c."lastMessageAt", 'createdAt', c."createdAt",
        'isArchived', cp."archivedAt" IS NOT NULL, 'sortOrder', cp."sortOrder",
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
$function$;
