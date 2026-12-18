-- One request, one message: what happens after Approve / Cancel is written under that button, not sent as new messages.
-- A failure ALSO sends a new message, because editing a message doesn't notify. Approval itself is unchanged.
CREATE OR REPLACE FUNCTION familychat.jarvis_result(p_action text, p_conv text, p_text text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE v_marker text := '[[jarvis-action:' || p_action || ']]'; v_id text;
BEGIN
  SELECT m.id INTO v_id FROM "Message" m JOIN "User" u ON u.id = m."senderId" AND u."isBot"
   WHERE m."conversationId" = p_conv AND position(v_marker IN m.content) > 0 AND NOT coalesce(m."deletedForEveryone", false)
   ORDER BY m."createdAt" DESC LIMIT 1;
  IF v_id IS NOT NULL THEN
    UPDATE "Message" SET content = replace(content, v_marker, v_marker || E'\n' || p_text), "updatedAt" = now() AT TIME ZONE 'UTC' WHERE id = v_id;
  END IF;
  IF v_id IS NULL OR p_text LIKE 'That didn%' THEN PERFORM familychat.jarvis_post(p_conv, p_text); END IF;
END $$;
REVOKE ALL ON FUNCTION familychat.jarvis_result(text, text, text) FROM PUBLIC, anon, authenticated;

-- Google actions finish later in the Edge Function, which hands back the "conv" it was given: carry the action id in it.
CREATE OR REPLACE FUNCTION public.google_action_done(p_user text, p_conv text, p_text text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
DECLARE v_conv text := nullif(split_part(coalesce(p_conv, ''), '#', 1), ''); v_action text := nullif(split_part(coalesce(p_conv, ''), '#', 2), '');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "GoogleAccount" WHERE "userId" = p_user) THEN RETURN; END IF;
  v_conv := coalesce(v_conv, familychat.jarvis_dm(p_user));
  IF v_action IS NOT NULL AND EXISTS (SELECT 1 FROM "JarvisAction" WHERE id = v_action AND "userId" = p_user AND "conversationId" = v_conv) THEN
    PERFORM familychat.jarvis_result(v_action, v_conv, left(p_text, 2000));
  ELSE
    PERFORM familychat.jarvis_post(v_conv, left(p_text, 2000));
  END IF;
END $$;

DO $patch$
DECLARE d text; o text;
BEGIN
  d := pg_get_functiondef('public.fc_jarvis_decide(text,boolean)'::regprocedure);
  IF position('jarvis_result' IN d) = 0 THEN
    FOREACH o IN ARRAY ARRAY['familychat.jarvis_post(a."conversationId", ''That request expired.', 'familychat.jarvis_post(a."conversationId", ''Cancelled.',
                             'v_out := familychat.jarvis_tool_exec(', 'PERFORM familychat.jarvis_post(a."conversationId", v_text);'] LOOP
      IF position(o IN d) = 0 THEN RAISE EXCEPTION 'fc_jarvis_decide is not the expected version'; END IF;
    END LOOP;
    d := replace(d, 'familychat.jarvis_post(a."conversationId", ''That request expired.', 'familychat.jarvis_result(a.id, a."conversationId", ''That request expired.');
    d := replace(d, 'familychat.jarvis_post(a."conversationId", ''Cancelled.', 'familychat.jarvis_result(a.id, a."conversationId", ''Cancelled.');
    d := replace(d, 'v_out := familychat.jarvis_tool_exec(', E'PERFORM set_config(''familychat.action_id'', a.id, true);\n    v_out := familychat.jarvis_tool_exec(');
    -- an accepted Google action says nothing yet: the Edge Function reports when it has really happened
    d := replace(d, 'PERFORM familychat.jarvis_post(a."conversationId", v_text);',
      E'IF a.tool NOT IN (''google_create_event'', ''gmail_send'', ''gmail_trash'') OR v_text LIKE ''That didn%'' THEN\n    PERFORM familychat.jarvis_result(a.id, a."conversationId", v_text);\n  END IF;');
    EXECUTE d;
  END IF;
  d := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'familychat' AND p.proname = 'jarvis_tool_exec')::regprocedure);
  IF position('familychat.action_id' IN d) = 0 THEN
    IF position('''conv'', p_conv, ''tool''' IN d) = 0 THEN RAISE EXCEPTION 'jarvis_tool_exec is not the expected version'; END IF;
    EXECUTE replace(d, '''conv'', p_conv, ''tool''', '''conv'', p_conv || coalesce(''#'' || nullif(current_setting(''familychat.action_id'', true), ''''), ''''), ''tool''');
  END IF;
END $patch$;

-- What happened to the request behind a button, so it still says "Approved" after the chat is redrawn or reopened.
CREATE OR REPLACE FUNCTION public.fc_jarvis_action_status(p_action_id text) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
  SELECT CASE WHEN a.status = 'pending' AND now() > coalesce(a."expiresAt", a."createdAt" + interval '10 minutes') THEN 'expired' ELSE a.status END
  FROM "JarvisAction" a WHERE a.id = p_action_id AND a."userId" = auth.uid()::text
$$;
REVOKE ALL ON FUNCTION public.fc_jarvis_action_status(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fc_jarvis_action_status(text) TO authenticated;
