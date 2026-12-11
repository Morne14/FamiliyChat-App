-- Proactive Jarvis (phase 1 of "Jarvis like Claude Duet"): Jarvis messages you first. Needs jarvis.sql, tasks2.sql,
-- tasks-jarvis.sql, meal-plan.sql. Safe to re-run. No AI involved: every alert is a plain rule, so it costs nothing.
--   task_soon     a timed task starts in ~30 min and its steps aren't done (or it's high priority)
--   overdue       midday: overdue tasks, with a one-tap "move them all to tomorrow"
--   assigned_done someone finished a task you gave them
--   birthday      a birthday in the calendar or in Jarvis's memory within 3 days, with a one-tap gift task
--   no_dinner     afternoon: the family uses the meal plan but tomorrow has no dinner
--   budget        a budget category passed 90% / 100% this month
--   evening       8pm preview of tomorrow (events, tasks, dinner)
-- Each person switches alerts on in Settings → Jarvis (off by default; on for the owner), can turn kinds off,
-- has quiet hours (21:30–07:00) and at most 5 alerts a day (the evening preview doesn't count). Kids never get them.

ALTER TABLE familychat."JarvisSettings"
  ADD COLUMN IF NOT EXISTS alerts boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "alertKinds" text[] NOT NULL DEFAULT ARRAY['task_soon','overdue','assigned_done','birthday','no_dinner','budget','evening'],
  ADD COLUMN IF NOT EXISTS "quietFrom" time NOT NULL DEFAULT '21:30',
  ADD COLUMN IF NOT EXISTS "quietTo" time NOT NULL DEFAULT '07:00',
  ADD COLUMN IF NOT EXISTS "eveningTime" time NOT NULL DEFAULT '20:00';
ALTER TABLE familychat."JarvisAction" ADD COLUMN IF NOT EXISTS "expiresAt" timestamptz;     -- NULL = the usual 10 minutes

CREATE TABLE IF NOT EXISTS familychat."JarvisAlertLog" (
  "userId" text NOT NULL REFERENCES familychat."User"(id) ON DELETE CASCADE,
  key text NOT NULL,                     -- what the alert was about (so it is never sent twice)
  kind text NOT NULL,
  sent boolean NOT NULL,                 -- false = skipped because the daily limit was reached
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("userId", key)
);
ALTER TABLE familychat."JarvisAlertLog" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON familychat."JarvisAlertLog" FROM anon, authenticated;

-- the owner starts with alerts on (one-time: only if nobody has alerts yet)
INSERT INTO familychat."JarvisSettings" ("userId", alerts)
SELECT familychat.jarvis_cfg('owner_user_id'), true WHERE familychat.jarvis_cfg('owner_user_id') IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM familychat."JarvisSettings" WHERE alerts)
ON CONFLICT ("userId") DO UPDATE SET alerts = true;

-- send one alert (once per key). An optional tool + input becomes an Approve button that stays valid for 12 hours.
CREATE OR REPLACE FUNCTION familychat.jarvis_alert(p_user text, p_kind text, p_key text, p_text text, p_tool text DEFAULT NULL, p_input jsonb DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE v_tz text := familychat.task_tz(p_user); v_today int; v_conv text; v_action text; v_text text := p_text;
BEGIN
  IF EXISTS (SELECT 1 FROM "JarvisAlertLog" WHERE "userId" = p_user AND key = p_key) THEN RETURN false; END IF;
  SELECT count(*) INTO v_today FROM "JarvisAlertLog"
   WHERE "userId" = p_user AND sent AND kind <> 'evening' AND ("createdAt" AT TIME ZONE v_tz)::date = (now() AT TIME ZONE v_tz)::date;
  IF p_kind <> 'evening' AND v_today >= 5 THEN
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
END $$;

CREATE OR REPLACE FUNCTION familychat.jarvis_fmt_min(p_min int) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_min IS NULL OR p_min <= 0 THEN NULL WHEN p_min >= 60 THEN (p_min / 60) || ' h' || CASE WHEN p_min % 60 > 0 THEN ' ' || (p_min % 60) || ' min' ELSE '' END ELSE p_min || ' min' END
$$;

-- next date of a birthday written in a memory, e.g. "Mom's birthday is 14 March" / "birthday: March 14th"
CREATE OR REPLACE FUNCTION familychat.jarvis_memory_birthday(p_fact text, p_today date) RETURNS date LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE m text[]; v_mon int; v_day int; v_d date;
  months CONSTANT text[] := ARRAY['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
BEGIN
  IF p_fact !~* 'birthday|born' THEN RETURN NULL; END IF;
  m := regexp_match(lower(p_fact), '(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*');
  IF m IS NOT NULL THEN v_day := m[1]::int; v_mon := array_position(months, m[2]);
  ELSE
    m := regexp_match(lower(p_fact), '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?');
    IF m IS NULL THEN RETURN NULL; END IF;
    v_mon := array_position(months, m[1]); v_day := m[2]::int;
  END IF;
  BEGIN v_d := make_date(extract(year FROM p_today)::int, v_mon, v_day); EXCEPTION WHEN OTHERS THEN RETURN NULL; END;
  IF v_d < p_today THEN BEGIN v_d := make_date(extract(year FROM p_today)::int + 1, v_mon, v_day); EXCEPTION WHEN OTHERS THEN RETURN NULL; END; END IF;
  RETURN v_d;
END $$;

-- the rules, for one person. Returns how many alerts went out.
CREATE OR REPLACE FUNCTION familychat.jarvis_alerts_for(p_user text, p_force boolean DEFAULT false) RETURNS int LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
DECLARE s "JarvisSettings"; v_tz text := familychat.task_tz(p_user); v_local timestamp := now() AT TIME ZONE familychat.task_tz(p_user);
        v_today date; v_tom date; n int := 0; t record; e jsonb; v jsonb; v_lines text[]; v_titles text; v_ev jsonb; v_d date; b jsonb; m jsonb; c jsonb; pct numeric;
        v_kinds text[];
BEGIN
  SELECT * INTO s FROM "JarvisSettings" WHERE "userId" = p_user;
  v_kinds := s."alertKinds";
  v_today := v_local::date; v_tom := v_today + 1;
  -- quiet hours (window may wrap midnight)
  IF NOT p_force AND (CASE WHEN s."quietFrom" > s."quietTo" THEN v_local::time >= s."quietFrom" OR v_local::time < s."quietTo"
                          ELSE v_local::time >= s."quietFrom" AND v_local::time < s."quietTo" END) THEN RETURN 0; END IF;
  PERFORM set_config('request.jwt.claim.sub', p_user, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);

  -- 1. a timed task in ~30 minutes that isn't ready (steps open) or is high priority
  IF 'task_soon' = ANY (v_kinds) THEN
    FOR t IN SELECT k.* FROM "Task" k JOIN "TaskList" l ON l.id = k."listId"
             WHERE (l.scope = 'FAMILY' OR l."ownerId" = p_user) AND k."doneAt" IS NULL AND NOT k."allDay"
               AND (k."assigneeId" = p_user OR (k."assigneeId" IS NULL AND k."createdBy" = p_user))
               AND k."dueAt" BETWEEN now() + interval '20 minutes' AND now() + interval '40 minutes'
               AND (k.priority = 3 OR EXISTS (SELECT 1 FROM jsonb_array_elements(k.checklist) x WHERE NOT coalesce((x->>'done')::boolean, false))) LOOP
      n := n + familychat.jarvis_alert(p_user, 'task_soon', 'soon:' || t.id || ':' || t."dueAt",
        '⏰ Starting in ' || round(extract(epoch FROM t."dueAt" - now()) / 60) || E' min\n• ' || to_char(t."dueAt" AT TIME ZONE v_tz, 'HH24:MI') || ' · ' || t.title ||
        CASE t.priority WHEN 3 THEN ' 🔴' WHEN 2 THEN ' 🟠' ELSE '' END ||
        coalesce(E'\n\n' || nullif((SELECT count(*) FROM jsonb_array_elements(t.checklist) x WHERE NOT coalesce((x->>'done')::boolean, false)), 0) || ' of ' ||
                 jsonb_array_length(t.checklist) || ' steps still open.', ''))::int;
    END LOOP;
  END IF;

  -- 2. midday: overdue tasks, one tap moves them to tomorrow
  IF 'overdue' = ANY (v_kinds) AND v_local::time >= '12:00' THEN
    BEGIN v := public.fc_tasks_view('mine', NULL, NULL); EXCEPTION WHEN OTHERS THEN v := '{}'; END;
    IF jsonb_array_length(coalesce(v->'sections'->'overdue', '[]')) > 0 THEN
      SELECT string_agg('• ' || to_char(CASE WHEN (x->>'allDay')::boolean THEN (x->>'dueAt')::timestamptz AT TIME ZONE 'UTC' ELSE (x->>'dueAt')::timestamptz AT TIME ZONE v_tz END, 'Dy DD Mon')
                        || ' · ' || (x->>'title') || CASE (x->>'priority')::int WHEN 3 THEN ' 🔴' WHEN 2 THEN ' 🟠' WHEN 1 THEN ' 🔵' ELSE '' END, E'\n')
        INTO v_titles FROM (SELECT x FROM jsonb_array_elements(v->'sections'->'overdue') x LIMIT 6) y;
      n := n + familychat.jarvis_alert(p_user, 'overdue', 'overdue:' || v_today,
        '⚠️ Overdue (' || jsonb_array_length(v->'sections'->'overdue') || E')\n' || v_titles ||
        CASE WHEN jsonb_array_length(v->'sections'->'overdue') > 6 THEN E'\n• … and ' || (jsonb_array_length(v->'sections'->'overdue') - 6) || ' more' ELSE '' END ||
        E'\n\nApprove moves them all to tomorrow.', 'clear_overdue', '{"to":"tomorrow"}')::int;
    END IF;
  END IF;

  -- 3. someone finished a task I gave them
  IF 'assigned_done' = ANY (v_kinds) THEN
    FOR t IN SELECT k.title, k.id, k."doneAt", split_part(u.name, ' ', 1) who FROM "Task" k JOIN "User" u ON u.id = coalesce(k."doneBy", k."assigneeId")
             WHERE k."createdBy" = p_user AND k."assigneeId" IS NOT NULL AND k."assigneeId" <> p_user
               AND k."doneAt" > now() - interval '30 minutes' LOOP
      n := n + familychat.jarvis_alert(p_user, 'assigned_done', 'done:' || t.id || ':' || t."doneAt", '✅ Done by ' || t.who || E'\n• ' || t.title)::int;
    END LOOP;
  END IF;

  -- 4. birthdays in the next 3 days (calendar events called "...birthday..." and birthdays in my memories), from 9am
  IF 'birthday' = ANY (v_kinds) AND v_local::time >= '09:00' THEN
    BEGIN v_ev := coalesce(public.fc_cal_list((v_today::timestamp AT TIME ZONE v_tz), ((v_today + 4)::timestamp AT TIME ZONE v_tz))->'events', '[]');
    EXCEPTION WHEN OTHERS THEN v_ev := '[]'; END;
    FOR e IN SELECT x FROM jsonb_array_elements(v_ev) x WHERE x->>'title' ~* 'birthday|bday|verjaar' LOOP
      v_d := CASE WHEN (e->>'allDay')::boolean THEN ((e->>'startsAt')::timestamptz AT TIME ZONE 'UTC')::date ELSE ((e->>'startsAt')::timestamptz AT TIME ZONE v_tz)::date END;
      IF v_d >= v_today THEN
        n := n + familychat.jarvis_alert(p_user, 'birthday', 'bday:' || (e->>'title') || ':' || v_d,
          '🎂 Birthday ' || CASE v_d - v_today WHEN 0 THEN 'today' WHEN 1 THEN 'tomorrow' ELSE to_char(v_d, 'FMDay') END || E'\n• ' || to_char(v_d, 'Dy DD Mon') || ' · ' || (e->>'title') ||
          CASE WHEN v_d > v_today THEN E'\n\nApprove adds a gift / card task for ' || CASE v_d - v_today WHEN 1 THEN 'today' ELSE to_char(v_d - 1, 'FMDay') END || '.' ELSE '' END,
          CASE WHEN v_d > v_today THEN 'create_task' END,
          CASE WHEN v_d > v_today THEN jsonb_build_object('title', 'Gift / card: ' || (e->>'title'), 'due_at', to_char(v_d - 1, 'YYYY-MM-DD'), 'priority', 'medium') END)::int;
      END IF;
    END LOOP;
    FOR t IN SELECT id, fact, familychat.jarvis_memory_birthday(fact, v_today) d FROM "JarvisMemory" WHERE "userId" = p_user LOOP
      IF t.d IS NOT NULL AND t.d - v_today BETWEEN 0 AND 3 THEN
        n := n + familychat.jarvis_alert(p_user, 'birthday', 'bdaym:' || t.id || ':' || t.d,
          '🎂 Birthday ' || CASE t.d - v_today WHEN 0 THEN 'today' WHEN 1 THEN 'tomorrow' ELSE to_char(t.d, 'FMDay') END || E'\n• ' || to_char(t.d, 'Dy DD Mon') || ' · ' || t.fact ||
          CASE WHEN t.d > v_today THEN E'\n\nApprove adds a gift / card task for ' || CASE t.d - v_today WHEN 1 THEN 'today' ELSE to_char(t.d - 1, 'FMDay') END || '.' ELSE '' END,
          CASE WHEN t.d > v_today THEN 'create_task' END,
          CASE WHEN t.d > v_today THEN jsonb_build_object('title', 'Gift / card: ' || left(t.fact, 80), 'due_at', to_char(t.d - 1, 'YYYY-MM-DD'), 'priority', 'medium') END)::int;
      END IF;
    END LOOP;
  END IF;

  -- 5. 4pm: the family plans meals but tomorrow has no dinner
  IF 'no_dinner' = ANY (v_kinds) AND v_local::time >= '16:00' AND to_regclass('familychat."MealPlan"') IS NOT NULL AND familychat.jarvis_level(p_user) IN ('adult', 'owner') THEN
    IF EXISTS (SELECT 1 FROM "MealPlan" WHERE day BETWEEN v_today - 14 AND v_today + 14)
       AND NOT EXISTS (SELECT 1 FROM "MealPlan" WHERE day = v_tom AND slot = 'dinner') THEN
      n := n + familychat.jarvis_alert(p_user, 'no_dinner', 'dinner:' || v_tom,
        E'🍽 Dinner tomorrow\n• Nothing planned yet\n\nSay “pick a dinner for tomorrow” and I''ll choose one, or plan it in Cookbook → This week.')::int;
    END IF;
  END IF;

  -- 6. budget categories past 90% / 100% this month
  IF 'budget' = ANY (v_kinds) THEN
    BEGIN
      FOR b IN SELECT * FROM jsonb_array_elements(public.fc_fin_list_budgets()) LOOP
        m := public.fc_fin_month(b->>'id', extract(year FROM v_today)::int, extract(month FROM v_today)::int);
        FOR c IN SELECT * FROM jsonb_array_elements(coalesce(m->'categories', '[]')) LOOP
          CONTINUE WHEN c->>'limitCents' IS NULL OR (c->>'limitCents')::numeric <= 0 OR lower(coalesce(c->>'kind', 'expense')) = 'income';
          pct := 100.0 * coalesce((c->>'spentCents')::numeric, 0) / (c->>'limitCents')::numeric;
          CONTINUE WHEN pct < 90;
          n := n + familychat.jarvis_alert(p_user, 'budget', 'budget:' || (b->>'id') || ':' || (c->>'name') || ':' || to_char(v_today, 'YYYY-MM') || ':' || CASE WHEN pct >= 100 THEN '100' ELSE '90' END,
            CASE WHEN pct >= 100 THEN '💰 Over budget' ELSE '💰 Budget ' || floor(pct) || '% used' END || E'\n• ' || (c->>'name') || ' · ' ||
            to_char((c->>'spentCents')::numeric / 100, 'FM999G990D00') || ' of ' || to_char((c->>'limitCents')::numeric / 100, 'FM999G990D00') ||
            ' ' || coalesce(b->>'currency', '') || CASE WHEN jsonb_array_length(public.fc_fin_list_budgets()) > 1 THEN ' (' || (b->>'name') || ')' ELSE '' END ||
            E'\n\n' || to_char(v_today, 'FMMonth') || ' has ' || ((date_trunc('month', v_today) + interval '1 month')::date - v_today) || ' days to go.')::int;
        END LOOP;
      END LOOP;
    EXCEPTION WHEN OTHERS THEN NULL;     -- no money set up: skip
    END;
  END IF;

  -- 7. evening preview of tomorrow (doesn't count toward the daily limit; skipped when tomorrow is empty)
  IF 'evening' = ANY (v_kinds) AND v_local::time >= s."eveningTime" AND v_local::time < s."eveningTime" + interval '2 hours' THEN
    v_lines := ARRAY['🌙 Tomorrow, ' || to_char(v_tom, 'FMDay FMDD FMMonth')];
    BEGIN v_ev := coalesce(public.fc_cal_list((v_tom::timestamp AT TIME ZONE v_tz), ((v_tom + 1)::timestamp AT TIME ZONE v_tz))->'events', '[]'); EXCEPTION WHEN OTHERS THEN v_ev := '[]'; END;
    IF jsonb_array_length(v_ev) > 0 THEN
      v_lines := v_lines || E'\n📅 Calendar'::text;
      FOR e IN SELECT * FROM jsonb_array_elements(v_ev) LIMIT 8 LOOP
        v_lines := v_lines || ('• ' || CASE WHEN (e->>'allDay')::boolean THEN 'All day' ELSE to_char((e->>'startsAt')::timestamptz AT TIME ZONE v_tz, 'HH24:MI') END || ' · ' || coalesce(e->>'title', ''));
      END LOOP;
    END IF;
    BEGIN v := public.fc_tasks_view('mine', NULL, NULL); EXCEPTION WHEN OTHERS THEN v := '{}'; END;
    IF jsonb_array_length(coalesce(v->'sections'->'tomorrow', '[]')) > 0 THEN
      v_lines := v_lines || (E'\n✅ Tasks (' || jsonb_array_length(v->'sections'->'tomorrow') || ')');
      FOR e IN SELECT x FROM jsonb_array_elements(v->'sections'->'tomorrow') x
               ORDER BY (x->>'allDay')::boolean, CASE WHEN NOT (x->>'allDay')::boolean THEN (x->>'dueAt')::timestamptz END, (x->>'priority')::int DESC LIMIT 8 LOOP
        v_lines := v_lines || ('• ' || CASE WHEN (e->>'allDay')::boolean THEN 'All day' ELSE to_char((e->>'dueAt')::timestamptz AT TIME ZONE v_tz, 'HH24:MI') END || ' · ' || (e->>'title')
          || CASE (e->>'priority')::int WHEN 3 THEN ' 🔴' WHEN 2 THEN ' 🟠' WHEN 1 THEN ' 🔵' ELSE '' END);
      END LOOP;
    END IF;
    IF to_regclass('familychat."MealPlan"') IS NOT NULL THEN
      FOR e IN EXECUTE $m$SELECT familychat.meal_json(m) FROM familychat."MealPlan" m WHERE m.day = $1 AND m.slot = 'dinner' ORDER BY m."createdAt"$m$ USING v_tom LOOP
        v_lines := v_lines || (E'\n🍽 Dinner · ' || (e->>'title') || coalesce(' (' || familychat.jarvis_fmt_min((e->>'totalMin')::int) || ')', ''));
      END LOOP;
    END IF;
    IF array_length(v_lines, 1) > 1 THEN
      n := n + familychat.jarvis_alert(p_user, 'evening', 'evening:' || v_tom, array_to_string(v_lines, E'\n'))::int;
    END IF;
  END IF;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION familychat.jarvis_send_alerts() RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN SELECT s."userId" FROM "JarvisSettings" s JOIN "User" u ON u.id = s."userId"
           WHERE s.alerts AND s.enabled AND u."isActive" AND NOT coalesce(u."isChild", false) LOOP     -- kids: none (for now)
    BEGIN n := n + familychat.jarvis_alerts_for(r."userId");
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'jarvis alerts for %: %', r."userId", SQLERRM;    -- one person's problem doesn't stop the rest
    END;
  END LOOP;
  DELETE FROM "JarvisAlertLog" WHERE "createdAt" < now() - interval '60 days';
  RETURN n;
END $$;

-- ---------- settings (Settings → Jarvis) ----------
CREATE OR REPLACE FUNCTION public.fc_jarvis_alert_settings() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE s "JarvisSettings"; v_me text := auth.uid()::text;
BEGIN
  PERFORM familychat.fc_require_active();
  SELECT * INTO s FROM "JarvisSettings" WHERE "userId" = v_me;
  RETURN jsonb_build_object('alerts', coalesce(s.alerts, false),
    'kinds', to_jsonb(coalesce(s."alertKinds", ARRAY['task_soon','overdue','assigned_done','birthday','no_dinner','budget','evening'])),
    'quietFrom', to_char(coalesce(s."quietFrom", '21:30'), 'HH24:MI'), 'quietTo', to_char(coalesce(s."quietTo", '07:00'), 'HH24:MI'),
    'eveningTime', to_char(coalesce(s."eveningTime", '20:00'), 'HH24:MI'),
    'child', coalesce((SELECT "isChild" FROM "User" WHERE id = v_me), false),
    'today', (SELECT count(*) FROM "JarvisAlertLog" WHERE "userId" = v_me AND sent AND kind <> 'evening'
              AND ("createdAt" AT TIME ZONE familychat.task_tz(v_me))::date = (now() AT TIME ZONE familychat.task_tz(v_me))::date));
END $$;

CREATE OR REPLACE FUNCTION public.fc_jarvis_save_alert_settings(p_alerts boolean, p_kinds text[], p_quiet_from text, p_quiet_to text, p_evening text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text;
BEGIN
  PERFORM familychat.fc_require_active();
  IF coalesce(p_quiet_from, '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR coalesce(p_quiet_to, '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     OR coalesce(p_evening, '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'Times must be HH:MM'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(coalesce(p_kinds, '{}')) k WHERE k NOT IN ('task_soon','overdue','assigned_done','birthday','no_dinner','budget','evening')) THEN
    RAISE EXCEPTION 'Unknown alert type'; END IF;
  INSERT INTO "JarvisSettings" ("userId", alerts, "alertKinds", "quietFrom", "quietTo", "eveningTime", "updatedAt")
  VALUES (v_me, p_alerts, coalesce(p_kinds, '{}'), p_quiet_from::time, p_quiet_to::time, p_evening::time, now())
  ON CONFLICT ("userId") DO UPDATE SET alerts = EXCLUDED.alerts, "alertKinds" = EXCLUDED."alertKinds", "quietFrom" = EXCLUDED."quietFrom",
    "quietTo" = EXCLUDED."quietTo", "eveningTime" = EXCLUDED."eveningTime", "updatedAt" = now();
  RETURN public.fc_jarvis_alert_settings();
END $$;

REVOKE ALL ON FUNCTION familychat.jarvis_alert(text, text, text, text, text, jsonb), familychat.jarvis_alerts_for(text, boolean), familychat.jarvis_send_alerts(),
  familychat.jarvis_memory_birthday(text, date), familychat.jarvis_fmt_min(int) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fc_jarvis_alert_settings(), public.fc_jarvis_save_alert_settings(boolean, text[], text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fc_jarvis_alert_settings(), public.fc_jarvis_save_alert_settings(boolean, text[], text, text, text) TO authenticated;

SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'jarvis-alerts';
SELECT cron.schedule('jarvis-alerts', '*/5 * * * *', $$SELECT familychat.jarvis_send_alerts();$$);
