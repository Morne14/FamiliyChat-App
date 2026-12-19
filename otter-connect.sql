-- Jarvis <-> Otter (the Otter MCP server, read-only). One connection per grown-up; the token is stored encrypted and only the
-- edge functions (service role) can read it. Nothing here lets the app read a token.
CREATE TABLE IF NOT EXISTS familychat."OtterConnection" (
  "userId" text PRIMARY KEY REFERENCES familychat."User"(id) ON DELETE CASCADE,
  "tokenEnc" text NOT NULL,
  status text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'expired')),
  "connectedAt" timestamptz NOT NULL DEFAULT now(),
  "checkedAt" timestamptz,
  "sinceAt" timestamptz NOT NULL DEFAULT now() - interval '1 day'   -- only meetings after this are turned into recaps (no flood of old ones)
);
CREATE TABLE IF NOT EXISTS familychat."OtterOAuthState" (
  state text PRIMARY KEY,
  "userId" text NOT NULL REFERENCES familychat."User"(id) ON DELETE CASCADE,
  verifier text,
  "expiresAt" timestamptz NOT NULL
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['OtterConnection', 'OtterOAuthState'] LOOP
    EXECUTE format('ALTER TABLE familychat.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON familychat.%I FROM anon, authenticated', t);
  END LOOP;
END $$;

-- ---------- the app ----------
CREATE OR REPLACE FUNCTION public.fc_otter_status() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE c "OtterConnection";
BEGIN
  PERFORM familychat.fc_require_active();
  SELECT * INTO c FROM "OtterConnection" WHERE "userId" = auth.uid()::text;
  RETURN jsonb_build_object('connected', FOUND, 'status', c.status, 'connectedAt', c."connectedAt");
END $$;

CREATE OR REPLACE FUNCTION public.fc_otter_connect_start() RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth', 'extensions' AS $$
DECLARE v_me text := auth.uid()::text; v_state text := encode(gen_random_bytes(24), 'hex'); v_url text := familychat.jarvis_cfg('google_function_url');
BEGIN
  PERFORM familychat.fc_require_active();
  IF familychat.jarvis_level(v_me) = 'child' THEN RAISE EXCEPTION 'Ask a parent: Otter is for grown-ups for now'; END IF;
  IF v_url IS NULL THEN RAISE EXCEPTION 'Otter is not set up yet'; END IF;
  DELETE FROM "OtterOAuthState" WHERE "expiresAt" < now() OR "userId" = v_me;
  INSERT INTO "OtterOAuthState" (state, "userId", "expiresAt") VALUES (v_state, v_me, now() + interval '15 minutes');
  RETURN v_url || '/otter-start?state=' || v_state;
END $$;

CREATE OR REPLACE FUNCTION public.fc_otter_disconnect() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth' AS $$
BEGIN
  PERFORM familychat.fc_require_active();
  DELETE FROM "OtterConnection" WHERE "userId" = auth.uid()::text;
  RETURN public.fc_otter_status();
END $$;

-- ---------- the edge functions (service role only) ----------
CREATE OR REPLACE FUNCTION public.otter_oauth_begin(p_state text, p_verifier text) RETURNS boolean LANGUAGE sql SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
  WITH u AS (UPDATE "OtterOAuthState" SET verifier = p_verifier WHERE state = p_state AND "expiresAt" > now() RETURNING 1) SELECT EXISTS (SELECT 1 FROM u)
$$;
CREATE OR REPLACE FUNCTION public.otter_oauth_check(p_state text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
  SELECT jsonb_build_object('userId', "userId", 'verifier', verifier) FROM "OtterOAuthState" WHERE state = p_state AND "expiresAt" > now()
$$;
CREATE OR REPLACE FUNCTION public.otter_oauth_save(p_state text, p_token_enc text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
DECLARE v_user text;
BEGIN
  SELECT "userId" INTO v_user FROM "OtterOAuthState" WHERE state = p_state AND "expiresAt" > now();
  IF v_user IS NULL THEN RAISE EXCEPTION 'This link has expired'; END IF;
  INSERT INTO "OtterConnection" ("userId", "tokenEnc") VALUES (v_user, p_token_enc)
  ON CONFLICT ("userId") DO UPDATE SET "tokenEnc" = EXCLUDED."tokenEnc", status = 'ok', "connectedAt" = now(), "checkedAt" = NULL, "sinceAt" = now() - interval '1 day';
  DELETE FROM "OtterOAuthState" WHERE state = p_state;
  RETURN jsonb_build_object('ok', true);
END $$;
CREATE OR REPLACE FUNCTION public.otter_account(p_user text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
  SELECT jsonb_build_object('tokenEnc', "tokenEnc", 'status', status, 'sinceAt', "sinceAt") FROM "OtterConnection" WHERE "userId" = p_user
$$;
CREATE OR REPLACE FUNCTION public.otter_rotate(p_user text, p_token_enc text) RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$ UPDATE "OtterConnection" SET "tokenEnc" = p_token_enc WHERE "userId" = p_user $$;
CREATE OR REPLACE FUNCTION public.otter_mark_expired(p_user text) RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$ UPDATE "OtterConnection" SET status = 'expired' WHERE "userId" = p_user $$;
CREATE OR REPLACE FUNCTION public.otter_due_users() RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
  SELECT coalesce(array_agg("userId"), '{}') FROM "OtterConnection" WHERE status = 'ok' AND ("checkedAt" IS NULL OR "checkedAt" < now() - interval '14 minutes')
$$;
CREATE OR REPLACE FUNCTION public.otter_checked(p_user text, p_since timestamptz) RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$ UPDATE "OtterConnection" SET "checkedAt" = now(), "sinceAt" = greatest("sinceAt", p_since) WHERE "userId" = p_user $$;


-- the app-wide client Otter registered for FamilyChat (public client: no secret). Read it, or save it the first time.
CREATE OR REPLACE FUNCTION public.otter_client_id(p_set text DEFAULT NULL) RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
BEGIN
  IF p_set IS NOT NULL THEN
    INSERT INTO "JarvisConfig" (key, value) VALUES ('otter_client_id', p_set) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
    RETURN p_set;
  END IF;
  RETURN familychat.jarvis_cfg('otter_client_id');
END $$;

-- has this meeting already been turned into a recap (or tried)?
CREATE OR REPLACE FUNCTION public.otter_is_new(p_user text, p_id text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$ SELECT NOT EXISTS (SELECT 1 FROM "JarvisAlertLog" WHERE "userId" = p_user AND key = 'otter:' || p_id) $$;

-- every 15 minutes: look for new meetings (the function itself does nothing when nobody is connected)
CREATE OR REPLACE FUNCTION familychat.otter_kick() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "OtterConnection" WHERE status = 'ok' AND ("checkedAt" IS NULL OR "checkedAt" < now() - interval '14 minutes')) THEN
    PERFORM familychat.google_call('/otter-poll', '{}'::jsonb);
  END IF;
  DELETE FROM "OtterOAuthState" WHERE "expiresAt" < now();
END $$;
SELECT cron.unschedule('jarvis-otter') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'jarvis-otter');
SELECT cron.schedule('jarvis-otter', '*/15 * * * *', $$SELECT familychat.otter_kick();$$);

-- Jarvis tools: read-only, grown-ups only
INSERT INTO familychat."JarvisPermission" (tool, "minLevel", "requiresConfirm") VALUES ('otter_search', 'adult', false), ('otter_get', 'adult', false)
ON CONFLICT (tool) DO NOTHING;

DO $g$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['public.otter_oauth_begin(text,text)', 'public.otter_oauth_check(text)', 'public.otter_oauth_save(text,text)', 'public.otter_account(text)',
    'public.otter_rotate(text,text)', 'public.otter_mark_expired(text)', 'public.otter_due_users()', 'public.otter_checked(text,timestamptz)', 'public.otter_client_id(text)', 'public.otter_is_new(text,text)', 'familychat.otter_kick()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.otter_oauth_begin(text,text)', 'public.otter_oauth_check(text)', 'public.otter_oauth_save(text,text)', 'public.otter_account(text)',
    'public.otter_rotate(text,text)', 'public.otter_mark_expired(text)', 'public.otter_due_users()', 'public.otter_checked(text,timestamptz)', 'public.otter_client_id(text)', 'public.otter_is_new(text,text)'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.fc_otter_status()', 'public.fc_otter_connect_start()', 'public.fc_otter_disconnect()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $g$;
