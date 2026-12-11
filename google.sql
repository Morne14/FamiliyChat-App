-- Jarvis phase 2: each adult connects their OWN Google account (Gmail read-only + Google Calendar events).
-- Needs jarvis.sql, jarvis-alerts.sql, tasks-jarvis.sql. Safe to re-run.
--  * The refresh token is encrypted by the `google` Edge Function (key only in its secrets) and stored here in a table
--    nobody can read through the API. Only the service role (the Edge Functions) reads it, through the functions below.
--  * Gmail is never changed: read-only scope. Jarvis only SUGGESTS tasks from mail; the person taps Approve.
--  * Nobody sees anyone else's mail or Google calendar: every Google tool uses the asking person's own account,
--    and never in a group chat. Kids can't connect.
--  * Mail check: 08:00, 12:00 and 17:00 local (skipped inside quiet hours), at most 4 suggestions per check.

CREATE TABLE IF NOT EXISTS familychat."GoogleAccount" (
  "userId" text PRIMARY KEY REFERENCES familychat."User"(id) ON DELETE CASCADE,
  email text NOT NULL,
  "tokenEnc" text NOT NULL,                         -- AES-GCM, encrypted by the Edge Function
  scopes text[] NOT NULL DEFAULT '{}',
  "gmailScan" boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'expired')),
  "lastScanAt" timestamptz,
  "connectedAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS familychat."GoogleOAuthState" (
  state text PRIMARY KEY,
  "userId" text NOT NULL REFERENCES familychat."User"(id) ON DELETE CASCADE,
  "expiresAt" timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS familychat."MailSeen" (
  "userId" text NOT NULL REFERENCES familychat."User"(id) ON DELETE CASCADE,
  "messageId" text NOT NULL,
  "seenAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("userId", "messageId")
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['GoogleAccount','GoogleOAuthState','MailSeen'] LOOP
    EXECUTE format('ALTER TABLE familychat.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON familychat.%I FROM anon, authenticated', t);
  END LOOP;
END $$;

ALTER TABLE familychat."JarvisJob" DROP CONSTRAINT IF EXISTS "JarvisJob_kind_check";
ALTER TABLE familychat."JarvisJob" ADD CONSTRAINT "JarvisJob_kind_check" CHECK (kind IN ('dm', 'mention', 'ask', 'import', 'mail'));

INSERT INTO familychat."JarvisConfig" (key, value)
SELECT 'google_function_url', regexp_replace(value, '/jarvis$', '/google') FROM familychat."JarvisConfig" WHERE key = 'function_url'
ON CONFLICT (key) DO NOTHING;

-- Google tools. The Edge Function runs the read-only ones itself (after checking the person's level and that it's their own
-- account); google_create_event goes through the usual Approve button.
INSERT INTO familychat."JarvisPermission" (tool, "minLevel", "requiresConfirm") VALUES
  ('gmail_search', 'adult', false), ('gmail_read', 'adult', false), ('google_calendar_events', 'adult', false),
  ('find_free_time', 'adult', false), ('google_create_event', 'adult', true)
ON CONFLICT (tool) DO UPDATE SET "minLevel" = excluded."minLevel", "requiresConfirm" = excluded."requiresConfirm";

-- call the google Edge Function from the database (secret header = the Jarvis webhook secret)
CREATE OR REPLACE FUNCTION familychat.google_call(p_path text, p_body jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'extensions' AS $$
DECLARE v_url text := familychat.jarvis_cfg('google_function_url');
BEGIN
  IF v_url IS NULL THEN RAISE EXCEPTION 'Google is not set up yet'; END IF;
  PERFORM net.http_post(url := v_url || p_path, body := p_body,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-jarvis-secret', familychat.jarvis_cfg('webhook_secret')),
    timeout_milliseconds := 5000);
END $$;

-- ---------- app (signed-in person, their own account only) ----------
CREATE OR REPLACE FUNCTION public.fc_google_status() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; g "GoogleAccount";
BEGIN
  PERFORM familychat.fc_require_active();
  SELECT * INTO g FROM "GoogleAccount" WHERE "userId" = v_me;
  RETURN jsonb_build_object('allowed', familychat.jarvis_level(v_me) <> 'child',
    'connected', g."userId" IS NOT NULL, 'email', g.email, 'gmailScan', coalesce(g."gmailScan", false),
    'needsReconnect', g.status = 'expired', 'lastScanAt', g."lastScanAt",
    'gmail', 'https://www.googleapis.com/auth/gmail.readonly' = ANY (coalesce(g.scopes, '{}')),
    'calendar', 'https://www.googleapis.com/auth/calendar.events' = ANY (coalesce(g.scopes, '{}')));
END $$;

-- returns the web address to open in the browser (Google's consent screen, through our Edge Function)
CREATE OR REPLACE FUNCTION public.fc_google_connect_start() RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth', 'extensions' AS $$
DECLARE v_me text := auth.uid()::text; v_state text := encode(gen_random_bytes(24), 'hex'); v_url text := familychat.jarvis_cfg('google_function_url');
BEGIN
  PERFORM familychat.fc_require_active();
  IF familychat.jarvis_level(v_me) = 'child' THEN RAISE EXCEPTION 'Ask a parent: Google accounts are for grown-ups for now'; END IF;
  IF v_url IS NULL THEN RAISE EXCEPTION 'Google is not set up yet'; END IF;
  DELETE FROM "GoogleOAuthState" WHERE "expiresAt" < now() OR "userId" = v_me;
  INSERT INTO "GoogleOAuthState" (state, "userId", "expiresAt") VALUES (v_state, v_me, now() + interval '15 minutes');
  RETURN v_url || '/start?state=' || v_state;
END $$;

CREATE OR REPLACE FUNCTION public.fc_google_set_scan(p_on boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth' AS $$
BEGIN
  PERFORM familychat.fc_require_active();
  UPDATE "GoogleAccount" SET "gmailScan" = coalesce(p_on, false), "updatedAt" = now() WHERE "userId" = auth.uid()::text;
  IF NOT FOUND THEN RAISE EXCEPTION 'Connect your Google account first'; END IF;
  RETURN public.fc_google_status();
END $$;

-- forget the account here and ask Google to cancel the access too
CREATE OR REPLACE FUNCTION public.fc_google_disconnect() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth', 'extensions' AS $$
DECLARE v_me text := auth.uid()::text; g "GoogleAccount";
BEGIN
  PERFORM familychat.fc_require_active();
  DELETE FROM "GoogleAccount" WHERE "userId" = v_me RETURNING * INTO g;
  DELETE FROM "MailSeen" WHERE "userId" = v_me;
  IF g."userId" IS NOT NULL THEN
    BEGIN PERFORM familychat.google_call('/revoke', jsonb_build_object('tokenEnc', g."tokenEnc"));
    EXCEPTION WHEN OTHERS THEN NULL; END;            -- removed here either way
  END IF;
  RETURN public.fc_google_status();
END $$;

-- ---------- Edge Function only (service role) ----------
CREATE OR REPLACE FUNCTION public.google_oauth_check(p_state text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
  SELECT "userId" FROM familychat."GoogleOAuthState" WHERE state = p_state AND "expiresAt" > now()
$$;

CREATE OR REPLACE FUNCTION public.google_oauth_save(p_state text, p_email text, p_token_enc text, p_scopes text[]) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
DECLARE v_user text; v_gmail boolean := 'https://www.googleapis.com/auth/gmail.readonly' = ANY (p_scopes);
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
    CASE WHEN v_gmail THEN E'\n• Gmail: I''ll peek at new mail at 8:00, 12:00 and 17:00 and suggest tasks (read-only, I never send or delete)' ELSE E'\n• Gmail: not allowed, so no mail checks' END ||
    CASE WHEN v_cal THEN E'\n• Calendar: I can find free time and add events (you Approve each one)' ELSE E'\n• Calendar: not allowed' END ||
    E'\n\nTry “what''s in my inbox that needs doing?” or “find an hour this week for the garage”. Only you can see your Google stuff 🔒');
  RETURN jsonb_build_object('userId', v_user);
END $$;

CREATE OR REPLACE FUNCTION public.google_account(p_user text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
  SELECT jsonb_build_object('email', email, 'tokenEnc', "tokenEnc", 'scopes', scopes, 'status', status, 'gmailScan', "gmailScan",
                            'timeZone', familychat.task_tz(p_user), 'level', familychat.jarvis_level(p_user),
                            'overBudget', (SELECT coalesce(sum("costMicros"), 0) / 1e6 FROM familychat."JarvisJob" WHERE "createdAt" >= date_trunc('month', now()))
                                          >= coalesce(familychat.jarvis_cfg('monthly_budget_usd')::numeric, 10))
  FROM familychat."GoogleAccount" WHERE "userId" = p_user AND familychat.jarvis_level(p_user) <> 'child'
$$;

-- Google refused the saved access (revoked in Google, password change, or expired): tell the person once
CREATE OR REPLACE FUNCTION public.google_mark_expired(p_user text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
BEGIN
  UPDATE "GoogleAccount" SET status = 'expired', "updatedAt" = now() WHERE "userId" = p_user AND status = 'ok';
  IF FOUND THEN
    PERFORM familychat.jarvis_post(familychat.jarvis_dm(p_user),
      E'🔌 Google needs reconnecting\n• Google stopped letting me in to your account\n\nSettings → Jarvis → Google → Reconnect, and I''m back on it.');
  END IF;
END $$;

-- who is due a mail check now (claims them, so two runs never check the same person twice)
CREATE OR REPLACE FUNCTION public.google_scan_due() RETURNS text[] LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
DECLARE v text[];
BEGIN
  WITH due AS (
    SELECT g."userId" FROM "GoogleAccount" g LEFT JOIN "JarvisSettings" s ON s."userId" = g."userId"
    CROSS JOIN LATERAL (SELECT (now() AT TIME ZONE familychat.task_tz(g."userId"))::time AS t) l
    WHERE g."gmailScan" AND g.status = 'ok' AND familychat.jarvis_level(g."userId") <> 'child'
      AND coalesce(s.enabled, true)
      AND (l.t BETWEEN '08:00' AND '08:59' OR l.t BETWEEN '12:00' AND '12:59' OR l.t BETWEEN '17:00' AND '17:59')
      AND (g."lastScanAt" IS NULL OR g."lastScanAt" < now() - interval '2 hours')
      AND NOT (CASE WHEN coalesce(s."quietFrom", '21:30') > coalesce(s."quietTo", '07:00')
                    THEN l.t >= coalesce(s."quietFrom", '21:30') OR l.t < coalesce(s."quietTo", '07:00')
                    ELSE l.t >= coalesce(s."quietFrom", '21:30') AND l.t < coalesce(s."quietTo", '07:00') END)
    FOR UPDATE OF g SKIP LOCKED),
  upd AS (UPDATE "GoogleAccount" g SET "lastScanAt" = now() FROM due WHERE g."userId" = due."userId" RETURNING g."userId")
  SELECT coalesce(array_agg("userId"), '{}') INTO v FROM upd;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.google_mail_unseen(p_user text, p_ids text[]) RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
  SELECT coalesce(array_agg(i), '{}') FROM unnest(p_ids) i
  WHERE NOT EXISTS (SELECT 1 FROM familychat."MailSeen" m WHERE m."userId" = p_user AND m."messageId" = i)
$$;

-- the mail check finished: remember what was read, send each suggestion as a Jarvis message with an Approve button,
-- and book the AI cost against the monthly budget
CREATE OR REPLACE FUNCTION public.google_mail_suggest(p_user text, p_seen text[], p_items jsonb, p_model text, p_in int, p_out int, p_cost bigint)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE it jsonb; v_n int := 0; v_due timestamptz; v_all boolean; v_tz text := familychat.task_tz(p_user); v_text text; v_input jsonb;
BEGIN
  INSERT INTO "MailSeen" ("userId", "messageId") SELECT p_user, i FROM unnest(coalesce(p_seen, '{}')) i ON CONFLICT DO NOTHING;
  DELETE FROM "MailSeen" WHERE "userId" = p_user AND "seenAt" < now() - interval '30 days';
  IF p_model IS NOT NULL THEN
    INSERT INTO "JarvisJob" ("userId", "conversationId", kind, status, provider, model, "inputTokens", "outputTokens", "costMicros", "startedAt", "finishedAt")
    VALUES (p_user, familychat.jarvis_dm(p_user), 'mail', 'done', 'anthropic', p_model, p_in, p_out, p_cost, now(), now());
  END IF;
  FOR it IN SELECT * FROM jsonb_array_elements(coalesce(p_items, '[]')) LIMIT 4 LOOP
    CONTINUE WHEN coalesce(btrim(it->>'title'), '') = '' OR coalesce(it->>'id', '') = '';
    v_all := (it->>'due') ~ '^\d{4}-\d{2}-\d{2}$';
    BEGIN
      v_due := CASE WHEN v_all THEN ((it->>'due') || 'T00:00:00Z')::timestamptz ELSE (it->>'due')::timestamptz END;
    EXCEPTION WHEN OTHERS THEN v_due := NULL; END;
    v_input := jsonb_strip_nulls(jsonb_build_object('title', left(btrim(it->>'title'), 120),
      'notes', left('From your email: ' || coalesce(it->>'from', '') || ' — “' || coalesce(it->>'subject', '') || '”' ||
                    CASE WHEN it->>'thread' ~ '^[0-9a-f]+$' THEN E'\nhttps://mail.google.com/mail/#all/' || (it->>'thread') ELSE '' END, 600),
      'due_at', CASE WHEN v_due IS NULL THEN NULL WHEN v_all THEN to_char(v_due AT TIME ZONE 'UTC', 'YYYY-MM-DD') ELSE to_char(v_due, 'YYYY-MM-DD"T"HH24:MI:SSOF') END,
      'priority', CASE WHEN it->>'priority' IN ('low', 'medium', 'high') THEN it->>'priority' END,
      'remind_min', CASE WHEN v_due IS NOT NULL AND NOT v_all THEN '[60]'::jsonb END));
    v_text := E'📧 From your email\n• ' || left(btrim(it->>'title'), 120) ||
      CASE WHEN v_due IS NULL THEN ''
           WHEN v_all THEN ' · ' || to_char(v_due AT TIME ZONE 'UTC', 'Dy DD Mon')
           ELSE ' · ' || to_char(v_due AT TIME ZONE v_tz, 'Dy DD Mon HH24:MI') END ||
      E'\n• ' || left(coalesce(nullif(it->>'from', ''), 'someone'), 60) || ': ' || left(coalesce(it->>'subject', ''), 90) ||
      E'\n\nApprove adds it to your tasks.';
    IF familychat.jarvis_alert(p_user, 'mail', 'mail:' || (it->>'id'), v_text, 'create_task', v_input) THEN v_n := v_n + 1; END IF;
  END LOOP;
  RETURN v_n;
END $$;

-- the Edge Function logs each Google tool it ran (same audit trail as the database tools)
CREATE OR REPLACE FUNCTION public.google_log_tool(p_job bigint, p_tool text, p_input jsonb, p_output jsonb, p_ok boolean) RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
  INSERT INTO familychat."JarvisAction" ("userId", "conversationId", "jobId", tool, input, output, status)
  SELECT "userId", "conversationId", id, p_tool, coalesce(p_input, '{}'), p_output, CASE WHEN p_ok THEN 'done' ELSE 'failed' END
  FROM familychat."JarvisJob" WHERE id = p_job
$$;

-- an approved Google action finished in the Edge Function: post the result in the person's chat
CREATE OR REPLACE FUNCTION public.google_action_done(p_user text, p_conv text, p_text text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "GoogleAccount" WHERE "userId" = p_user) THEN RETURN; END IF;
  PERFORM familychat.jarvis_post(coalesce(p_conv, familychat.jarvis_dm(p_user)), left(p_text, 2000));
END $$;

-- every 15 minutes: wake the mail check only when someone is due (no call, no cost otherwise)
CREATE OR REPLACE FUNCTION familychat.google_scan_kick() RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "GoogleAccount" g CROSS JOIN LATERAL (SELECT (now() AT TIME ZONE familychat.task_tz(g."userId"))::time AS t) l
             WHERE g."gmailScan" AND g.status = 'ok' AND (g."lastScanAt" IS NULL OR g."lastScanAt" < now() - interval '2 hours')
               AND (l.t BETWEEN '08:00' AND '08:59' OR l.t BETWEEN '12:00' AND '12:59' OR l.t BETWEEN '17:00' AND '17:59')) THEN
    PERFORM familychat.google_call('/scan', '{}'::jsonb);
  END IF;
  DELETE FROM "GoogleOAuthState" WHERE "expiresAt" < now();
END $$;
SELECT cron.unschedule('jarvis-gmail') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'jarvis-gmail');
SELECT cron.schedule('jarvis-gmail', '*/15 * * * *', $$SELECT familychat.google_scan_kick();$$);

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['public.google_oauth_check(text)', 'public.google_oauth_save(text,text,text,text[])', 'public.google_account(text)',
    'public.google_mark_expired(text)', 'public.google_scan_due()', 'public.google_mail_unseen(text,text[])',
    'public.google_mail_suggest(text,text[],jsonb,text,int,int,bigint)', 'public.google_log_tool(bigint,text,jsonb,jsonb,boolean)',
    'public.google_action_done(text,text,text)', 'familychat.google_call(text,jsonb)', 'familychat.google_scan_kick()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.google_oauth_check(text)', 'public.google_oauth_save(text,text,text,text[])', 'public.google_account(text)',
    'public.google_mark_expired(text)', 'public.google_scan_due()', 'public.google_mail_unseen(text,text[])',
    'public.google_mail_suggest(text,text[],jsonb,text,int,int,bigint)', 'public.google_log_tool(bigint,text,jsonb,jsonb,boolean)',
    'public.google_action_done(text,text,text)'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.fc_google_status()', 'public.fc_google_connect_start()', 'public.fc_google_set_scan(boolean)', 'public.fc_google_disconnect()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $$;

-- ===== patched copies of existing Jarvis functions (generated from the live database) =====
-- mail suggestions have their own limit (4 per check), so they don't use up the 5 alerts a day
CREATE OR REPLACE FUNCTION familychat.jarvis_alert(p_user text, p_kind text, p_key text, p_text text, p_tool text DEFAULT NULL::text, p_input jsonb DEFAULT NULL::jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public'
AS $function$
DECLARE v_tz text := familychat.task_tz(p_user); v_today int; v_conv text; v_action text; v_text text := p_text;
BEGIN
  IF EXISTS (SELECT 1 FROM "JarvisAlertLog" WHERE "userId" = p_user AND key = p_key) THEN RETURN false; END IF;
  SELECT count(*) INTO v_today FROM "JarvisAlertLog"
   WHERE "userId" = p_user AND sent AND kind NOT IN ('evening', 'mail') AND ("createdAt" AT TIME ZONE v_tz)::date = (now() AT TIME ZONE v_tz)::date;
  IF p_kind NOT IN ('evening', 'mail') AND v_today >= 5 THEN
    INSERT INTO "JarvisAlertLog" ("userId", key, kind, sent) VALUES (p_user, p_key, p_kind, false);
    RETURN false;
  END IF;
  INSERT INTO "JarvisAlertLog" ("userId", key, kind, sent) VALUES (p_user, p_key, p_kind, true);
  v_conv := familychat.jarvis_dm(p_user);
  IF p_tool IS NOT NULL THEN
    INSERT INTO "JarvisAction" ("userId", "conversationId", tool, input, status, "expiresAt")
    VALUES (p_user, v_conv, p_tool, coalesce(p_input, '{}'), 'pending', now() + interval '12 hours') RETURNING id INTO v_action;
    v_text := v_text || ' [[jarvis-action:' || v_action || ']]';     -- the app turns this into the Approve button
  END IF;
  PERFORM familychat.jarvis_post(v_conv, v_text);
  RETURN true;
END $function$;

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
                          ELSE 'Done.' END;
  EXCEPTION WHEN OTHERS THEN
    UPDATE "JarvisAction" SET status = 'failed', output = jsonb_build_object('error', SQLERRM), "decidedAt" = now() WHERE id = a.id;
    v_text := 'That didn''t work: ' || SQLERRM;
  END;
  PERFORM set_config('request.jwt.claim.sub', v_me, true);
  PERFORM familychat.jarvis_post(a."conversationId", v_text);
  RETURN jsonb_build_object('status', (SELECT status FROM "JarvisAction" WHERE id = a.id), 'output', v_out);
END $function$;
