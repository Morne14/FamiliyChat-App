-- Home scenes and schedules (apply after home.sql).
--   Scene    = a named list of actions ("Goodnight": arm stay, lights off, heat 19°), run with one tap.
--   Schedule = runs actions (or a scene) at a time of day or at sunrise/sunset ± minutes, on chosen weekdays.
-- Safety: scenes and schedules can never disarm the alarm or unlock a door (those always need a person + PIN).
-- Adults only, like the rest of Home. Runs from pg_cron every minute; nothing new on the home bridge.

CREATE TABLE IF NOT EXISTS familychat."HomeSettings" (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  lat numeric NOT NULL DEFAULT 43.65,                     -- southern Ontario; the owner can set the real place
  lon numeric NOT NULL DEFAULT -79.38,
  tz text NOT NULL DEFAULT 'America/Toronto'
);
INSERT INTO familychat."HomeSettings" (id) VALUES (1) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS familychat."HomeScene" (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  icon text,
  actions jsonb NOT NULL DEFAULT '[]',                     -- [{deviceId, action, params}]
  "sortOrder" int NOT NULL DEFAULT 0,
  "createdBy" text REFERENCES familychat."User"(id) ON DELETE SET NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS familychat."HomeSchedule" (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  "sceneId" text REFERENCES familychat."HomeScene"(id) ON DELETE CASCADE,
  actions jsonb NOT NULL DEFAULT '[]',                     -- used when there's no scene
  "atKind" text NOT NULL CHECK ("atKind" IN ('time', 'sunrise', 'sunset')),
  "atTime" time,                                           -- for 'time'
  "offsetMin" int NOT NULL DEFAULT 0 CHECK ("offsetMin" BETWEEN -180 AND 180),
  days int[] NOT NULL DEFAULT '{0,1,2,3,4,5,6}',           -- 0 = Sunday
  enabled boolean NOT NULL DEFAULT true,
  "lastRunAt" timestamptz,
  "createdBy" text REFERENCES familychat."User"(id) ON DELETE SET NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  CHECK ("atKind" <> 'time' OR "atTime" IS NOT NULL)
);

ALTER TABLE familychat."HomeSettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE familychat."HomeScene" ENABLE ROW LEVEL SECURITY;
ALTER TABLE familychat."HomeSchedule" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON familychat."HomeSettings", familychat."HomeScene", familychat."HomeSchedule" FROM PUBLIC, anon, authenticated;

-- ---------- sunrise / sunset (NOAA approximation, good to a minute or two) ----------
CREATE OR REPLACE FUNCTION familychat.home_sun(p_day date, p_kind text, p_lat numeric, p_lon numeric) RETURNS timestamptz
  LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE n int := extract(doy FROM p_day); lng_h float8 := p_lon / 15.0; t float8; m float8; l float8; ra float8;
  sin_dec float8; cos_dec float8; cos_h float8; h float8; ut float8;
BEGIN
  t := n + ((CASE WHEN p_kind = 'sunrise' THEN 6 ELSE 18 END) - lng_h) / 24.0;
  m := 0.9856 * t - 3.289;
  l := m + 1.916 * sind(m) + 0.020 * sind(2 * m) + 282.634;
  l := l - 360 * floor(l / 360);
  ra := atand(0.91764 * tand(l)); ra := ra - 360 * floor(ra / 360);
  ra := (ra + floor(l / 90) * 90 - floor(ra / 90) * 90) / 15.0;
  sin_dec := 0.39782 * sind(l); cos_dec := cosd(asind(sin_dec));
  cos_h := (cosd(90.833) - sin_dec * sind(p_lat)) / (cos_dec * cosd(p_lat));
  IF cos_h > 1 OR cos_h < -1 THEN RETURN NULL; END IF;       -- polar day/night: no sunrise or sunset
  h := (CASE WHEN p_kind = 'sunrise' THEN 360 - acosd(cos_h) ELSE acosd(cos_h) END) / 15.0;
  ut := h + ra - 0.06571 * t - 6.622 - lng_h;
  ut := ut - 24 * floor(ut / 24);
  -- p_day is a local date; west of Greenwich an evening sunset is "tomorrow" in UTC
  RETURN (p_day::timestamp + make_interval(secs => ut * 3600)) AT TIME ZONE 'UTC'
         + CASE WHEN p_lon < 0 AND ut < 12 AND p_kind = 'sunset' THEN interval '1 day'
                WHEN p_lon > 0 AND ut > 12 AND p_kind = 'sunrise' THEN interval '-1 day' ELSE interval '0' END;
END $$;

-- when a schedule fires on a given local date
CREATE OR REPLACE FUNCTION familychat.home_schedule_at(s familychat."HomeSchedule", p_day date) RETURNS timestamptz
  LANGUAGE sql STABLE SET search_path TO 'familychat', 'public' AS $$
  SELECT CASE WHEN s."atKind" = 'time' THEN (p_day + s."atTime") AT TIME ZONE st.tz
              ELSE familychat.home_sun(p_day, s."atKind", st.lat, st.lon) + make_interval(mins => s."offsetMin") END
  FROM "HomeSettings" st WHERE st.id = 1
$$;

-- next time a schedule will run (for the app), looking 8 days ahead
CREATE OR REPLACE FUNCTION familychat.home_schedule_next(s familychat."HomeSchedule") RETURNS timestamptz
  LANGUAGE sql STABLE SET search_path TO 'familychat', 'public' AS $$
  SELECT min(at) FROM (
    SELECT familychat.home_schedule_at(s, d::date) AS at
    FROM "HomeSettings" st, generate_series((now() AT TIME ZONE st.tz)::date, (now() AT TIME ZONE st.tz)::date + 7, interval '1 day') d
    WHERE st.id = 1 AND extract(dow FROM d)::int = ANY (s.days)) x
  WHERE s.enabled AND at > now()
$$;

-- ---------- actions ----------
-- check a list of actions; returns it cleaned up, or raises with a plain message
CREATE OR REPLACE FUNCTION familychat.home_check_actions(p_actions jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE
  SET search_path TO 'familychat', 'public' AS $$
DECLARE a jsonb; d "HomeDevice"; v_out jsonb := '[]'; v_act text; v_p jsonb; v_t numeric;
BEGIN
  IF jsonb_typeof(p_actions) <> 'array' THEN RAISE EXCEPTION 'Actions must be a list'; END IF;
  IF jsonb_array_length(p_actions) = 0 THEN RAISE EXCEPTION 'Add at least one thing to do'; END IF;
  IF jsonb_array_length(p_actions) > 30 THEN RAISE EXCEPTION 'At most 30 things per scene'; END IF;
  FOR a IN SELECT * FROM jsonb_array_elements(p_actions) LOOP
    SELECT * INTO d FROM "HomeDevice" WHERE id = a->>'deviceId';
    IF NOT FOUND THEN RAISE EXCEPTION 'A device in this list no longer exists'; END IF;
    v_act := a->>'action'; v_p := coalesce(a->'params', '{}');
    IF v_act IN ('disarm', 'unlock') THEN RAISE EXCEPTION 'For safety, scenes and schedules can''t % (that always needs a person and a PIN)', CASE v_act WHEN 'disarm' THEN 'disarm the alarm' ELSE 'unlock a door' END; END IF;
    IF NOT v_act = ANY (CASE d.kind WHEN 'alarm' THEN ARRAY['arm_home', 'arm_away'] WHEN 'light' THEN ARRAY['turn_on', 'turn_off']
        WHEN 'switch' THEN ARRAY['turn_on', 'turn_off'] WHEN 'lock' THEN ARRAY['lock'] WHEN 'climate' THEN ARRAY['set_temperature', 'set_mode']
        ELSE ARRAY[]::text[] END) THEN RAISE EXCEPTION '% can''t %', d.name, replace(v_act, '_', ' '); END IF;
    IF v_act = 'set_temperature' THEN
      v_t := (v_p->>'target')::numeric;
      IF v_t IS NULL OR v_t < 10 OR v_t > 30 THEN RAISE EXCEPTION 'Temperature must be between 10 and 30 °C'; END IF;
      v_p := jsonb_build_object('target', round(v_t * 2) / 2);
    ELSIF v_act = 'set_mode' THEN
      IF NOT (v_p->>'mode') = ANY (ARRAY['heat', 'cool', 'auto', 'off']) THEN RAISE EXCEPTION 'Mode must be heat, cool, auto or off'; END IF;
      v_p := jsonb_build_object('mode', v_p->>'mode');
    ELSIF v_act = 'turn_on' AND v_p ? 'brightness' THEN
      v_p := jsonb_build_object('brightness', greatest(1, least(100, (v_p->>'brightness')::int)));
    ELSE v_p := '{}';
    END IF;
    v_out := v_out || jsonb_build_array(jsonb_build_object('deviceId', d.id, 'action', v_act, 'params', v_p));
  END LOOP;
  RETURN v_out;
END $$;

-- queue a list of actions. p_user NULL = a schedule. Returns {queued, skipped:[reasons]}
CREATE OR REPLACE FUNCTION familychat.home_run_actions(p_actions jsonb, p_user text, p_label text) RETURNS jsonb LANGUAGE plpgsql
  SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE a jsonb; d "HomeDevice"; v_online boolean; v_n int := 0; v_skip text[] := '{}';
BEGIN
  FOR a IN SELECT * FROM jsonb_array_elements(familychat.home_check_actions(p_actions)) LOOP
    SELECT * INTO d FROM "HomeDevice" WHERE id = a->>'deviceId';
    SELECT online INTO v_online FROM "HomeHub" WHERE id = d."hubId";
    IF d.hidden THEN v_skip := v_skip || (d.name || ': hidden'); CONTINUE; END IF;
    IF NOT coalesce(v_online, false) THEN v_skip := v_skip || (d.name || ': hub offline'); CONTINUE; END IF;
    UPDATE "HomeCommand" SET status = 'expired', "finishedAt" = now() WHERE "deviceId" = d.id AND status = 'queued' AND action <> 'snapshot';
    INSERT INTO "HomeCommand" ("deviceId", "userId", action, params) VALUES (d.id, p_user, a->>'action', a->'params');
    v_n := v_n + 1;
  END LOOP;
  INSERT INTO "HomeEvent" ("hubId", "userId", kind, message)
  VALUES ((SELECT "hubId" FROM "HomeDevice" WHERE id = p_actions->0->>'deviceId'), p_user, 'automation',
          p_label || CASE WHEN cardinality(v_skip) > 0 THEN ' (skipped: ' || array_to_string(v_skip, ', ') || ')' ELSE '' END);
  RETURN jsonb_build_object('queued', v_n, 'skipped', to_jsonb(v_skip));
END $$;

-- ---------- the minute runner ----------
CREATE OR REPLACE FUNCTION familychat.home_run_schedules() RETURNS int LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
DECLARE s "HomeSchedule"; v_day date; v_at timestamptz; v_n int := 0; v_actions jsonb;
BEGIN
  v_day := (now() AT TIME ZONE (SELECT tz FROM "HomeSettings" WHERE id = 1))::date;
  FOR s IN SELECT * FROM "HomeSchedule" WHERE enabled FOR UPDATE SKIP LOCKED LOOP
    -- also look at yesterday: a 23:59 schedule checked just after midnight, or sunset+offset past midnight
    FOR v_at IN SELECT familychat.home_schedule_at(s, dd) FROM unnest(ARRAY[v_day - 1, v_day]) dd
                WHERE extract(dow FROM dd)::int = ANY (s.days) LOOP
      CONTINUE WHEN v_at IS NULL OR v_at > now() OR v_at < now() - interval '10 minutes' OR (s."lastRunAt" IS NOT NULL AND s."lastRunAt" >= v_at);
      UPDATE "HomeSchedule" SET "lastRunAt" = now() WHERE id = s.id;
      s."lastRunAt" := now();
      v_actions := CASE WHEN s."sceneId" IS NOT NULL THEN (SELECT actions FROM "HomeScene" WHERE id = s."sceneId") ELSE s.actions END;
      BEGIN
        PERFORM familychat.home_run_actions(v_actions, NULL, '⏰ ' || s.name);
      EXCEPTION WHEN OTHERS THEN                           -- e.g. a device was removed: log it, keep the others running
        INSERT INTO "HomeEvent" (kind, message) VALUES ('error', '⏰ ' || s.name || ' didn’t run: ' || SQLERRM);
      END;
      v_n := v_n + 1;
    END LOOP;
  END LOOP;
  RETURN v_n;
END $$;
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'home-schedules';
SELECT cron.schedule('home-schedules', '* * * * *', $$SELECT familychat.home_run_schedules();$$);

-- ---------- app RPCs (adults) ----------
CREATE OR REPLACE FUNCTION public.fc_home_automations() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := familychat.home_require_adult(); st "HomeSettings";
BEGIN
  SELECT * INTO st FROM "HomeSettings" WHERE id = 1;
  RETURN jsonb_build_object(
    'scenes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'icon', icon, 'actions', actions) ORDER BY "sortOrder", "createdAt"), '[]') FROM "HomeScene"),
    'schedules', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'sceneId', s."sceneId", 'actions', s.actions,
        'atKind', s."atKind", 'atTime', to_char(s."atTime", 'HH24:MI'), 'offsetMin', s."offsetMin", 'days', s.days, 'enabled', s.enabled,
        'lastRunAt', s."lastRunAt", 'nextRunAt', familychat.home_schedule_next(s)) ORDER BY s."createdAt"), '[]') FROM "HomeSchedule" s),
    'sun', jsonb_build_object(
        'sunrise', familychat.home_sun((now() AT TIME ZONE st.tz)::date, 'sunrise', st.lat, st.lon),
        'sunset', familychat.home_sun((now() AT TIME ZONE st.tz)::date, 'sunset', st.lat, st.lon)),
    'location', jsonb_build_object('lat', st.lat, 'lon', st.lon));
END $$;

CREATE OR REPLACE FUNCTION public.fc_home_save_scene(p_id text, p_name text, p_icon text, p_actions jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := familychat.home_require_adult(); v_actions jsonb := familychat.home_check_actions(p_actions); v_id text;
BEGIN
  IF length(btrim(coalesce(p_name, ''))) NOT BETWEEN 1 AND 40 THEN RAISE EXCEPTION 'Give the scene a name (up to 40 characters)'; END IF;
  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM "HomeScene") >= 30 THEN RAISE EXCEPTION 'At most 30 scenes'; END IF;
    INSERT INTO "HomeScene" (name, icon, actions, "createdBy", "sortOrder") VALUES (btrim(p_name), left(p_icon, 40), v_actions, v_me, (SELECT coalesce(max("sortOrder"), 0) + 1 FROM "HomeScene")) RETURNING id INTO v_id;
  ELSE
    UPDATE "HomeScene" SET name = btrim(p_name), icon = left(p_icon, 40), actions = v_actions WHERE id = p_id RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Scene not found'; END IF;
  END IF;
  INSERT INTO "HomeEvent" ("userId", kind, message) VALUES (v_me, 'automation', 'Scene "' || btrim(p_name) || '" ' || CASE WHEN p_id IS NULL THEN 'created' ELSE 'changed' END);
  RETURN jsonb_build_object('id', v_id);
END $$;

CREATE OR REPLACE FUNCTION public.fc_home_delete_scene(p_id text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := familychat.home_require_adult(); v_name text;
BEGIN
  DELETE FROM "HomeScene" WHERE id = p_id RETURNING name INTO v_name;      -- its schedules go too
  IF v_name IS NOT NULL THEN INSERT INTO "HomeEvent" ("userId", kind, message) VALUES (v_me, 'automation', 'Scene "' || v_name || '" deleted'); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fc_home_run_scene(p_id text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := familychat.home_require_adult(); sc "HomeScene";
BEGIN
  SELECT * INTO sc FROM "HomeScene" WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Scene not found'; END IF;
  RETURN familychat.home_run_actions(sc.actions, v_me, '▶ ' || sc.name);
END $$;

CREATE OR REPLACE FUNCTION public.fc_home_save_schedule(p_id text, p_name text, p_scene text, p_actions jsonb, p_at_kind text, p_at_time text,
  p_offset int, p_days int[], p_enabled boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := familychat.home_require_adult(); v_actions jsonb := '[]'; v_id text; v_time time; v_last timestamptz;
BEGIN
  IF length(btrim(coalesce(p_name, ''))) NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION 'Give the schedule a name'; END IF;
  IF p_scene IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM "HomeScene" WHERE id = p_scene) THEN RAISE EXCEPTION 'Scene not found'; END IF;
  ELSE v_actions := familychat.home_check_actions(p_actions);
  END IF;
  IF p_at_kind NOT IN ('time', 'sunrise', 'sunset') THEN RAISE EXCEPTION 'Pick a time, sunrise or sunset'; END IF;
  IF p_at_kind = 'time' THEN
    IF coalesce(p_at_time, '') !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'Time must look like 23:00'; END IF;
    v_time := p_at_time::time;
  END IF;
  IF coalesce(p_offset, 0) NOT BETWEEN -180 AND 180 THEN RAISE EXCEPTION 'Offset must be within 3 hours'; END IF;
  IF p_days IS NULL OR cardinality(p_days) = 0 OR EXISTS (SELECT 1 FROM unnest(p_days) x WHERE x NOT BETWEEN 0 AND 6) THEN RAISE EXCEPTION 'Pick at least one day'; END IF;
  -- don't fire straight away for a time that already passed a moment ago
  v_last := now();
  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM "HomeSchedule") >= 50 THEN RAISE EXCEPTION 'At most 50 schedules'; END IF;
    INSERT INTO "HomeSchedule" (name, "sceneId", actions, "atKind", "atTime", "offsetMin", days, enabled, "lastRunAt", "createdBy")
    VALUES (btrim(p_name), p_scene, v_actions, p_at_kind, v_time, coalesce(p_offset, 0), (SELECT array_agg(DISTINCT x ORDER BY x) FROM unnest(p_days) x), coalesce(p_enabled, true), v_last, v_me)
    RETURNING id INTO v_id;
  ELSE
    UPDATE "HomeSchedule" SET name = btrim(p_name), "sceneId" = p_scene, actions = v_actions, "atKind" = p_at_kind, "atTime" = v_time,
      "offsetMin" = coalesce(p_offset, 0), days = (SELECT array_agg(DISTINCT x ORDER BY x) FROM unnest(p_days) x), enabled = coalesce(p_enabled, true), "lastRunAt" = v_last
     WHERE id = p_id RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Schedule not found'; END IF;
  END IF;
  INSERT INTO "HomeEvent" ("userId", kind, message) VALUES (v_me, 'automation', 'Schedule "' || btrim(p_name) || '" ' || CASE WHEN p_id IS NULL THEN 'created' ELSE 'changed' END);
  RETURN jsonb_build_object('id', v_id, 'nextRunAt', (SELECT familychat.home_schedule_next(s) FROM "HomeSchedule" s WHERE id = v_id));
END $$;

CREATE OR REPLACE FUNCTION public.fc_home_toggle_schedule(p_id text, p_enabled boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := familychat.home_require_adult();
BEGIN
  UPDATE "HomeSchedule" SET enabled = p_enabled, "lastRunAt" = CASE WHEN p_enabled THEN now() ELSE "lastRunAt" END WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Schedule not found'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fc_home_delete_schedule(p_id text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := familychat.home_require_adult(); v_name text;
BEGIN
  DELETE FROM "HomeSchedule" WHERE id = p_id RETURNING name INTO v_name;
  IF v_name IS NOT NULL THEN INSERT INTO "HomeEvent" ("userId", kind, message) VALUES (v_me, 'automation', 'Schedule "' || v_name || '" deleted'); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fc_home_set_location(p_lat numeric, p_lon numeric) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := familychat.home_require_adult();
BEGIN
  IF familychat.jarvis_level(v_me) <> 'owner' THEN RAISE EXCEPTION 'Only the family owner can set the home location'; END IF;
  IF p_lat NOT BETWEEN -66 AND 66 OR p_lon NOT BETWEEN -180 AND 180 THEN RAISE EXCEPTION 'That location doesn''t look right'; END IF;
  UPDATE "HomeSettings" SET lat = round(p_lat, 2), lon = round(p_lon, 2) WHERE id = 1;     -- ~1 km is plenty for sunset
END $$;

-- ---------- grants ----------
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['familychat.home_check_actions(jsonb)', 'familychat.home_run_actions(jsonb,text,text)', 'familychat.home_run_schedules()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.fc_home_automations()', 'public.fc_home_save_scene(text,text,text,jsonb)', 'public.fc_home_delete_scene(text)',
    'public.fc_home_run_scene(text)', 'public.fc_home_save_schedule(text,text,text,jsonb,text,text,int,int[],boolean)',
    'public.fc_home_toggle_schedule(text,boolean)', 'public.fc_home_delete_schedule(text)', 'public.fc_home_set_location(numeric,numeric)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $$;
