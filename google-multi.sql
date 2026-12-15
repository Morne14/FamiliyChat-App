-- Several Google/Gmail accounts per person (up to 4). Needs google.sql + google-mail2.sql. Safe to re-run.
--  * GoogleAccount is now one row per (person, email). The oldest connected account is the "main" one, so every older caller
--    that asks for "the" account keeps working.
--  * Only the person themself and Jarvis (in their own DM) ever see any of these accounts, same as before.

ALTER TABLE familychat."GoogleAccount" ADD COLUMN IF NOT EXISTS id bigint GENERATED ALWAYS AS IDENTITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'familychat' AND indexname = 'GoogleAccount_userId_email_key') THEN
    ALTER TABLE familychat."GoogleAccount" DROP CONSTRAINT IF EXISTS "GoogleAccount_pkey";
    ALTER TABLE familychat."GoogleAccount" ADD CONSTRAINT "GoogleAccount_pkey" PRIMARY KEY (id);
    CREATE UNIQUE INDEX "GoogleAccount_userId_email_key" ON familychat."GoogleAccount" ("userId", lower(email));
  END IF;
END $$;

-- one account (the one with that email, or the main one)
DROP FUNCTION IF EXISTS public.google_account(text);
CREATE OR REPLACE FUNCTION public.google_account(p_user text, p_email text DEFAULT NULL) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
  SELECT jsonb_build_object('email', email, 'tokenEnc', "tokenEnc", 'scopes', scopes, 'status', status, 'gmailScan', "gmailScan",
                            'timeZone', familychat.task_tz(p_user), 'level', familychat.jarvis_level(p_user),
                            'overBudget', (SELECT coalesce(sum("costMicros"), 0) / 1e6 FROM familychat."JarvisJob" WHERE "createdAt" >= date_trunc('month', now()))
                                          >= coalesce(familychat.jarvis_cfg('monthly_budget_usd')::numeric, 10))
  FROM familychat."GoogleAccount"
  WHERE "userId" = p_user AND familychat.jarvis_level(p_user) <> 'child' AND (p_email IS NULL OR lower(email) = lower(btrim(p_email)))
  ORDER BY "connectedAt", id LIMIT 1
$$;

-- all of a person's accounts, oldest first
CREATE OR REPLACE FUNCTION public.google_accounts(p_user text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('email', email, 'tokenEnc', "tokenEnc", 'scopes', scopes, 'status', status, 'gmailScan', "gmailScan",
                            'timeZone', familychat.task_tz(p_user), 'level', familychat.jarvis_level(p_user),
                            'overBudget', (SELECT coalesce(sum("costMicros"), 0) / 1e6 FROM familychat."JarvisJob" WHERE "createdAt" >= date_trunc('month', now()))
                                          >= coalesce(familychat.jarvis_cfg('monthly_budget_usd')::numeric, 10)) ORDER BY "connectedAt", id), '[]')
  FROM familychat."GoogleAccount" WHERE "userId" = p_user AND familychat.jarvis_level(p_user) <> 'child'
$$;

DROP FUNCTION IF EXISTS public.google_mark_expired(text);
CREATE OR REPLACE FUNCTION public.google_mark_expired(p_user text, p_email text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
DECLARE v_email text;
BEGIN
  UPDATE "GoogleAccount" SET status = 'expired', "updatedAt" = now()
   WHERE "userId" = p_user AND status = 'ok' AND (p_email IS NULL OR lower(email) = lower(p_email)) RETURNING email INTO v_email;
  IF FOUND THEN
    PERFORM familychat.jarvis_post(familychat.jarvis_dm(p_user),
      E'🔌 Google needs reconnecting\n• Google stopped letting me in to ' || coalesce(v_email, 'your account') ||
      E'\n\nSettings → Jarvis → Google → Reconnect, and I''m back on it.');
  END IF;
END $$;

-- app: status now lists every account (old single-account fields still describe the main one)
CREATE OR REPLACE FUNCTION public.fc_google_status() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; g "GoogleAccount"; v_accts jsonb;
BEGIN
  PERFORM familychat.fc_require_active();
  SELECT * INTO g FROM "GoogleAccount" WHERE "userId" = v_me ORDER BY "connectedAt", id LIMIT 1;
  SELECT coalesce(jsonb_agg(jsonb_build_object('email', a.email, 'gmailScan', a."gmailScan", 'needsReconnect', a.status = 'expired', 'lastScanAt', a."lastScanAt",
      'gmail', coalesce(a.scopes, '{}') && ARRAY['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.modify'],
      'canAct', 'https://www.googleapis.com/auth/gmail.modify' = ANY (coalesce(a.scopes, '{}')),
      'calendar', 'https://www.googleapis.com/auth/calendar.events' = ANY (coalesce(a.scopes, '{}'))) ORDER BY a."connectedAt", a.id), '[]')
    INTO v_accts FROM "GoogleAccount" a WHERE a."userId" = v_me;
  RETURN jsonb_build_object('allowed', familychat.jarvis_level(v_me) <> 'child',
    'connected', g."userId" IS NOT NULL, 'email', g.email, 'gmailScan', coalesce(g."gmailScan", false),
    'needsReconnect', g.status = 'expired', 'lastScanAt', g."lastScanAt",
    'gmail', coalesce(g.scopes, '{}') && ARRAY['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.modify'],
    'canAct', 'https://www.googleapis.com/auth/gmail.modify' = ANY (coalesce(g.scopes, '{}')),
    'calendar', 'https://www.googleapis.com/auth/calendar.events' = ANY (coalesce(g.scopes, '{}')),
    'accounts', v_accts, 'maxAccounts', 4);
END $$;

-- mail checks on/off: for one account (p_email) or all of them
DROP FUNCTION IF EXISTS public.fc_google_set_scan(boolean);
CREATE OR REPLACE FUNCTION public.fc_google_set_scan(p_on boolean, p_email text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth' AS $$
BEGIN
  PERFORM familychat.fc_require_active();
  UPDATE "GoogleAccount" SET "gmailScan" = coalesce(p_on, false), "updatedAt" = now()
   WHERE "userId" = auth.uid()::text AND (p_email IS NULL OR lower(email) = lower(btrim(p_email)));
  IF NOT FOUND THEN RAISE EXCEPTION 'Connect your Google account first'; END IF;
  RETURN public.fc_google_status();
END $$;

-- forget one account (p_email) or all of them here, and ask Google to cancel the access too
DROP FUNCTION IF EXISTS public.fc_google_disconnect();
CREATE OR REPLACE FUNCTION public.fc_google_disconnect(p_email text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth', 'extensions' AS $$
DECLARE v_me text := auth.uid()::text; g "GoogleAccount";
BEGIN
  PERFORM familychat.fc_require_active();
  FOR g IN DELETE FROM "GoogleAccount" WHERE "userId" = v_me AND (p_email IS NULL OR lower(email) = lower(btrim(p_email))) RETURNING * LOOP
    BEGIN PERFORM familychat.google_call('/revoke', jsonb_build_object('tokenEnc', g."tokenEnc"));
    EXCEPTION WHEN OTHERS THEN NULL; END;            -- removed here either way
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM "GoogleAccount" WHERE "userId" = v_me) THEN DELETE FROM "MailSeen" WHERE "userId" = v_me; END IF;
  RETURN public.fc_google_status();
END $$;

-- save from the Google callback: a second account is added, the same account again is refreshed; at most 4 per person
DO $do$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef('public.google_oauth_save(text,text,text,text[])'::regprocedure) INTO d;
  IF position('lower(email)' IN d) = 0 THEN
    d := replace(d, $a$ON CONFLICT ("userId") DO UPDATE$a$, $b$ON CONFLICT ("userId", lower(email)) DO UPDATE$b$);
    d := replace(d, $a$  INSERT INTO "GoogleAccount" ("userId", email, "tokenEnc", scopes, "gmailScan", "lastScanAt")$a$,
$b$  IF (SELECT count(*) FROM "GoogleAccount" WHERE "userId" = v_user AND lower(email) <> lower(left(p_email, 200))) >= 4 THEN
    RAISE EXCEPTION 'You can connect up to 4 Google accounts. Disconnect one first.';
  END IF;
  INSERT INTO "GoogleAccount" ("userId", email, "tokenEnc", scopes, "gmailScan", "lastScanAt")$b$);
    IF position('lower(email)' IN d) = 0 OR position('up to 4' IN d) = 0 THEN RAISE EXCEPTION 'google_oauth_save patch did not apply'; END IF;
    EXECUTE d;
  END IF;
END $do$;

-- the mail check is per person: a person with two accounts is listed once
DO $do$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef('public.google_scan_due()'::regprocedure) INTO d;
  IF position('array_agg(DISTINCT' IN d) = 0 THEN
    d := replace(d, $a$array_agg("userId")$a$, $b$array_agg(DISTINCT "userId")$b$);
    IF position('array_agg(DISTINCT' IN d) = 0 THEN RAISE EXCEPTION 'google_scan_due patch did not apply'; END IF;
    EXECUTE d;
  END IF;
END $do$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['public.google_account(text,text)', 'public.google_accounts(text)', 'public.google_mark_expired(text,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.fc_google_status()', 'public.fc_google_set_scan(boolean,text)', 'public.fc_google_disconnect(text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $$;
