-- Edit an ordinary email/reply Jarvis drafted (to, subject, message) before you approve it.
-- Only the person who asked, only while it is waiting for Approve. Picking a wording is dropped once you edit by hand.

CREATE OR REPLACE FUNCTION public.fc_jarvis_email_text_edit(p_action_id text, p_to text, p_subject text, p_body text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; a "JarvisAction"; v_to text; v_subject text; v_body text; addr text;
BEGIN
  PERFORM familychat.fc_require_active();
  SELECT * INTO a FROM "JarvisAction" WHERE id = p_action_id AND "userId" = v_me AND tool = 'gmail_send';
  IF NOT FOUND THEN RAISE EXCEPTION 'Action not found'; END IF;
  IF a.status <> 'pending' OR now() > coalesce(a."expiresAt", a."createdAt" + interval '10 minutes') THEN RAISE EXCEPTION 'This email can no longer be edited'; END IF;
  IF a.input ? 'recap' THEN RAISE EXCEPTION 'Use the recap editor for meeting recaps'; END IF;
  v_to := btrim(coalesce(p_to, a.input->>'to'));
  IF v_to = '' THEN RAISE EXCEPTION 'Add an email address'; END IF;
  FOREACH addr IN ARRAY regexp_split_to_array(v_to, '\s*[,;]\s*') LOOP
    IF addr !~ '^[^<>@\s]+@[^<>@\s]+\.[^<>@\s]+$' AND addr !~ '^[^<>]{0,100}<[^<>@\s]+@[^<>@\s]+\.[^<>@\s]+>$' THEN RAISE EXCEPTION '"%" isn''t an email address', addr; END IF;
  END LOOP;
  IF cardinality(regexp_split_to_array(v_to, '\s*[,;]\s*')) > 10 THEN RAISE EXCEPTION 'At most 10 addresses'; END IF;
  v_subject := left(regexp_replace(coalesce(p_subject, a.input->>'subject', ''), '[\r\n]+', ' ', 'g'), 250);
  v_body := left(coalesce(p_body, a.input->>'body', ''), 8000);
  IF btrim(v_body) = '' THEN RAISE EXCEPTION 'The message is empty'; END IF;
  UPDATE "JarvisAction" SET input = (input - 'html' - 'options' - 'pick') || jsonb_build_object('to', v_to, 'subject', v_subject, 'body', v_body)
  WHERE id = a.id AND status = 'pending';
  RETURN jsonb_build_object('ok', true);
END $$;

DO $g$ BEGIN
  REVOKE ALL ON FUNCTION public.fc_jarvis_email_text_edit(text,text,text,text) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.fc_jarvis_email_text_edit(text,text,text,text) TO authenticated;
END $g$;
