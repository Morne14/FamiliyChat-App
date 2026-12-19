-- Otter meeting summaries -> a recap email draft waiting in the person's Jarvis chat.
-- The google function finds the Otter "Meeting Summary for ..." mail, has Claude fill the recap fields, then calls this.
-- The draft is a normal pending gmail_send with a `recap`, so the app's preview + Edit form and the Approve step work unchanged.
-- Nothing is sent until the person taps Approve. "To" starts as their own address; they change it in Edit.
CREATE OR REPLACE FUNCTION public.google_otter_recap(p_user text, p_mail_id text, p_account text, p_recap jsonb,
  p_model text, p_in int, p_out int, p_cost bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE v_conv text; v_action text; v_title text; v_input jsonb; v_na int; v_nd int;
BEGIN
  IF coalesce(p_mail_id, '') = '' OR jsonb_typeof(p_recap) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  IF p_model IS NOT NULL THEN
    INSERT INTO "JarvisJob" ("userId", "conversationId", kind, status, provider, model, "inputTokens", "outputTokens", "costMicros", "startedAt", "finishedAt")
    VALUES (p_user, familychat.jarvis_dm(p_user), 'mail', 'done', 'anthropic', p_model, p_in, p_out, p_cost, now(), now());
  END IF;
  IF familychat.jarvis_level(p_user) = 'child' THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM "JarvisAlertLog" WHERE "userId" = p_user AND key = 'otter:' || p_mail_id) THEN RETURN false; END IF;
  INSERT INTO "JarvisAlertLog" ("userId", key, kind, sent) VALUES (p_user, 'otter:' || p_mail_id, 'mail', true);
  v_title := left(btrim(coalesce(nullif(p_recap->>'title', ''), 'Meeting')), 120);
  v_na := CASE WHEN jsonb_typeof(p_recap->'actions') = 'array' THEN jsonb_array_length(p_recap->'actions') ELSE 0 END;
  v_nd := CASE WHEN jsonb_typeof(p_recap->'decisions') = 'array' THEN jsonb_array_length(p_recap->'decisions') ELSE 0 END;
  v_conv := familychat.jarvis_dm(p_user);
  v_input := jsonb_strip_nulls(jsonb_build_object('account', nullif(p_account, ''), 'to', nullif(p_account, ''),
    'subject', 'Meeting recap: ' || v_title, 'body', 'Meeting recap: ' || v_title, 'recap', p_recap));
  INSERT INTO "JarvisAction" ("userId", "conversationId", tool, input, status, "expiresAt")
  VALUES (p_user, v_conv, 'gmail_send', v_input, 'pending', now() + interval '3 days') RETURNING id INTO v_action;
  PERFORM familychat.jarvis_post(v_conv,
    '📝 Your Otter notes for “' || v_title || E'” are ready as a recap email.\n'
    || v_nd || CASE WHEN v_nd = 1 THEN ' decision' ELSE ' decisions' END || ' · ' || v_na || CASE WHEN v_na = 1 THEN ' action' ELSE ' actions' END
    || E'\n\nIt is addressed to you for now. Tap Edit to check it and add who it goes to, then Approve to send. Nothing goes out until you do. '
    || '[[jarvis-action:' || v_action || ']]');
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.google_otter_recap(text, text, text, jsonb, text, int, int, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.google_otter_recap(text, text, text, jsonb, text, int, int, bigint) TO service_role;
