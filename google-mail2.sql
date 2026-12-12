-- Jarvis phase 2b: email digest, notes on suggestions, and acting on Gmail (reply, send, draft, tidy, bin).
-- Apply after google.sql. Re-runnable. The patched copies of jarvis_tool_exec / fc_jarvis_decide at the end are
-- generated from the live database when this was written, so they keep every other tool as it is.
--
-- Safety: sending and binning always wait for the person's Approve. Drafts and tidying (archive, read/unread,
-- star, labels) are reversible, so Jarvis may do them straight away when asked. Google tools never run in group chats.

INSERT INTO familychat."JarvisPermission" (tool, "minLevel", "requiresConfirm") VALUES
  ('gmail_draft', 'adult', false), ('gmail_tidy', 'adult', false), ('gmail_send', 'adult', true), ('gmail_trash', 'adult', true)
ON CONFLICT (tool) DO UPDATE SET "minLevel" = excluded."minLevel", "requiresConfirm" = excluded."requiresConfirm";

-- what the app shows in Settings → Jarvis → Google
CREATE OR REPLACE FUNCTION public.fc_google_status() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; g "GoogleAccount";
BEGIN
  PERFORM familychat.fc_require_active();
  SELECT * INTO g FROM "GoogleAccount" WHERE "userId" = v_me;
  RETURN jsonb_build_object('allowed', familychat.jarvis_level(v_me) <> 'child',
    'connected', g."userId" IS NOT NULL, 'email', g.email, 'gmailScan', coalesce(g."gmailScan", false),
    'needsReconnect', g.status = 'expired', 'lastScanAt', g."lastScanAt",
    'gmail', coalesce(g.scopes, '{}') && ARRAY['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.modify'],
    'canAct', 'https://www.googleapis.com/auth/gmail.modify' = ANY (coalesce(g.scopes, '{}')),
    'calendar', 'https://www.googleapis.com/auth/calendar.events' = ANY (coalesce(g.scopes, '{}')));
END $$;

CREATE OR REPLACE FUNCTION public.google_oauth_save(p_state text, p_email text, p_token_enc text, p_scopes text[]) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
DECLARE v_user text; v_act boolean := 'https://www.googleapis.com/auth/gmail.modify' = ANY (p_scopes);
        v_gmail boolean := v_act OR 'https://www.googleapis.com/auth/gmail.readonly' = ANY (p_scopes);
        v_cal boolean := 'https://www.googleapis.com/auth/calendar.events' = ANY (p_scopes);
BEGIN
  DELETE FROM "GoogleOAuthState" WHERE state = p_state AND "expiresAt" > now() RETURNING "userId" INTO v_user;
  IF v_user IS NULL THEN RAISE EXCEPTION 'This link expired. Start again from the app.'; END IF;
  IF familychat.jarvis_level(v_user) = 'child' THEN RAISE EXCEPTION 'Not for kids'; END IF;
  INSERT INTO "GoogleAccount" ("userId", email, "tokenEnc", scopes, "gmailScan", "lastScanAt")
  VALUES (v_user, left(p_email, 200), p_token_enc, p_scopes, v_gmail, now())     -- first check at the next slot, not straight away
  ON CONFLICT ("userId") DO UPDATE SET email = excluded.email, "tokenEnc" = excluded."tokenEnc", scopes = excluded.scopes,
    status = 'ok', "updatedAt" = now(),
    "gmailScan" = CASE WHEN v_gmail THEN "GoogleAccount"."gmailScan" OR "GoogleAccount".status = 'expired' ELSE false END;
  PERFORM familychat.jarvis_post(familychat.jarvis_dm(v_user),
    E'🔗 Google connected\n• ' || p_email ||
    CASE WHEN v_act THEN E'\n• Gmail: I check new mail at 8:00, 12:00 and 17:00 and send you one list of things to do. I can also write replies (nothing is sent until you tap Approve), save drafts, and archive, label or star mail when you ask'
         WHEN v_gmail THEN E'\n• Gmail: I check new mail at 8:00, 12:00 and 17:00 and suggest tasks (read-only: I can''t reply or tidy; reconnect and tick every box to allow that)'
         ELSE E'\n• Gmail: not allowed, so no mail checks' END ||
    CASE WHEN v_cal THEN E'\n• Calendar: I can find free time and add events (you Approve each one)' ELSE E'\n• Calendar: not allowed' END ||
    E'\n\nTry “what''s in my inbox that needs doing?” or “reply to the school that Kaylee will be there”. Only you can see your Google stuff 🔒');
  RETURN jsonb_build_object('userId', v_user);
END $$;

-- the mail check finished: remember what was read, send ONE message listing the suggestions (each with its own
-- Approve button), and book the AI cost against the monthly budget
CREATE OR REPLACE FUNCTION public.google_mail_suggest(p_user text, p_seen text[], p_items jsonb, p_model text, p_in int, p_out int, p_cost bigint)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE it jsonb; v_n int := 0; v_due timestamptz; v_all boolean; v_tz text := familychat.task_tz(p_user); v_input jsonb;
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
    VALUES (p_user, v_conv, 'create_task', v_input, 'pending', now() + interval '24 hours') RETURNING id INTO v_action;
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

-- ✏️ on a Jarvis suggestion: the note goes into the person's Jarvis chat as their own message, and Jarvis gets told
-- which suggestion (and email) it is about. A note on a request that isn't an email suggestion replaces that request.
CREATE OR REPLACE FUNCTION public.fc_jarvis_note(p_action_id text, p_note text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth', 'extensions' AS $$
DECLARE v_me text := auth.uid()::text; a "JarvisAction"; v_note text := btrim(coalesce(p_note, '')); v_title text; v_ctx text; v_msg jsonb; v_job bigint;
BEGIN
  PERFORM familychat.fc_require_active();
  IF v_note = '' THEN RAISE EXCEPTION 'Write a note first'; END IF;
  IF length(v_note) > 1000 THEN RAISE EXCEPTION 'That note is too long (1000 characters max)'; END IF;
  SELECT * INTO a FROM "JarvisAction" WHERE id = p_action_id AND "userId" = v_me;
  IF NOT FOUND OR a."createdAt" < now() - interval '7 days' THEN RAISE EXCEPTION 'Action not found'; END IF;
  IF a."conversationId" <> familychat.jarvis_dm(v_me) THEN RAISE EXCEPTION 'Notes only work in your own Jarvis chat'; END IF;
  IF (SELECT enabled FROM "JarvisSettings" WHERE "userId" = v_me) IS FALSE THEN RAISE EXCEPTION 'Jarvis is switched off in your settings'; END IF;
  v_title := coalesce(a.input->>'title', a.input->>'subject', a.input->>'scene', replace(a.tool, '_', ' '));
  IF a.input ? 'email' THEN
    v_ctx := format('They tapped ✏️ on your email suggestion "%s" (still waiting for their Approve as a task). It came from an email from %s, subject "%s", gmail id %s, thread %s: use gmail_read on that id if you need the details. Do what their note asks.',
      v_title, coalesce(a.input->'email'->>'from', '?'), coalesce(a.input->'email'->>'subject', '?'), coalesce(a.input->'email'->>'id', '?'), coalesce(a.input->'email'->>'thread', '?'));
  ELSE
    IF a.status = 'pending' THEN
      UPDATE "JarvisAction" SET status = 'cancelled', "decidedAt" = now(), output = '{"replacedByNote": true}' WHERE id = a.id;
    END IF;
    v_ctx := format('They tapped ✏️ on your earlier %s request (%s). That request is now cancelled; make a new one with their change. The old input was: %s',
      a.tool, v_title, left(a.input::text, 3000));
  END IF;
  v_msg := public.fc_send_message(a."conversationId", 'TEXT', '✏️ ' || left(v_title, 80) || E'\n' || v_note);
  -- the message trigger queued a Jarvis job; the request to Jarvis only goes out when this transaction commits,
  -- so the job can still be given the context
  UPDATE "JarvisJob" SET prompt = v_ctx WHERE "messageId" = v_msg->>'id' AND "userId" = v_me RETURNING id INTO v_job;
  RETURN jsonb_build_object('message', v_msg->>'id', 'job', v_job);
END $$;

-- a fresh draft of an email replaces the older one still waiting for Approve (so only the newest can be sent)
CREATE OR REPLACE FUNCTION public.google_supersede(p_action text) RETURNS int LANGUAGE sql SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
  WITH a AS (SELECT * FROM familychat."JarvisAction" WHERE id = p_action),
  u AS (UPDATE familychat."JarvisAction" x SET status = 'cancelled', "decidedAt" = now(), output = '{"superseded": true}'
        FROM a WHERE x."userId" = a."userId" AND x."conversationId" = a."conversationId" AND x.tool = a.tool
          AND x.status = 'pending' AND x.id <> a.id RETURNING 1)
  SELECT count(*)::int FROM u
$$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['public.google_mail_suggest(text,text[],jsonb,text,int,int,bigint)', 'public.google_supersede(text)',
                           'public.google_oauth_save(text,text,text,text[])'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.fc_google_status()', 'public.fc_jarvis_note(text,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $$;

-- ===== patched copies of existing Jarvis functions (generated from the live database) =====
CREATE OR REPLACE FUNCTION familychat.jarvis_tool_exec(p_user text, p_conv text, p_tool text, p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'extensions'
AS $function$
DECLARE v_out jsonb; v_n int; v_at timestamptz; v_list text; v_b jsonb; v_m jsonb; v_url text;
BEGIN
  -- every app RPC below sees auth.uid() = the asking user, so their own permission checks apply
  PERFORM set_config('request.jwt.claim.sub', p_user, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);

  CASE p_tool
  WHEN 'remember_fact' THEN
    SELECT count(*) INTO v_n FROM "JarvisMemory" WHERE "userId" = p_user;
    IF v_n >= 200 THEN RAISE EXCEPTION 'Memory is full (200 facts). Ask me to forget some first.'; END IF;
    INSERT INTO "JarvisMemory" ("userId", fact, category) VALUES (p_user, btrim(p_input->>'fact'), coalesce(nullif(btrim(p_input->>'category'), ''), 'general'))
      RETURNING jsonb_build_object('id', id, 'fact', fact) INTO v_out;
  WHEN 'forget_fact' THEN
    WITH d AS (DELETE FROM "JarvisMemory" WHERE "userId" = p_user AND (id = p_input->>'id' OR (p_input->>'id' IS NULL AND fact ILIKE '%' || (p_input->>'match') || '%')) RETURNING fact)
    SELECT jsonb_build_object('forgotten', coalesce(jsonb_agg(fact), '[]')) INTO v_out FROM d;
  WHEN 'list_memories' THEN
    SELECT jsonb_build_object('memories', coalesce(jsonb_agg(jsonb_build_object('id', id, 'fact', fact, 'category', category) ORDER BY "createdAt"), '[]')) INTO v_out
    FROM "JarvisMemory" WHERE "userId" = p_user;
  WHEN 'set_reminder' THEN
    v_at := (p_input->>'at')::timestamptz;
    IF v_at < now() - interval '1 minute' THEN RAISE EXCEPTION 'That time is in the past'; END IF;
    IF v_at > now() + interval '366 days' THEN RAISE EXCEPTION 'I can only remind you up to a year ahead'; END IF;
    SELECT count(*) INTO v_n FROM "JarvisReminder" WHERE "userId" = p_user AND "sentAt" IS NULL;
    IF v_n >= 50 THEN RAISE EXCEPTION 'You already have 50 reminders waiting'; END IF;
    INSERT INTO "JarvisReminder" ("userId", text, "dueAt") VALUES (p_user, btrim(p_input->>'text'), v_at)
      RETURNING jsonb_build_object('id', id, 'text', text, 'dueAt', "dueAt") INTO v_out;
  WHEN 'list_reminders' THEN
    SELECT jsonb_build_object('reminders', coalesce(jsonb_agg(jsonb_build_object('text', text, 'dueAt', "dueAt") ORDER BY "dueAt"), '[]')) INTO v_out
    FROM "JarvisReminder" WHERE "userId" = p_user AND "sentAt" IS NULL;
  WHEN 'list_tasks', 'create_task', 'update_task', 'clear_overdue', 'nudge_task' THEN
    IF to_regprocedure('familychat.jarvis_task_tool(text,jsonb)') IS NULL THEN       -- before tasks-jarvis.sql: the old basic tools
      IF p_tool = 'list_tasks' THEN v_out := jsonb_build_object('tasks', public.fc_my_tasks());
      ELSIF p_tool = 'create_task' THEN v_out := public.fc_task_save(NULL, NULL, btrim(p_input->>'title'), p_input->>'notes', (p_input->>'due_at')::timestamptz, coalesce((p_input->>'all_day')::boolean, true), NULL, 'NONE');
      ELSE v_out := jsonb_build_object('status', 'not set up yet'); END IF;
    ELSE v_out := familychat.jarvis_task_tool(p_tool, p_input); END IF;      -- tasks-jarvis.sql
  WHEN 'list_events' THEN
    v_out := jsonb_build_object('events', public.fc_cal_list(coalesce((p_input->>'from')::timestamptz, date_trunc('day', now())),
                                                             coalesce((p_input->>'to')::timestamptz, date_trunc('day', now()) + interval '7 days')));
  WHEN 'create_event' THEN
    v_out := public.fc_cal_save(NULL, btrim(p_input->>'title'), p_input->>'notes', (p_input->>'starts_at')::timestamptz,
                                coalesce((p_input->>'ends_at')::timestamptz, (p_input->>'starts_at')::timestamptz + interval '1 hour'),
                                coalesce((p_input->>'all_day')::boolean, false), coalesce(p_input->>'scope', 'FAMILY'), 'NONE', NULL,
                                (p_input->>'remind_min')::int);
  WHEN 'money_summary' THEN
    v_out := jsonb_build_object('budgets', '[]'::jsonb);
    FOR v_b IN SELECT * FROM jsonb_array_elements(public.fc_fin_list_budgets()) LOOP
      v_m := public.fc_fin_month(v_b->>'id', coalesce((p_input->>'year')::int, extract(year FROM now())::int), coalesce((p_input->>'month')::int, extract(month FROM now())::int));
      v_out := jsonb_set(v_out, '{budgets}', (v_out->'budgets') || jsonb_build_object(
        'name', v_b->>'name', 'currency', v_b->>'currency', 'incomeCents', v_m->'incomeCents', 'expenseCents', v_m->'expenseCents',
        'categories', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', c->>'name', 'kind', c->>'kind', 'spentCents', c->'spentCents', 'limitCents', c->'limitCents'))
                       FILTER (WHERE (c->>'spentCents')::bigint > 0 OR c->>'limitCents' IS NOT NULL), '[]') FROM jsonb_array_elements(v_m->'categories') c)));
    END LOOP;
  WHEN 'run_n8n_workflow' THEN
    v_url := (familychat.jarvis_cfg('n8n_allowlist')::jsonb)->>(p_input->>'workflow');
    IF v_url IS NULL THEN RAISE EXCEPTION 'Workflow "%" is not on the allow-list', p_input->>'workflow'; END IF;
    PERFORM net.http_post(url := v_url, body := coalesce(p_input->'payload', '{}'::jsonb), headers := '{"Content-Type":"application/json"}'::jsonb);
    v_out := jsonb_build_object('started', p_input->>'workflow');
  WHEN 'meal_plan_get', 'meal_plan_set', 'meal_plan_groceries' THEN
    IF to_regprocedure('familychat.jarvis_meal_tool(text,jsonb)') IS NULL THEN v_out := jsonb_build_object('status', 'not set up yet');
    ELSE v_out := familychat.jarvis_meal_tool(p_tool, p_input); END IF;     -- meal-plan.sql
  WHEN 'recipe_search', 'recipe_get', 'recipe_save', 'recipe_groceries' THEN
    IF to_regprocedure('familychat.jarvis_recipe_tool(text,jsonb)') IS NULL THEN v_out := jsonb_build_object('status', 'not set up yet');
    ELSE v_out := familychat.jarvis_recipe_tool(p_tool, p_input); END IF;   -- cookbook.sql
  WHEN 'home_status', 'home_control', 'home_arm', 'home_run_scene', 'home_history', 'home_alerts' THEN
    IF to_regprocedure('familychat.jarvis_home_tool(text,text,jsonb)') IS NULL THEN v_out := jsonb_build_object('status', 'not connected yet');
    ELSE v_out := familychat.jarvis_home_tool(p_conv, p_tool, p_input); END IF;   -- home-jarvis.sql
  WHEN 'gmail_send', 'gmail_trash' THEN                                      -- google-mail2.sql: sent by the Edge Function after Approve
    IF NOT EXISTS (SELECT 1 FROM "GoogleAccount" WHERE "userId" = p_user AND status = 'ok' AND 'https://www.googleapis.com/auth/gmail.modify' = ANY (scopes))
      THEN RAISE EXCEPTION 'Jarvis isn''t allowed to send or change your Gmail yet (Settings → Jarvis → Google → Allow replies)'; END IF;
    PERFORM familychat.google_call('/exec', jsonb_build_object('user', p_user, 'conv', p_conv, 'tool', p_tool, 'input', p_input));
    v_out := jsonb_build_object('status', 'sending');
  WHEN 'google_create_event' THEN                                           -- google.sql: the Edge Function writes it and posts the result
    IF NOT EXISTS (SELECT 1 FROM "GoogleAccount" WHERE "userId" = p_user AND status = 'ok') THEN RAISE EXCEPTION 'Your Google account isn''t connected (Settings → Jarvis → Google)'; END IF;
    PERFORM familychat.google_call('/exec', jsonb_build_object('user', p_user, 'conv', p_conv, 'tool', p_tool, 'input', p_input));
    v_out := jsonb_build_object('status', 'sending');
  ELSE
    RAISE EXCEPTION 'Unknown tool %', p_tool;
  END CASE;
  RETURN v_out;
END $function$;

CREATE OR REPLACE FUNCTION public.fc_jarvis_decide(p_action_id text, p_approve boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'auth', 'extensions'
AS $function$
DECLARE v_me text := auth.uid()::text; a "JarvisAction"; v_out jsonb; v_text text;
BEGIN
  PERFORM familychat.fc_require_active();
  SELECT * INTO a FROM "JarvisAction" WHERE id = p_action_id AND "userId" = v_me FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Action not found'; END IF;
  IF a.status <> 'pending' THEN RETURN jsonb_build_object('status', a.status); END IF;
  IF now() > coalesce(a."expiresAt", a."createdAt" + interval '10 minutes') THEN
    UPDATE "JarvisAction" SET status = 'expired', "decidedAt" = now() WHERE id = a.id;
    PERFORM familychat.jarvis_post(a."conversationId", 'That request expired. Ask me again if you still want it.');
    RETURN jsonb_build_object('status', 'expired');
  END IF;
  IF NOT p_approve THEN
    UPDATE "JarvisAction" SET status = 'cancelled', "decidedAt" = now() WHERE id = a.id;
    PERFORM familychat.jarvis_post(a."conversationId", 'Cancelled. Nothing was done.');
    RETURN jsonb_build_object('status', 'cancelled');
  END IF;
  -- re-check the permission at decision time (a role may have changed since)
  IF familychat.jarvis_level_rank((SELECT "minLevel" FROM "JarvisPermission" WHERE tool = a.tool)) > familychat.jarvis_level_rank(familychat.jarvis_level(v_me)) THEN
    UPDATE "JarvisAction" SET status = 'denied', "decidedAt" = now() WHERE id = a.id;
    RETURN jsonb_build_object('status', 'denied');
  END IF;
  BEGIN
    v_out := familychat.jarvis_tool_exec(v_me, a."conversationId", a.tool, a.input);
    UPDATE "JarvisAction" SET status = 'done', output = v_out, "decidedAt" = now() WHERE id = a.id;
    v_text := CASE a.tool WHEN 'create_event' THEN 'Done: "' || (a.input->>'title') || '" is in the calendar.'
                          WHEN 'run_n8n_workflow' THEN 'Done: started ' || (a.input->>'workflow') || '.'
                          WHEN 'home_arm' THEN 'Sent: arming the alarm (' || CASE a.input->>'action' WHEN 'arm_away' THEN 'away' ELSE 'stay' END || ')' || CASE WHEN jsonb_array_length(coalesce(a.input->'bypass', '[]')) > 0 THEN ', bypassing ' || (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(a.input->'bypass') x) ELSE '' END || '. If a door is open it won''t arm; the Home tab will say.'
                          WHEN 'home_run_scene' THEN 'Sent: scene "' || coalesce(v_out->>'scene', a.input->>'scene') || '"' ||
                            CASE WHEN jsonb_array_length(coalesce(v_out->'skipped', '[]')) > 0 THEN ' (skipped: ' || (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(v_out->'skipped') x) || ')' ELSE '' END || '.'
                          WHEN 'clear_overdue' THEN CASE WHEN coalesce((v_out->>'moved')::int, 0) = 0 THEN '✅ Nothing to move — no overdue tasks left.'
                            ELSE '✅ Moved to ' || coalesce(a.input->>'to', 'today') || E'\n• ' || (v_out->>'moved') || ' task' || CASE WHEN v_out->>'moved' = '1' THEN '' ELSE 's' END END
                          WHEN 'create_task' THEN E'✅ Added to your tasks\n• ' || coalesce(a.input->>'title', 'the task')
                          WHEN 'update_task' THEN E'✅ Updated\n• ' || coalesce(v_out->'task'->>'title', 'the task') ||
                            CASE WHEN v_out->'task'->>'due' IS NOT NULL THEN ' · ' || to_char((v_out->'task'->>'due')::timestamptz AT TIME ZONE CASE WHEN (v_out->'task'->>'allDay')::boolean THEN 'UTC' ELSE familychat.task_tz(v_me) END, 'Dy DD Mon') ELSE '' END
                          WHEN 'google_create_event' THEN '⏳ Adding it to your Google Calendar…'
                          WHEN 'gmail_send' THEN '📤 Sending your email…'
                          WHEN 'gmail_trash' THEN '🗑️ Moving ' || jsonb_array_length(coalesce(a.input->'ids', '[]')) || ' email' || CASE WHEN jsonb_array_length(coalesce(a.input->'ids', '[]')) = 1 THEN '' ELSE 's' END || ' to the Bin…'
                          ELSE 'Done.' END;
  EXCEPTION WHEN OTHERS THEN
    UPDATE "JarvisAction" SET status = 'failed', output = jsonb_build_object('error', SQLERRM), "decidedAt" = now() WHERE id = a.id;
    v_text := 'That didn''t work: ' || SQLERRM;
  END;
  PERFORM set_config('request.jwt.claim.sub', v_me, true);
  PERFORM familychat.jarvis_post(a."conversationId", v_text);
  RETURN jsonb_build_object('status', (SELECT status FROM "JarvisAction" WHERE id = a.id), 'output', v_out);
END $function$;
