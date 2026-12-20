-- Dashboard email card: the daily mail check's suggestions (and ready-to-approve reply wordings) as rows the app can act on.
-- Suggestions now stay for 3 days instead of 1, so they are still there the morning after.

CREATE OR REPLACE FUNCTION public.google_mail_suggest(p_user text, p_seen text[], p_items jsonb, p_model text, p_in int, p_out int, p_cost bigint)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE v_reply text; w jsonb; v_opts jsonb; it jsonb; v_n int := 0; v_due timestamptz; v_all boolean; v_tz text := familychat.task_tz(p_user); v_input jsonb;
        v_conv text; v_action text; v_body text := ''; v_title text;
BEGIN
  INSERT INTO "MailSeen" ("userId", "messageId") SELECT p_user, i FROM unnest(coalesce(p_seen, '{}')) i ON CONFLICT DO NOTHING;
  DELETE FROM "MailSeen" WHERE "userId" = p_user AND "seenAt" < now() - interval '30 days';
  IF p_model IS NOT NULL THEN
    INSERT INTO "JarvisJob" ("userId", "conversationId", kind, status, provider, model, "inputTokens", "outputTokens", "costMicros", "startedAt", "finishedAt")
    VALUES (p_user, familychat.jarvis_dm(p_user), 'mail', 'done', 'anthropic', p_model, p_in, p_out, p_cost, now(), now());
  END IF;
  IF familychat.jarvis_level(p_user) = 'child' THEN RETURN 0; END IF;
  v_conv := familychat.jarvis_dm(p_user);
  FOR it IN SELECT * FROM jsonb_array_elements(coalesce(p_items, '[]')) LIMIT 4 LOOP
    CONTINUE WHEN coalesce(btrim(it->>'title'), '') = '' OR coalesce(it->>'id', '') = '';
    CONTINUE WHEN EXISTS (SELECT 1 FROM "JarvisAlertLog" WHERE "userId" = p_user AND key = 'mail:' || (it->>'id'));
    INSERT INTO "JarvisAlertLog" ("userId", key, kind, sent) VALUES (p_user, 'mail:' || (it->>'id'), 'mail', true);
    v_title := left(btrim(it->>'title'), 120);
    v_all := (it->>'due') ~ '^\d{4}-\d{2}-\d{2}$';
    BEGIN
      v_due := CASE WHEN v_all THEN ((it->>'due') || 'T00:00:00Z')::timestamptz ELSE (it->>'due')::timestamptz END;
    EXCEPTION WHEN OTHERS THEN v_due := NULL; END;
    v_input := jsonb_strip_nulls(jsonb_build_object('title', v_title,
      'notes', left('From your email: ' || coalesce(it->>'from', '') || ' — “' || coalesce(it->>'subject', '') || '”' ||
                    CASE WHEN it->>'thread' ~ '^[0-9a-f]+$' THEN E'\nhttps://mail.google.com/mail/#all/' || (it->>'thread') ELSE '' END, 600),
      'due_at', CASE WHEN v_due IS NULL THEN NULL WHEN v_all THEN to_char(v_due AT TIME ZONE 'UTC', 'YYYY-MM-DD') ELSE to_char(v_due, 'YYYY-MM-DD"T"HH24:MI:SSOF') END,
      'priority', CASE WHEN it->>'priority' IN ('low', 'medium', 'high') THEN it->>'priority' END,
      'remind_min', CASE WHEN v_due IS NOT NULL AND NOT v_all THEN '[60]'::jsonb END,
      -- kept with the suggestion so a ✏️ note can tell Jarvis which email it was (the task tool ignores it)
      'email', jsonb_strip_nulls(jsonb_build_object('id', it->>'id', 'thread', it->>'thread', 'from', left(it->>'from', 120), 'subject', left(it->>'subject', 200)))));
    INSERT INTO "JarvisAction" ("userId", "conversationId", tool, input, status, "expiresAt")
    VALUES (p_user, v_conv, 'create_task', v_input, 'pending', now() + interval '3 days') RETURNING id INTO v_action;
    -- an email that needs an answer also gets a drafted reply with up to 3 wordings (shown on the dashboard; nothing is sent until Approve)
    v_reply := NULL;
    IF jsonb_typeof(it->'reply') = 'array' AND jsonb_array_length(it->'reply') > 0 AND coalesce(it->>'fromEmail', '') ~ '^[^\s@"<>,;]+@[^\s@"<>,;]+\.[^\s@"<>,;]+$' THEN
      SELECT coalesce(jsonb_agg(jsonb_build_object('label', left(coalesce(nullif(btrim(x->>'label'), ''), 'Option'), 20), 'body', left(x->>'body', 3000))), '[]') INTO v_opts
        FROM (SELECT x FROM jsonb_array_elements(it->'reply') x WHERE btrim(coalesce(x->>'body', '')) <> '' LIMIT 3) q;
      IF jsonb_array_length(v_opts) > 0 THEN
        INSERT INTO "JarvisAction" ("userId", "conversationId", tool, input, status, "expiresAt")
        VALUES (p_user, v_conv, 'gmail_send', jsonb_strip_nulls(jsonb_build_object('account', nullif(it->>'account', ''), 'reply_to_id', it->>'id', 'to', it->>'fromEmail',
          'subject', 'Re: ' || left(regexp_replace(coalesce(it->>'subject', ''), '^(re:\s*)+', '', 'i'), 190), 'body', v_opts->0->>'body', 'options', v_opts, 'pick', 0)),
          'pending', now() + interval '3 days') RETURNING id INTO v_reply;
        UPDATE "JarvisAction" SET input = input || jsonb_build_object('replyAction', v_reply) WHERE id = v_action;
      END IF;
    END IF;
    v_n := v_n + 1;
    v_body := v_body || E'\n\n' || v_n || '. ' || v_title ||
      CASE WHEN v_due IS NULL THEN ''
           WHEN v_all THEN ' · ' || to_char(v_due AT TIME ZONE 'UTC', 'Dy DD Mon')
           ELSE ' · ' || to_char(v_due AT TIME ZONE v_tz, 'Dy DD Mon HH24:MI') END ||
      E'\n    ' || left(coalesce(nullif(it->>'from', ''), 'someone'), 60) || ': ' || left(coalesce(it->>'subject', ''), 90) ||
      ' [[jarvis-action:' || v_action || ']]';
  END LOOP;
  IF v_n > 0 THEN
    PERFORM familychat.jarvis_post(v_conv,
      '📧 ' || CASE WHEN v_n = 1 THEN 'One thing' ELSE v_n || ' things' END || ' from your email' || v_body ||
      E'\n\nApprove adds it to your tasks. Tap ✏️ to tell me anything else, like “reply saying yes” or “archive it”.');
  END IF;
  RETURN v_n;
END $$;

-- the dashboard rows: still-pending email suggestions of mine that I haven't snoozed
CREATE OR REPLACE FUNCTION public.fc_mail_widget() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text;
BEGIN
  PERFORM familychat.fc_require_active();
  IF familychat.jarvis_level(v_me) = 'child' THEN RETURN '[]'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'title', a.input->>'title', 'from', a.input->'email'->>'from', 'subject', a.input->'email'->>'subject',
            'due', a.input->>'due_at', 'at', a."createdAt", 'replyAction', CASE WHEN r.status = 'pending' AND r."expiresAt" > now() THEN r.id END) ORDER BY a."createdAt" DESC), '[]')
          FROM "JarvisAction" a LEFT JOIN "JarvisAction" r ON r.id = a.input->>'replyAction' AND r."userId" = v_me
          WHERE a."userId" = v_me AND a.tool = 'create_task' AND a.status = 'pending' AND a.input ? 'email' AND a."expiresAt" > now()
            AND coalesce((a.input->>'hideUntil')::timestamptz, now() - interval '1 second') <= now());
END $$;

CREATE OR REPLACE FUNCTION public.fc_mail_snooze(p_action_id text, p_days int) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_until timestamptz := now() + make_interval(days => greatest(1, least(coalesce(p_days, 1), 14)));
BEGIN
  PERFORM familychat.fc_require_active();
  UPDATE "JarvisAction" SET input = input || jsonb_build_object('hideUntil', v_until), "expiresAt" = greatest("expiresAt", v_until + interval '2 days')
   WHERE id = p_action_id AND "userId" = auth.uid()::text AND tool = 'create_task' AND status = 'pending' AND input ? 'email';
  UPDATE "JarvisAction" SET "expiresAt" = greatest("expiresAt", v_until + interval '2 days')
   WHERE "userId" = auth.uid()::text AND tool = 'gmail_send' AND status = 'pending'
     AND id = (SELECT input->>'replyAction' FROM "JarvisAction" WHERE id = p_action_id);
END $$;

DO $g$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['public.fc_mail_widget()', 'public.fc_mail_snooze(text,int)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $g$;
