-- ============================================================================================================
-- Home: alarm, cameras and smart devices.
--
--   app ──RPC──► these functions ◄── home-bridge (at home, next to Home Assistant; outbound calls only)
--
-- * The bridge signs in with a hub token "<hubId>.<secret>" (only a hash is stored), pushes device states every
--   couple of seconds and collects queued commands. No ports are opened at home.
-- * Adults (owner/adult in jarvis_level) see and control the house. Children get nothing.
-- * Disarm and unlock need the person's own security PIN (bcrypt). 5 wrong tries → 15-minute lock + alert.
-- * Alerts (alarm going off, PIN lockout, hub offline) are posted by Jarvis to each adult's Jarvis chat, so the
--   existing push trigger notifies phones. No new push code.
-- Needs jarvis.sql (jarvis_level, jarvis_dm, jarvis_post).
-- ============================================================================================================

CREATE TABLE IF NOT EXISTS familychat."HomeHub" (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  "tokenHash" text NOT NULL,
  "lastSeenAt" timestamptz,
  online boolean NOT NULL DEFAULT false,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS familychat."HomeDevice" (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "hubId" text NOT NULL REFERENCES familychat."HomeHub"(id) ON DELETE CASCADE,
  "entityId" text NOT NULL CHECK (length("entityId") <= 200),
  kind text NOT NULL CHECK (kind IN ('alarm', 'zone', 'camera', 'climate', 'light', 'switch', 'lock', 'sensor')),
  name text NOT NULL CHECK (length(name) <= 80),
  room text CHECK (length(room) <= 60),
  state jsonb NOT NULL DEFAULT '{}',
  attrs jsonb NOT NULL DEFAULT '{}',
  hidden boolean NOT NULL DEFAULT false,
  "sortOrder" int NOT NULL DEFAULT 0,
  "nameLocked" boolean NOT NULL DEFAULT false,     -- renamed in the app: the bridge won't overwrite it
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("hubId", "entityId")
);
CREATE TABLE IF NOT EXISTS familychat."HomeCommand" (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "deviceId" text NOT NULL REFERENCES familychat."HomeDevice"(id) ON DELETE CASCADE,
  "userId" text,
  action text NOT NULL,
  params jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'done', 'failed', 'expired')),
  result jsonb,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "finishedAt" timestamptz
);
CREATE INDEX IF NOT EXISTS home_command_open ON familychat."HomeCommand" (status, "createdAt") WHERE status IN ('queued', 'sent');
CREATE TABLE IF NOT EXISTS familychat."HomeEvent" (
  id bigserial PRIMARY KEY,
  "hubId" text REFERENCES familychat."HomeHub"(id) ON DELETE CASCADE,
  "deviceId" text REFERENCES familychat."HomeDevice"(id) ON DELETE SET NULL,
  "userId" text,
  kind text NOT NULL,
  message text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS home_event_time ON familychat."HomeEvent" ("createdAt" DESC);
CREATE TABLE IF NOT EXISTS familychat."HomeSnapshot" (
  "deviceId" text PRIMARY KEY REFERENCES familychat."HomeDevice"(id) ON DELETE CASCADE,
  jpeg bytea NOT NULL CHECK (octet_length(jpeg) <= 600000),
  "takenAt" timestamptz NOT NULL DEFAULT now()
);
-- pictures taken because of an alert (kept 30 days, shown inside the alert message)
CREATE TABLE IF NOT EXISTS familychat."HomeAlertPhoto" (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "deviceId" text NOT NULL REFERENCES familychat."HomeDevice"(id) ON DELETE CASCADE,
  jpeg bytea NOT NULL CHECK (octet_length(jpeg) <= 600000),
  reason text,
  "takenAt" timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE familychat."HomeAlertPhoto" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON familychat."HomeAlertPhoto" FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS familychat."HomePin" (
  "userId" text PRIMARY KEY REFERENCES familychat."User"(id) ON DELETE CASCADE,
  "pinHash" text NOT NULL,
  "failedCount" int NOT NULL DEFAULT 0,
  "lockedUntil" timestamptz,
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['HomeHub','HomeDevice','HomeCommand','HomeEvent','HomeSnapshot','HomePin'] LOOP
    EXECUTE format('ALTER TABLE familychat.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON familychat.%I FROM anon, authenticated', t);
  END LOOP;
END $$;
REVOKE ALL ON SEQUENCE familychat."HomeEvent_id_seq" FROM anon, authenticated;

-- ---------- helpers ----------
CREATE OR REPLACE FUNCTION familychat.home_require_adult() RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text;
BEGIN
  PERFORM familychat.fc_require_active();
  IF coalesce(familychat.jarvis_level(v_me), 'child') NOT IN ('adult', 'owner') THEN RAISE EXCEPTION 'Home controls are for adults'; END IF;
  RETURN v_me;
END $$;

-- ---------- alerts: per-person choices and quiet hours ----------
-- kinds: alarm, intrusion (opened while armed), security (PIN lock): ALWAYS delivered, even in quiet hours.
--        photo, hub (offline / back online), reminder, other: each person can switch off; held during quiet hours
--        and delivered as one summary when quiet hours end.
CREATE TABLE IF NOT EXISTS familychat."HomeAlertPrefs" (
  "userId" text PRIMARY KEY REFERENCES familychat."User"(id) ON DELETE CASCADE,
  photo boolean NOT NULL DEFAULT true,
  hub boolean NOT NULL DEFAULT true,
  reminder boolean NOT NULL DEFAULT true,
  "quietStart" time,                 -- both NULL = no quiet hours
  "quietEnd" time,
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS familychat."HomeAlertHeld" (
  id bigserial PRIMARY KEY,
  "userId" text NOT NULL REFERENCES familychat."User"(id) ON DELETE CASCADE,
  text text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE familychat."HomeAlertPrefs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE familychat."HomeAlertHeld" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON familychat."HomeAlertPrefs", familychat."HomeAlertHeld" FROM PUBLIC, anon, authenticated;

-- is it quiet hours for this person right now (their own time zone)?
CREATE OR REPLACE FUNCTION familychat.home_is_quiet(p_user text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
  SELECT coalesce((SELECT CASE WHEN p."quietStart" IS NULL OR p."quietEnd" IS NULL OR p."quietStart" = p."quietEnd" THEN false
                               WHEN p."quietStart" < p."quietEnd" THEN t >= p."quietStart" AND t < p."quietEnd"
                               ELSE t >= p."quietStart" OR t < p."quietEnd" END
                   FROM "HomeAlertPrefs" p,
                        LATERAL (SELECT (now() AT TIME ZONE coalesce((SELECT "timeZone" FROM "User" WHERE id = p_user), 'America/Toronto'))::time AS t) x
                   WHERE p."userId" = p_user), false)
$$;

-- message every adult in their Jarvis chat (→ push), respecting each person's choices
CREATE OR REPLACE FUNCTION familychat.home_alert(p_text text, p_kind text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
DECLARE u record; p "HomeAlertPrefs";
BEGIN
  FOR u IN SELECT id FROM "User" WHERE "isActive" AND NOT "isBot" AND familychat.jarvis_level(id) IN ('adult', 'owner') LOOP
    IF p_kind IN ('alarm', 'intrusion', 'security') THEN
      PERFORM familychat.jarvis_post(familychat.jarvis_dm(u.id), p_text);
      CONTINUE;
    END IF;
    SELECT * INTO p FROM "HomeAlertPrefs" WHERE "userId" = u.id;
    CONTINUE WHEN FOUND AND ((p_kind = 'photo' AND NOT p.photo) OR (p_kind = 'hub' AND NOT p.hub) OR (p_kind = 'reminder' AND NOT p.reminder));
    IF familychat.home_is_quiet(u.id) THEN
      INSERT INTO "HomeAlertHeld" ("userId", text) VALUES (u.id, p_text);
    ELSE
      PERFORM familychat.jarvis_post(familychat.jarvis_dm(u.id), p_text);
    END IF;
  END LOOP;
END $$;
-- old one-argument form (anything not tagged counts as optional)
CREATE OR REPLACE FUNCTION familychat.home_alert(p_text text) RETURNS void LANGUAGE sql SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$ SELECT familychat.home_alert(p_text, 'other') $$;

-- when quiet hours end: one summary of what was held (called every minute by the watchdog)
CREATE OR REPLACE FUNCTION familychat.home_deliver_held() RETURNS int LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
DECLARE u record; v_text text; v_n int := 0; v_count int;
BEGIN
  FOR u IN SELECT DISTINCT "userId" AS id FROM "HomeAlertHeld" LOOP
    CONTINUE WHEN familychat.home_is_quiet(u.id);
    SELECT count(*) INTO v_count FROM "HomeAlertHeld" WHERE "userId" = u.id;
    -- photo markers stay, so the pictures still show; times are the person's own
    SELECT string_agg('• ' || to_char("createdAt" AT TIME ZONE coalesce((SELECT "timeZone" FROM "User" WHERE id = u.id), 'America/Toronto'), 'HH24:MI') || '  ' || text, E'\n' ORDER BY id)
      INTO v_text FROM (SELECT * FROM "HomeAlertHeld" WHERE "userId" = u.id ORDER BY id DESC LIMIT 20) x;
    PERFORM familychat.jarvis_post(familychat.jarvis_dm(u.id), '🌙 While your quiet hours were on (' || v_count || '):' || E'\n' || v_text ||
      CASE WHEN v_count > 20 THEN E'\n…and ' || (v_count - 20) || ' older ones in the Home tab activity.' ELSE '' END);
    DELETE FROM "HomeAlertHeld" WHERE "userId" = u.id;
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END $$;

-- app: my alert choices
CREATE OR REPLACE FUNCTION public.fc_home_alert_prefs() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := familychat.home_require_adult(); p "HomeAlertPrefs";
BEGIN
  SELECT * INTO p FROM "HomeAlertPrefs" WHERE "userId" = v_me;
  RETURN jsonb_build_object('photo', coalesce(p.photo, true), 'hub', coalesce(p.hub, true), 'reminder', coalesce(p.reminder, true),
    'quietStart', to_char(p."quietStart", 'HH24:MI'), 'quietEnd', to_char(p."quietEnd", 'HH24:MI'),
    'held', (SELECT count(*) FROM "HomeAlertHeld" WHERE "userId" = v_me));
END $$;

CREATE OR REPLACE FUNCTION public.fc_home_set_alert_prefs(p_photo boolean, p_hub boolean, p_reminder boolean, p_quiet_start text, p_quiet_end text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := familychat.home_require_adult(); v_re text := '^([01]?[0-9]|2[0-3]):[0-5][0-9]$';
BEGIN
  IF (nullif(p_quiet_start, '') IS NULL) <> (nullif(p_quiet_end, '') IS NULL) THEN RAISE EXCEPTION 'Give both a start and an end for quiet hours, or neither'; END IF;
  IF nullif(p_quiet_start, '') IS NOT NULL AND (p_quiet_start !~ v_re OR p_quiet_end !~ v_re) THEN RAISE EXCEPTION 'Times must look like 22:30'; END IF;
  IF nullif(p_quiet_start, '') IS NOT NULL AND p_quiet_start::time = p_quiet_end::time THEN RAISE EXCEPTION 'Quiet hours can''t start and end at the same time'; END IF;
  INSERT INTO "HomeAlertPrefs" ("userId", photo, hub, reminder, "quietStart", "quietEnd", "updatedAt")
  VALUES (v_me, coalesce(p_photo, true), coalesce(p_hub, true), coalesce(p_reminder, true), nullif(p_quiet_start, '')::time, nullif(p_quiet_end, '')::time, now())
  ON CONFLICT ("userId") DO UPDATE SET photo = EXCLUDED.photo, hub = EXCLUDED.hub, reminder = EXCLUDED.reminder,
    "quietStart" = EXCLUDED."quietStart", "quietEnd" = EXCLUDED."quietEnd", "updatedAt" = now();
END $$;
REVOKE ALL ON FUNCTION familychat.home_alert(text, text), familychat.home_alert(text), familychat.home_deliver_held(), familychat.home_is_quiet(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fc_home_alert_prefs(), public.fc_home_set_alert_prefs(boolean, boolean, boolean, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fc_home_alert_prefs(), public.fc_home_set_alert_prefs(boolean, boolean, boolean, text, text) TO authenticated;

-- ask every camera on the hub for a picture to go with an alert (at most one per camera per 30 s)
CREATE OR REPLACE FUNCTION familychat.home_alert_cameras(p_hub text, p_reason text) RETURNS void LANGUAGE sql SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
  INSERT INTO "HomeCommand" ("deviceId", action, params)
  SELECT d.id, 'snapshot', jsonb_build_object('alert', p_reason) FROM "HomeDevice" d
   WHERE d."hubId" = p_hub AND d.kind = 'camera' AND NOT d.hidden AND NOT coalesce((d.state->>'unavailable')::boolean, false)
     AND NOT EXISTS (SELECT 1 FROM "HomeCommand" c WHERE c."deviceId" = d.id AND c.action = 'snapshot' AND (c.params ? 'alert' OR c.params ? 'alertSent') AND c."createdAt" > now() - interval '30 seconds');
$$;

CREATE OR REPLACE FUNCTION familychat.home_hub_auth(p_token text) RETURNS familychat."HomeHub" LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'extensions' AS $$
DECLARE h "HomeHub"; v_id text := split_part(coalesce(p_token, ''), '.', 1); v_secret text := split_part(coalesce(p_token, ''), '.', 2);
BEGIN
  SELECT * INTO h FROM "HomeHub" WHERE id = v_id;
  IF NOT FOUND OR v_secret = '' OR h."tokenHash" <> encode(digest(v_secret, 'sha256'), 'hex') THEN RAISE EXCEPTION 'Invalid hub token'; END IF;
  RETURN h;
END $$;

CREATE OR REPLACE FUNCTION familychat.home_alarm_label(p_state text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_state WHEN 'disarmed' THEN 'Disarmed' WHEN 'armed_home' THEN 'Armed (stay)' WHEN 'armed_away' THEN 'Armed (away)'
    WHEN 'arming' THEN 'Arming' WHEN 'pending' THEN 'Entry delay' WHEN 'triggered' THEN 'ALARM' ELSE coalesce(p_state, 'Unknown') END $$;

-- ---------- owner: pair a hub ----------
CREATE OR REPLACE FUNCTION public.fc_home_create_hub(p_name text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth', 'extensions' AS $$
DECLARE v_me text := familychat.home_require_adult(); v_id text := gen_random_uuid()::text; v_secret text := encode(gen_random_bytes(24), 'hex');
BEGIN
  IF familychat.jarvis_level(v_me) <> 'owner' THEN RAISE EXCEPTION 'Only the family owner can add a hub'; END IF;
  INSERT INTO "HomeHub" (id, name, "tokenHash") VALUES (v_id, btrim(p_name), encode(digest(v_secret, 'sha256'), 'hex'));
  INSERT INTO "HomeEvent" ("hubId", "userId", kind, message) VALUES (v_id, v_me, 'hub', 'Hub "' || btrim(p_name) || '" added');
  RETURN jsonb_build_object('id', v_id, 'token', v_id || '.' || v_secret);   -- shown once
END $$;

CREATE OR REPLACE FUNCTION public.fc_home_delete_hub(p_hub text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := familychat.home_require_adult();
BEGIN
  IF familychat.jarvis_level(v_me) <> 'owner' THEN RAISE EXCEPTION 'Only the family owner can remove a hub'; END IF;
  DELETE FROM "HomeHub" WHERE id = p_hub;
END $$;

-- ---------- app ----------
CREATE OR REPLACE FUNCTION public.fc_home_overview() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := familychat.home_require_adult(); p "HomePin";
BEGIN
  SELECT * INTO p FROM "HomePin" WHERE "userId" = v_me;
  RETURN jsonb_build_object(
    'isOwner', familychat.jarvis_level(v_me) = 'owner',
    'hasPin', p."userId" IS NOT NULL,
    'pinLockedUntil', CASE WHEN p."lockedUntil" > now() THEN p."lockedUntil" END,
    'hubs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name, 'online', h.online, 'lastSeenAt', h."lastSeenAt") ORDER BY h."createdAt"), '[]') FROM "HomeHub" h),
    'devices', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'hubId', d."hubId", 'kind', d.kind, 'name', d.name, 'room', d.room,
                  'state', d.state, 'attrs', d.attrs, 'updatedAt', d."updatedAt",
                  'snapshotAt', (SELECT "takenAt" FROM "HomeSnapshot" s WHERE s."deviceId" = d.id),
                  'pending', (SELECT action FROM "HomeCommand" c WHERE c."deviceId" = d.id AND c.status IN ('queued', 'sent') AND c.action <> 'snapshot' ORDER BY c."createdAt" DESC LIMIT 1))
                  ORDER BY d."sortOrder", d.kind, d.name), '[]')
                FROM "HomeDevice" d WHERE NOT d.hidden),
    'events', (SELECT coalesce(jsonb_agg(x ORDER BY (x->>'id')::bigint DESC), '[]') FROM (
                SELECT jsonb_build_object('id', e.id, 'kind', e.kind, 'message', e.message, 'at', e."createdAt", 'by', u.name) x
                FROM "HomeEvent" e LEFT JOIN "User" u ON u.id = e."userId" ORDER BY e.id DESC LIMIT 30) t));
END $$;

CREATE OR REPLACE FUNCTION public.fc_home_set_pin(p_old text, p_new text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth', 'extensions' AS $$
DECLARE v_me text := familychat.home_require_adult(); p "HomePin";
BEGIN
  IF p_new !~ '^[0-9]{6}$' THEN RAISE EXCEPTION 'PIN must be 6 digits'; END IF;
  IF p_new ~ '^(\d)\1{5}$' OR p_new IN ('123456', '654321', '012345') THEN RAISE EXCEPTION 'That PIN is too easy to guess'; END IF;
  SELECT * INTO p FROM "HomePin" WHERE "userId" = v_me FOR UPDATE;
  IF FOUND THEN
    IF p."lockedUntil" > now() THEN RAISE EXCEPTION 'PIN is locked. Try again after %', to_char(p."lockedUntil" AT TIME ZONE 'America/Toronto', 'HH24:MI'); END IF;
    IF p_old IS NULL OR crypt(p_old, p."pinHash") <> p."pinHash" THEN
      UPDATE "HomePin" SET "failedCount" = "failedCount" + 1 WHERE "userId" = v_me;
      RAISE EXCEPTION 'Current PIN is wrong';
    END IF;
  END IF;
  INSERT INTO "HomePin" ("userId", "pinHash") VALUES (v_me, crypt(p_new, gen_salt('bf', 8)))
  ON CONFLICT ("userId") DO UPDATE SET "pinHash" = EXCLUDED."pinHash", "failedCount" = 0, "lockedUntil" = NULL, "updatedAt" = now();
END $$;

-- check a PIN; counts failures. Returns normally or raises. Commits the failure count even when the caller fails,
-- because the caller catches the error (see fc_home_command).
CREATE OR REPLACE FUNCTION familychat.home_check_pin(p_user text, p_pin text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'extensions' AS $$
DECLARE p "HomePin";
BEGIN
  SELECT * INTO p FROM "HomePin" WHERE "userId" = p_user FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;                                    -- no PIN set
  IF p."lockedUntil" > now() THEN RETURN false; END IF;
  IF p_pin IS NOT NULL AND crypt(p_pin, p."pinHash") = p."pinHash" THEN
    UPDATE "HomePin" SET "failedCount" = 0 WHERE "userId" = p_user;
    RETURN true;
  END IF;
  UPDATE "HomePin" SET "failedCount" = "failedCount" + 1,
         "lockedUntil" = CASE WHEN "failedCount" + 1 >= 5 THEN now() + interval '15 minutes' END
   WHERE "userId" = p_user RETURNING * INTO p;
  IF p."lockedUntil" IS NOT NULL THEN
    PERFORM familychat.home_alert('🔐 Security PIN locked for 15 minutes after 5 wrong tries (' || (SELECT name FROM "User" WHERE id = p_user) || ').', 'security');
    INSERT INTO "HomeEvent" ("userId", kind, message) VALUES (p_user, 'security', 'PIN locked after 5 wrong tries');
  END IF;
  RETURN false;
END $$;

-- queue a command. Returns {id, status} or {error}. Wrong PIN returns an error object instead of raising, so the
-- failed-attempt count is kept.
CREATE OR REPLACE FUNCTION public.fc_home_command(p_device text, p_action text, p_params jsonb DEFAULT '{}', p_pin text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth', 'extensions' AS $$
DECLARE v_me text := familychat.home_require_adult(); d "HomeDevice"; h "HomeHub"; v_ok boolean; v_id text; v_params jsonb := coalesce(p_params, '{}');
  v_allowed text[]; v_t numeric; v_bypass jsonb := '[]'; v_bypass_names text;
BEGIN
  SELECT * INTO d FROM "HomeDevice" WHERE id = p_device AND NOT hidden;
  IF NOT FOUND THEN RAISE EXCEPTION 'Device not found'; END IF;
  SELECT * INTO h FROM "HomeHub" WHERE id = d."hubId";
  v_allowed := CASE d.kind
    WHEN 'alarm' THEN ARRAY['arm_home', 'arm_away', 'disarm']
    WHEN 'light' THEN ARRAY['turn_on', 'turn_off']
    WHEN 'switch' THEN ARRAY['turn_on', 'turn_off']
    WHEN 'lock' THEN ARRAY['lock', 'unlock']
    WHEN 'climate' THEN ARRAY['set_temperature', 'set_mode']
    ELSE ARRAY[]::text[] END;
  IF NOT p_action = ANY (v_allowed) THEN RAISE EXCEPTION '% can''t do %', d.name, p_action; END IF;
  IF p_action = 'set_temperature' THEN
    v_t := (v_params->>'target')::numeric;
    IF v_t IS NULL OR v_t < 10 OR v_t > 30 THEN RAISE EXCEPTION 'Temperature must be between 10 and 30 °C'; END IF;
    v_params := jsonb_build_object('target', round(v_t * 2) / 2);
  ELSIF p_action = 'set_mode' THEN
    IF NOT (v_params->>'mode') = ANY (ARRAY['heat', 'cool', 'auto', 'off']) THEN RAISE EXCEPTION 'Mode must be heat, cool, auto or off'; END IF;
    v_params := jsonb_build_object('mode', v_params->>'mode');
  ELSIF p_action IN ('arm_home', 'arm_away') AND jsonb_typeof(v_params->'bypass') = 'array' AND jsonb_array_length(v_params->'bypass') > 0 THEN
    -- bypass = zone device ids of THIS house; the hub gets the panel's zone numbers. Cleared by the panel on the next disarm.
    IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_params->'bypass') b(id)
               WHERE NOT EXISTS (SELECT 1 FROM "HomeDevice" z WHERE z.id = b.id AND z."hubId" = d."hubId" AND z.kind = 'zone' AND (z.attrs->>'zone') IS NOT NULL)) THEN
      RAISE EXCEPTION 'You can only bypass this house''s doors, windows and motion sensors';
    END IF;
    SELECT jsonb_agg(DISTINCT (z.attrs->>'zone')::int), string_agg(DISTINCT z.name, ', ') INTO v_bypass, v_bypass_names
      FROM "HomeDevice" z WHERE z.id IN (SELECT jsonb_array_elements_text(v_params->'bypass'));
    v_params := jsonb_build_object('bypass', v_bypass, 'bypassNames', v_bypass_names);
  ELSIF p_action = 'turn_on' AND v_params ? 'brightness' THEN
    v_params := jsonb_build_object('brightness', greatest(1, least(100, (v_params->>'brightness')::int)));
  ELSE
    v_params := '{}';
  END IF;
  IF p_action IN ('disarm', 'unlock') THEN
    v_ok := familychat.home_check_pin(v_me, p_pin);
    IF v_ok IS NULL THEN RETURN jsonb_build_object('error', 'Set your security PIN first'); END IF;
    IF NOT v_ok THEN
      RETURN jsonb_build_object('error', CASE WHEN (SELECT "lockedUntil" FROM "HomePin" WHERE "userId" = v_me) > now()
                                              THEN 'PIN locked for 15 minutes' ELSE 'Wrong PIN' END);
    END IF;
  END IF;
  IF NOT h.online THEN RETURN jsonb_build_object('error', 'The home hub is offline'); END IF;
  -- one open command per device: a newer one replaces the older
  UPDATE "HomeCommand" SET status = 'expired', "finishedAt" = now() WHERE "deviceId" = d.id AND status = 'queued' AND action <> 'snapshot';
  INSERT INTO "HomeCommand" ("deviceId", "userId", action, params) VALUES (d.id, v_me, p_action, v_params) RETURNING id INTO v_id;
  INSERT INTO "HomeEvent" ("hubId", "deviceId", "userId", kind, message)
  VALUES (d."hubId", d.id, v_me, 'command', d.name || ': ' || replace(p_action, '_', ' ') ||
          CASE WHEN p_action = 'set_temperature' THEN ' ' || (v_params->>'target') || '°' WHEN p_action = 'set_mode' THEN ' ' || (v_params->>'mode')
               WHEN v_bypass_names IS NOT NULL THEN ' (bypassing ' || v_bypass_names || ')' ELSE '' END);
  RETURN jsonb_build_object('id', v_id, 'status', 'queued');
END $$;

CREATE OR REPLACE FUNCTION public.fc_home_request_snapshot(p_camera text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := familychat.home_require_adult(); d "HomeDevice";
BEGIN
  SELECT * INTO d FROM "HomeDevice" WHERE id = p_camera AND kind = 'camera' AND NOT hidden;
  IF NOT FOUND THEN RAISE EXCEPTION 'Camera not found'; END IF;
  IF NOT EXISTS (SELECT 1 FROM "HomeCommand" WHERE "deviceId" = d.id AND action = 'snapshot' AND status IN ('queued', 'sent') AND "createdAt" > now() - interval '5 seconds') THEN
    INSERT INTO "HomeCommand" ("deviceId", "userId", action) VALUES (d.id, v_me, 'snapshot');
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.fc_home_snapshot(p_camera text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := familychat.home_require_adult(); s "HomeSnapshot";
BEGIN
  SELECT s2.* INTO s FROM "HomeSnapshot" s2 JOIN "HomeDevice" d ON d.id = s2."deviceId" AND NOT d.hidden WHERE s2."deviceId" = p_camera;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('jpeg', translate(encode(s.jpeg, 'base64'), E'\n', ''), 'takenAt', s."takenAt");
END $$;

CREATE OR REPLACE FUNCTION public.fc_home_update_device(p_device text, p_name text, p_room text, p_hidden boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := familychat.home_require_adult();
BEGIN
  IF familychat.jarvis_level(v_me) <> 'owner' THEN RAISE EXCEPTION 'Only the family owner can edit devices'; END IF;
  IF length(btrim(coalesce(p_name, ''))) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'Name must be 1-80 characters'; END IF;
  UPDATE "HomeDevice" SET name = btrim(p_name), room = nullif(btrim(coalesce(p_room, '')), ''), hidden = coalesce(p_hidden, false), "nameLocked" = true
   WHERE id = p_device;
  IF NOT FOUND THEN RAISE EXCEPTION 'Device not found'; END IF;
END $$;

-- hidden devices, so the owner can bring them back
CREATE OR REPLACE FUNCTION public.fc_home_hidden_devices() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
BEGIN
  PERFORM familychat.home_require_adult();
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'name', name, 'room', room) ORDER BY name), '[]') FROM "HomeDevice" WHERE hidden);
END $$;

-- ---------- bridge (token-authenticated, callable without signing in) ----------
-- p_states: [{entityId, kind, name, room, state, attrs}]. Returns commands to run: [{id, entityId, kind, action, params}]
CREATE OR REPLACE FUNCTION public.fc_home_bridge_sync(p_token text, p_states jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'extensions' AS $$
DECLARE h "HomeHub" := familychat.home_hub_auth(p_token); s jsonb; old "HomeDevice"; d "HomeDevice"; v_alarm jsonb; v_cmds jsonb; v_n int := 0;
BEGIN
  IF jsonb_typeof(p_states) <> 'array' OR jsonb_array_length(p_states) > 300 THEN RAISE EXCEPTION 'states must be an array of up to 300 devices'; END IF;
  IF NOT h.online THEN
    INSERT INTO "HomeEvent" ("hubId", kind, message) VALUES (h.id, 'hub', h.name || ' is online');
    IF h."lastSeenAt" IS NOT NULL THEN PERFORM familychat.home_alert('✅ ' || h.name || ' is back online.', 'hub'); END IF;
  END IF;
  UPDATE "HomeHub" SET "lastSeenAt" = now(), online = true WHERE id = h.id;

  SELECT state INTO v_alarm FROM "HomeDevice" WHERE "hubId" = h.id AND kind = 'alarm' LIMIT 1;
  FOR s IN SELECT * FROM jsonb_array_elements(p_states) LOOP
    CONTINUE WHEN coalesce(s->>'entityId', '') = '' OR NOT (s->>'kind') = ANY (ARRAY['alarm','zone','camera','climate','light','switch','lock','sensor']);
    SELECT * INTO old FROM "HomeDevice" WHERE "hubId" = h.id AND "entityId" = s->>'entityId';
    INSERT INTO "HomeDevice" ("hubId", "entityId", kind, name, room, state, attrs, "sortOrder")
    VALUES (h.id, s->>'entityId', s->>'kind', left(coalesce(s->>'name', s->>'entityId'), 80), left(s->>'room', 60),
            coalesce(s->'state', '{}'), coalesce(s->'attrs', '{}'), coalesce((s->>'sortOrder')::int, 0))
    ON CONFLICT ("hubId", "entityId") DO UPDATE SET
      kind = EXCLUDED.kind,
      name = CASE WHEN "HomeDevice"."nameLocked" THEN "HomeDevice".name ELSE EXCLUDED.name END,
      room = CASE WHEN "HomeDevice"."nameLocked" THEN "HomeDevice".room ELSE EXCLUDED.room END,
      state = EXCLUDED.state, attrs = EXCLUDED.attrs, "sortOrder" = EXCLUDED."sortOrder",
      "updatedAt" = CASE WHEN "HomeDevice".state IS DISTINCT FROM EXCLUDED.state THEN now() ELSE "HomeDevice"."updatedAt" END
    RETURNING * INTO d;
    v_n := v_n + 1;
    CONTINUE WHEN old.id IS NULL OR old.state = d.state;
    -- log interesting changes, alert on the dangerous ones
    IF d.kind = 'alarm' AND old.state->>'state' IS DISTINCT FROM d.state->>'state' THEN
      INSERT INTO "HomeEvent" ("hubId", "deviceId", kind, message) VALUES (h.id, d.id, 'alarm', 'Alarm: ' || familychat.home_alarm_label(d.state->>'state'));
      IF d.state->>'state' = 'triggered' THEN
        PERFORM familychat.home_alert('🚨 ALARM at home! ' || coalesce('Last opened: ' || (SELECT name FROM "HomeDevice" WHERE "hubId" = h.id AND kind = 'zone' AND (state->>'open')::boolean ORDER BY "updatedAt" DESC LIMIT 1), 'Check the cameras.'), 'alarm');
        PERFORM familychat.home_alert_cameras(h.id, 'the alarm went off');
      END IF;
      v_alarm := d.state;
    ELSIF d.kind = 'zone' AND (old.state->>'open') IS DISTINCT FROM (d.state->>'open') THEN
      INSERT INTO "HomeEvent" ("hubId", "deviceId", kind, message)
      VALUES (h.id, d.id, 'zone', d.name || CASE WHEN (d.state->>'open')::boolean THEN ' opened' ELSE ' closed' END);
      IF (d.state->>'open')::boolean AND v_alarm->>'state' IN ('armed_away', 'armed_home') AND NOT coalesce((d.state->>'bypassed')::boolean, false) THEN
        PERFORM familychat.home_alert('⚠️ ' || d.name || ' opened while the alarm is ' || lower(familychat.home_alarm_label(v_alarm->>'state')) || '.', 'intrusion');
        PERFORM familychat.home_alert_cameras(h.id, d.name || ' opened');
      END IF;
    ELSIF d.kind = 'lock' AND (old.state->>'locked') IS DISTINCT FROM (d.state->>'locked') THEN
      INSERT INTO "HomeEvent" ("hubId", "deviceId", kind, message) VALUES (h.id, d.id, 'lock', d.name || CASE WHEN (d.state->>'locked')::boolean THEN ' locked' ELSE ' unlocked' END);
    END IF;
  END LOOP;

  -- hand over queued commands (older than 60 s are dropped: a late "unlock" is worse than none)
  UPDATE "HomeCommand" c SET status = 'expired', "finishedAt" = now()
   FROM "HomeDevice" hd WHERE hd.id = c."deviceId" AND hd."hubId" = h.id AND c.status IN ('queued', 'sent') AND c."createdAt" < now() - interval '60 seconds';
  WITH picked AS (
    UPDATE "HomeCommand" c SET status = 'sent' FROM "HomeDevice" hd
     WHERE hd.id = c."deviceId" AND hd."hubId" = h.id AND c.status = 'queued'
    RETURNING c.id, hd."entityId", hd.kind, c.action, c.params, c."createdAt")
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'entityId', "entityId", 'kind', kind, 'action', action, 'params', params) ORDER BY "createdAt"), '[]')
    INTO v_cmds FROM picked;
  RETURN jsonb_build_object('commands', v_cmds, 'devices', v_n);
END $$;

CREATE OR REPLACE FUNCTION public.fc_home_bridge_result(p_token text, p_command text, p_ok boolean, p_result jsonb DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'extensions' AS $$
DECLARE h "HomeHub" := familychat.home_hub_auth(p_token); c record;
BEGIN
  UPDATE "HomeCommand" hc SET status = CASE WHEN p_ok THEN 'done' ELSE 'failed' END, result = p_result, "finishedAt" = now()
    FROM "HomeDevice" d WHERE hc.id = p_command AND d.id = hc."deviceId" AND d."hubId" = h.id AND hc.status = 'sent'
    RETURNING hc.*, d.name AS dname INTO c;
  IF FOUND AND NOT p_ok AND c.action <> 'snapshot' THEN
    INSERT INTO "HomeEvent" ("hubId", "deviceId", "userId", kind, message)
    VALUES (h.id, c."deviceId", c."userId", 'error', c.dname || ': ' || replace(c.action, '_', ' ') || ' failed' || coalesce(' (' || left(p_result->>'error', 120) || ')', ''));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fc_home_bridge_snapshot(p_token text, p_entity text, p_jpeg_base64 text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'extensions' AS $$
DECLARE h "HomeHub" := familychat.home_hub_auth(p_token); d "HomeDevice"; v_bytes bytea := decode(p_jpeg_base64, 'base64'); v_reason text; v_photo text;
BEGIN
  SELECT * INTO d FROM "HomeDevice" WHERE "hubId" = h.id AND "entityId" = p_entity AND kind = 'camera';
  IF NOT FOUND THEN RAISE EXCEPTION 'Camera not found'; END IF;
  IF substring(v_bytes FROM 1 FOR 3) <> '\xffd8ff'::bytea THEN RAISE EXCEPTION 'Snapshot must be a JPEG'; END IF;
  INSERT INTO "HomeSnapshot" ("deviceId", jpeg, "takenAt") VALUES (d.id, v_bytes, now())
  ON CONFLICT ("deviceId") DO UPDATE SET jpeg = EXCLUDED.jpeg, "takenAt" = now();
  -- was this picture asked for by an alert? then send it to the adults (once)
  SELECT c.params->>'alert' INTO v_reason FROM "HomeCommand" c
   WHERE c."deviceId" = d.id AND c.action = 'snapshot' AND c.status IN ('queued', 'sent') AND c.params ? 'alert' AND c."createdAt" > now() - interval '60 seconds'
   ORDER BY c."createdAt" LIMIT 1;
  IF v_reason IS NOT NULL THEN
    UPDATE "HomeCommand" SET params = (params - 'alert') || jsonb_build_object('alertSent', params->'alert') WHERE "deviceId" = d.id AND action = 'snapshot' AND status IN ('queued', 'sent') AND params ? 'alert';
    INSERT INTO "HomeAlertPhoto" ("deviceId", jpeg, reason) VALUES (d.id, v_bytes, v_reason) RETURNING id INTO v_photo;
    PERFORM familychat.home_alert('📷 ' || d.name || ' at ' || to_char(now() AT TIME ZONE 'America/Toronto', 'HH24:MI:SS') || ', when ' || v_reason || ' [[jarvis-photo:' || v_photo || ']]', 'photo');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fc_home_alert_photo(p_id text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := familychat.home_require_adult(); p record;
BEGIN
  SELECT ap.*, d.name AS camera INTO p FROM "HomeAlertPhoto" ap JOIN "HomeDevice" d ON d.id = ap."deviceId" WHERE ap.id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('jpeg', translate(encode(p.jpeg, 'base64'), E'\n', ''), 'takenAt', p."takenAt", 'camera', p.camera, 'reason', p.reason);
END $$;

-- ---------- watchdog ----------
CREATE OR REPLACE FUNCTION familychat.home_watchdog() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE h record;
BEGIN
  FOR h IN UPDATE "HomeHub" SET online = false WHERE online AND "lastSeenAt" < now() - interval '2 minutes' RETURNING * LOOP
    INSERT INTO "HomeEvent" ("hubId", kind, message) VALUES (h.id, 'hub', h.name || ' went offline');
    PERFORM familychat.home_alert('📴 ' || h.name || ' has gone offline. The alarm still works on its own, but the app can''t see or control the house until it''s back.', 'hub');
  END LOOP;
  UPDATE "HomeCommand" SET status = 'expired', "finishedAt" = now() WHERE status IN ('queued', 'sent') AND "createdAt" < now() - interval '60 seconds';
  DELETE FROM "HomeEvent" WHERE "createdAt" < now() - interval '365 days';
  DELETE FROM "HomeCommand" WHERE "createdAt" < now() - interval '90 days';
  DELETE FROM "HomeAlertPhoto" WHERE "takenAt" < now() - interval '30 days';
END $$;
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'home-watchdog';
SELECT cron.schedule('home-watchdog', '* * * * *', $$SELECT familychat.home_watchdog();$$);

-- ---------- Jarvis: real home_status ----------
CREATE OR REPLACE FUNCTION familychat.jarvis_home_status() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
  SELECT jsonb_build_object(
    'hubs', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', name, 'online', online)), '[]') FROM "HomeHub"),
    'alarm', (SELECT familychat.home_alarm_label(state->>'state') FROM "HomeDevice" WHERE kind = 'alarm' AND NOT hidden LIMIT 1),
    'openZones', (SELECT coalesce(jsonb_agg(name), '[]') FROM "HomeDevice" WHERE kind = 'zone' AND NOT hidden AND (state->>'open')::boolean),
    'climate', (SELECT jsonb_agg(jsonb_build_object('name', name, 'current', state->'current', 'target', state->'target', 'mode', state->'mode')) FROM "HomeDevice" WHERE kind = 'climate' AND NOT hidden),
    'lightsOn', (SELECT coalesce(jsonb_agg(name), '[]') FROM "HomeDevice" WHERE kind IN ('light', 'switch') AND NOT hidden AND (state->>'on')::boolean),
    'locks', (SELECT jsonb_agg(jsonb_build_object('name', name, 'locked', state->'locked')) FROM "HomeDevice" WHERE kind = 'lock' AND NOT hidden),
    'devices', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', name, 'kind', kind, 'room', room,
        'state', CASE WHEN (state->>'unavailable')::boolean THEN 'unavailable'
                      WHEN kind IN ('light', 'switch') THEN CASE WHEN (state->>'on')::boolean THEN 'on' || coalesce(' ' || (state->>'brightness') || '%', '') ELSE 'off' END
                      WHEN kind = 'zone' THEN CASE WHEN (state->>'open')::boolean THEN 'open' ELSE 'closed' END
                      ELSE NULL END) ORDER BY kind, name), '[]')
      FROM "HomeDevice" WHERE NOT hidden AND kind IN ('light', 'switch', 'zone', 'lock', 'climate', 'camera')))
$$;
-- jarvis_tool_exec's home_status branch calls this (patched in jarvis.sql)

-- ---------- grants ----------
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['familychat.home_require_adult()', 'familychat.home_alert(text)', 'familychat.home_hub_auth(text)',
    'familychat.home_check_pin(text,text)', 'familychat.home_watchdog()', 'familychat.jarvis_home_status()', 'familychat.home_alert_cameras(text,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.fc_home_create_hub(text)', 'public.fc_home_delete_hub(text)', 'public.fc_home_overview()', 'public.fc_home_set_pin(text,text)',
    'public.fc_home_command(text,text,jsonb,text)', 'public.fc_home_request_snapshot(text)', 'public.fc_home_snapshot(text)',
    'public.fc_home_update_device(text,text,text,boolean)', 'public.fc_home_hidden_devices()', 'public.fc_home_alert_photo(text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.fc_home_bridge_sync(text,jsonb)', 'public.fc_home_bridge_result(text,text,boolean,jsonb)', 'public.fc_home_bridge_snapshot(text,text,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated', f);
  END LOOP;
END $$;

-- the app checks how its command went (to tell the person straight away if it failed)
CREATE OR REPLACE FUNCTION public.fc_home_command_result(p_command text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := familychat.home_require_adult(); c "HomeCommand";
BEGIN
  SELECT * INTO c FROM "HomeCommand" WHERE id = p_command AND "userId" = v_me;
  IF NOT FOUND THEN RAISE EXCEPTION 'Command not found'; END IF;
  RETURN jsonb_build_object('status', c.status, 'error', c.result->>'error');
END $$;
REVOKE ALL ON FUNCTION public.fc_home_command_result(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fc_home_command_result(text) TO authenticated;
