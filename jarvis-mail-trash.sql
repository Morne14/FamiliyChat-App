-- Delete on the email dashboard: moves that one email to the person's Gmail Bin (Gmail keeps it 30 days; never permanent).
-- The tap on "Move to Bin" is the approval, so it goes through fc_jarvis_decide like any other bin request (same
-- permission check, same Edge Function, the result is posted in the Jarvis chat).

CREATE OR REPLACE FUNCTION public.fc_mail_trash(p_action_id text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth', 'extensions' AS $$
DECLARE v_me text := auth.uid()::text; a "JarvisAction"; v_mail text; v_acct text; v_trash text; v_out jsonb;
BEGIN
  PERFORM familychat.fc_require_active();
  IF familychat.jarvis_level(v_me) = 'child' THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT * INTO a FROM "JarvisAction" WHERE id = p_action_id AND "userId" = v_me AND tool = 'create_task' AND status = 'pending' AND input ? 'email' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That email is no longer on the list'; END IF;
  v_mail := a.input->'email'->>'id';
  IF coalesce(v_mail, '') !~ '^[0-9a-zA-Z]+$' THEN RAISE EXCEPTION 'I can''t find that email any more'; END IF;
  -- which of their Google accounts it arrived in
  v_acct := coalesce(a.input->'email'->>'account',
    (SELECT input->>'account' FROM "JarvisAction" WHERE id = a.input->>'replyAction' AND "userId" = v_me));
  IF v_acct IS NULL THEN
    IF (SELECT count(*) FROM "GoogleAccount" WHERE "userId" = v_me) > 1 THEN
      RAISE EXCEPTION 'I don''t know which account this one is in. Delete it in Gmail, then tap Dismiss.';
    END IF;
    SELECT email INTO v_acct FROM "GoogleAccount" WHERE "userId" = v_me;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "GoogleAccount" WHERE "userId" = v_me AND lower(email) = lower(v_acct)
                 AND 'https://www.googleapis.com/auth/gmail.modify' = ANY (coalesce(scopes, '{}'))) THEN
    RAISE EXCEPTION 'To delete, allow Gmail replies and tidying: Settings → Jarvis → Google';
  END IF;

  INSERT INTO "JarvisAction" ("userId", "conversationId", tool, input, status, "expiresAt")
  VALUES (v_me, a."conversationId", 'gmail_trash', jsonb_build_object('ids', jsonb_build_array(v_mail), 'account', v_acct, 'mail_action', a.id), 'pending', now() + interval '10 minutes')
  RETURNING id INTO v_trash;
  v_out := public.fc_jarvis_decide(v_trash, true);
  IF v_out->>'status' IS DISTINCT FROM 'done' THEN RAISE EXCEPTION 'That didn''t work. Nothing was deleted.'; END IF;

  -- the task suggestion and its drafted reply go with the email
  UPDATE "JarvisAction" SET status = 'cancelled', "decidedAt" = now()
   WHERE "userId" = v_me AND status = 'pending' AND (id = a.id OR (tool = 'gmail_send' AND id = a.input->>'replyAction'));
  PERFORM familychat.jarvis_result(a.id, a."conversationId", '🗑️ Moving to the Gmail Bin…');
  RETURN jsonb_build_object('status', 'done');
END $$;

REVOKE ALL ON FUNCTION public.fc_mail_trash(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fc_mail_trash(text) TO authenticated;

-- Google answers later: say "Moved" only when it did, and put the email back on the list when it did not.
CREATE OR REPLACE FUNCTION public.google_action_done(p_user text, p_conv text, p_text text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
DECLARE v_conv text := nullif(split_part(coalesce(p_conv, ''), '#', 1), ''); v_action text := nullif(split_part(coalesce(p_conv, ''), '#', 2), '');
        v_mail "JarvisAction"; v_ok boolean := coalesce(p_text, '') NOT LIKE 'That didn%';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "GoogleAccount" WHERE "userId" = p_user) THEN RETURN; END IF;
  v_conv := coalesce(v_conv, familychat.jarvis_dm(p_user));
  IF v_action IS NOT NULL AND EXISTS (SELECT 1 FROM "JarvisAction" WHERE id = v_action AND "userId" = p_user AND "conversationId" = v_conv) THEN
    PERFORM familychat.jarvis_result(v_action, v_conv, left(p_text, 2000));
    -- a Delete from the email dashboard
    SELECT m.* INTO v_mail FROM "JarvisAction" t JOIN "JarvisAction" m ON m.id = t.input->>'mail_action' AND m."userId" = p_user
     WHERE t.id = v_action AND t."userId" = p_user AND t.tool = 'gmail_trash';
    IF FOUND THEN
      UPDATE "Message" SET content = replace(content, '[[jarvis-action:' || v_mail.id || E']]\n🗑️ Moving to the Gmail Bin…',
             '[[jarvis-action:' || v_mail.id || E']]' || CASE WHEN v_ok THEN E'\n🗑️ Moved to the Gmail Bin' ELSE '' END), "updatedAt" = now() AT TIME ZONE 'UTC'
       WHERE "conversationId" = v_conv AND position('[[jarvis-action:' || v_mail.id || ']]' IN content) > 0;
      IF NOT v_ok THEN
        UPDATE "JarvisAction" SET status = 'pending', "decidedAt" = NULL, "expiresAt" = greatest("expiresAt", now() + interval '1 day')
         WHERE "userId" = p_user AND status = 'cancelled' AND (id = v_mail.id OR (tool = 'gmail_send' AND id = v_mail.input->>'replyAction'));
      END IF;
    END IF;
  ELSE
    PERFORM familychat.jarvis_post(v_conv, left(p_text, 2000));
  END IF;
END $$;

-- remember which account each suggestion came from
DO $p$
DECLARE d text := pg_get_functiondef('public.google_mail_suggest(text,text[],jsonb,text,int,int,bigint)'::regprocedure);
        old text := $o$'subject', left(it->>'subject', 200)))));$o$;
        new text := $n$'subject', left(it->>'subject', 200), 'account', nullif(it->>'account', '')))));$n$;
BEGIN
  IF position(new IN d) > 0 THEN RETURN; END IF;
  IF position(old IN d) = 0 THEN RAISE EXCEPTION 'google_mail_suggest has changed: patch not applied'; END IF;
  EXECUTE replace(d, old, new);
END $p$;
