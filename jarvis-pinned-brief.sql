-- Today's brief for the pinned dashboard bar in a Jarvis chat, however far up the chat it has scrolled.
-- Returns nothing unless the caller is in that chat and a bot sent the brief.
CREATE OR REPLACE FUNCTION public.fc_jarvis_brief(p_conversation_id text) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
  SELECT jsonb_build_object('content', m.content, 'createdAt', to_jsonb(m."createdAt" AT TIME ZONE 'UTC'))
  FROM "Message" m
  JOIN "ConversationParticipant" me ON me."conversationId" = m."conversationId" AND me."userId" = auth.uid()::text AND me."leftAt" IS NULL
  JOIN "User" u ON u.id = m."senderId" AND u."isBot"
  WHERE m."conversationId" = p_conversation_id AND m.content LIKE '☀️ Good morning %'
    AND m."createdAt" > now() - interval '36 hours'
  ORDER BY m."createdAt" DESC LIMIT 1
$function$;
REVOKE ALL ON FUNCTION public.fc_jarvis_brief(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fc_jarvis_brief(text) TO authenticated;
