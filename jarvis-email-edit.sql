-- Edit an email Jarvis drafted (a meeting recap) before you approve it. Only the person who asked, only while it is waiting for Approve.
-- The layout is rebuilt from these slots when it is sent, so whatever you edit is exactly what goes out.

CREATE OR REPLACE FUNCTION public.fc_jarvis_email_preview(p_action_id text) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
  SELECT jsonb_build_object('status', a.status, 'to', a.input->>'to', 'cc', a.input->>'cc', 'subject', a.input->>'subject',
                            'recap', a.input->'recap', 'body', CASE WHEN a.input ? 'recap' THEN NULL ELSE left(a.input->>'body', 4000) END)
  FROM "JarvisAction" a WHERE a.id = p_action_id AND a."userId" = auth.uid()::text AND a.tool = 'gmail_send'
$$;

CREATE OR REPLACE FUNCTION public.fc_jarvis_email_edit(p_action_id text, p_edit jsonb) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; a "JarvisAction"; r jsonb; v_to text; v_subject text; v_clean jsonb; x jsonb; acts jsonb := '[]'; s text;
  addr text;
BEGIN
  PERFORM familychat.fc_require_active();
  SELECT * INTO a FROM "JarvisAction" WHERE id = p_action_id AND "userId" = v_me AND tool = 'gmail_send';
  IF NOT FOUND THEN RAISE EXCEPTION 'Action not found'; END IF;
  IF a.status <> 'pending' OR now() > coalesce(a."expiresAt", a."createdAt" + interval '10 minutes') THEN RAISE EXCEPTION 'This email can no longer be edited'; END IF;
  IF NOT (a.input ? 'recap') THEN RAISE EXCEPTION 'Only meeting recaps can be edited here'; END IF;
  IF jsonb_typeof(p_edit) <> 'object' THEN RAISE EXCEPTION 'Nothing to change'; END IF;
  v_to := btrim(coalesce(p_edit->>'to', a.input->>'to'));
  FOREACH addr IN ARRAY regexp_split_to_array(v_to, '\s*[,;]\s*') LOOP
    IF addr !~ '^[^<>@\s]+@[^<>@\s]+\.[^<>@\s]+$' AND addr !~ '^[^<>]{0,100}<[^<>@\s]+@[^<>@\s]+\.[^<>@\s]+>$' THEN RAISE EXCEPTION '"%" isn''t an email address', addr; END IF;
  END LOOP;
  IF cardinality(regexp_split_to_array(v_to, '\s*[,;]\s*')) > 10 THEN RAISE EXCEPTION 'At most 10 addresses'; END IF;
  v_subject := left(regexp_replace(coalesce(p_edit->>'subject', a.input->>'subject', ''), '[\r\n]+', ' ', 'g'), 250);
  r := coalesce(p_edit->'recap', a.input->'recap');
  IF jsonb_typeof(r) <> 'object' THEN RAISE EXCEPTION 'Nothing to change'; END IF;
  IF jsonb_typeof(r->'actions') = 'array' THEN
    IF jsonb_array_length(r->'actions') > 30 THEN RAISE EXCEPTION 'At most 30 actions'; END IF;
    FOR x IN SELECT * FROM jsonb_array_elements(r->'actions') LOOP
      IF btrim(coalesce(x->>'text', '')) = '' THEN CONTINUE; END IF;
      acts := acts || jsonb_build_array(jsonb_build_object('text', left(x->>'text', 300), 'owner', left(coalesce(nullif(btrim(x->>'owner'), ''), 'Unassigned'), 40),
                                                              'due', CASE WHEN coalesce(x->>'due', '') ~ '^\d{4}-\d{2}-\d{2}$' THEN x->>'due' ELSE NULL END));
    END LOOP;
  END IF;
  v_clean := jsonb_build_object(
    'title', left(coalesce(r->>'title', ''), 120), 'when', left(coalesce(r->>'when', ''), 160),
    'attendees', CASE WHEN jsonb_typeof(r->'attendees') = 'array' THEN (SELECT coalesce(jsonb_agg(left(e, 60)), '[]') FROM jsonb_array_elements_text(r->'attendees') e WHERE btrim(e) <> '' LIMIT 30) ELSE '[]'::jsonb END,
    'summary', left(coalesce(r->>'summary', ''), 600),
    'decisions', CASE WHEN jsonb_typeof(r->'decisions') = 'array' THEN (SELECT coalesce(jsonb_agg(left(e, 300)), '[]') FROM jsonb_array_elements_text(r->'decisions') e WHERE btrim(e) <> '') ELSE '[]'::jsonb END,
    'actions', acts,
    'questions', CASE WHEN jsonb_typeof(r->'questions') = 'array' THEN (SELECT coalesce(jsonb_agg(left(e, 300)), '[]') FROM jsonb_array_elements_text(r->'questions') e WHERE btrim(e) <> '') ELSE '[]'::jsonb END,
    'next_meeting', left(coalesce(r->>'next_meeting', ''), 120), 'from_name', left(coalesce(r->>'from_name', ''), 60));
  UPDATE "JarvisAction" SET input = (input - 'html' - 'body') || jsonb_build_object('to', v_to, 'subject', v_subject, 'recap', v_clean, 'body', 'Meeting recap: ' || coalesce(nullif(v_clean->>'title', ''), v_subject))
  WHERE id = a.id AND status = 'pending';
  RETURN jsonb_build_object('ok', true);
END $$;

DO $g$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['public.fc_jarvis_email_preview(text)', 'public.fc_jarvis_email_edit(text,jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $g$;
