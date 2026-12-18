-- Jarvis checks in during the working day. Plain rules, no AI, so free. Needs jarvis-alerts.sql. Safe to re-run.
--   meeting_prep   ~30 min before a timed event, with related open tasks and waiting-on items
--   meeting_after  just after it ends: asks for the actions
--   due_today      2pm, only if something due today is still open
--   wrap_up        5pm: what got done and what is still open
-- Weekdays only, respects the person's alert switch, quiet hours and per-kind toggles. Kids never.

CREATE OR REPLACE FUNCTION familychat.jarvis_checkin_ok(p_user text, p_kind text, p_now timestamptz DEFAULT now()) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
  SELECT EXISTS (
    SELECT 1 FROM "JarvisSettings" s JOIN "User" u ON u.id = s."userId"
    CROSS JOIN LATERAL (SELECT p_now AT TIME ZONE familychat.task_tz(p_user) AS t) l
    WHERE s."userId" = p_user AND s.alerts AND s.enabled AND u."isActive" AND NOT coalesce(u."isChild", false)
      AND p_kind = ANY (s."alertKinds") AND extract(isodow FROM l.t) < 6
      AND NOT (CASE WHEN s."quietFrom" > s."quietTo" THEN l.t::time >= s."quietFrom" OR l.t::time < s."quietTo"
                    ELSE l.t::time >= s."quietFrom" AND l.t::time < s."quietTo" END))
$$;

-- prep before and follow-up after ONE event (used for the FamilyChat calendar and for Google Calendar)
CREATE OR REPLACE FUNCTION familychat.jarvis_meeting_alert(p_user text, p_title text, p_start timestamptz, p_end timestamptz, p_now timestamptz DEFAULT now())
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE v_tz text := familychat.task_tz(p_user); v_title text := left(btrim(coalesce(p_title, '')), 120); v_key text; v_words text[]; v_tasks text; v_wait text; n int := 0;
BEGIN
  IF v_title = '' OR p_start IS NULL THEN RETURN 0; END IF;
  v_key := lower(v_title) || ':' || extract(epoch FROM p_start)::bigint;

  IF p_start BETWEEN p_now + interval '20 minutes' AND p_now + interval '35 minutes'
     AND (p_start AT TIME ZONE v_tz)::time BETWEEN '08:00' AND '18:00' AND familychat.jarvis_checkin_ok(p_user, 'meeting_prep', p_now) THEN
    SELECT array_agg(w) INTO v_words FROM regexp_split_to_table(lower(v_title), '[^a-z0-9]+') w
     WHERE length(w) >= 4 AND w <> ALL (ARRAY['meeting','call','with','sync','weekly','daily','monthly','review','team','chat','from','about','follow','discussion','catch','catchup']);
    IF v_words IS NOT NULL THEN
      SELECT string_agg('• ' || title, E'\n') INTO v_tasks FROM (
        SELECT k.title FROM "Task" k WHERE k."doneAt" IS NULL AND (k."assigneeId" = p_user OR (k."assigneeId" IS NULL AND k."createdBy" = p_user))
           AND EXISTS (SELECT 1 FROM unnest(v_words) w WHERE lower(k.title) ~ ('\m' || w)) ORDER BY k."dueAt" NULLS LAST LIMIT 3) a;
      SELECT string_agg('• ' || line, E'\n') INTO v_wait FROM (
        SELECT q.who || ' · ' || q.topic AS line FROM "JarvisWaiting" q WHERE q."userId" = p_user AND q.status = 'open'
           AND EXISTS (SELECT 1 FROM unnest(v_words) w WHERE lower(q.who || ' ' || q.topic) ~ ('\m' || w)) LIMIT 3) b;
    END IF;
    n := n + familychat.jarvis_alert(p_user, 'meeting_prep', 'prep:' || v_key,
      '📅 ' || v_title || ' at ' || to_char(p_start AT TIME ZONE v_tz, 'HH24:MI') ||
      coalesce(E'\n\nRelated tasks\n' || v_tasks, '') || coalesce(E'\n\nStill waiting on\n' || v_wait, ''))::int;
  END IF;

  IF p_end IS NOT NULL AND p_end - p_start >= interval '15 minutes' AND p_end BETWEEN p_now - interval '20 minutes' AND p_now - interval '4 minutes'
     AND (p_end AT TIME ZONE v_tz)::time BETWEEN '08:00' AND '19:00' AND familychat.jarvis_checkin_ok(p_user, 'meeting_after', p_now) THEN
    n := n + familychat.jarvis_alert(p_user, 'meeting_after', 'after:' || v_key,
      '📝 “' || v_title || E'” has finished.\n\nAny actions? Type them or paste your notes and I''ll turn them into tasks.')::int;
  END IF;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION familychat.jarvis_checkins(p_user text, p_now timestamptz DEFAULT now()) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE v_tz text := familychat.task_tz(p_user); v_local timestamp := p_now AT TIME ZONE familychat.task_tz(p_user); v_today date;
        n int := 0; e jsonb; v_ev jsonb; v_lines text; v_open int; v_done int;
BEGIN
  v_today := v_local::date;
  PERFORM set_config('request.jwt.claim.sub', p_user, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);

  BEGIN v_ev := coalesce(public.fc_cal_list(p_now - interval '12 hours', p_now + interval '1 hour')->'events', '[]'); EXCEPTION WHEN OTHERS THEN v_ev := '[]'; END;
  FOR e IN SELECT x FROM jsonb_array_elements(v_ev) x WHERE NOT coalesce((x->>'allDay')::boolean, false) LOOP
    n := n + familychat.jarvis_meeting_alert(p_user, e->>'title', (e->>'startsAt')::timestamptz, (e->>'endsAt')::timestamptz, p_now);
  END LOOP;

  -- my open tasks due today or earlier (all-day dates are stored as UTC midnight)
  IF v_local::time >= '14:00' AND v_local::time < '16:00' AND familychat.jarvis_checkin_ok(p_user, 'due_today', p_now) THEN
    SELECT count(*), string_agg('• ' || title, E'\n') FILTER (WHERE rn <= 6) INTO v_open, v_lines FROM (
      SELECT k.title, row_number() OVER (ORDER BY k.priority DESC, k."dueAt") rn FROM "Task" k
      WHERE k."doneAt" IS NULL AND (k."assigneeId" = p_user OR (k."assigneeId" IS NULL AND k."createdBy" = p_user))
        AND (k."dueAt" AT TIME ZONE CASE WHEN k."allDay" THEN 'UTC' ELSE v_tz END)::date = v_today) a;
    IF v_open > 0 THEN
      n := n + familychat.jarvis_alert(p_user, 'due_today', 'due:' || v_today,
        '⏳ Still open today (' || v_open || E')\n' || v_lines || CASE WHEN v_open > 6 THEN E'\n• … and ' || (v_open - 6) || ' more' ELSE '' END)::int;
    END IF;
  END IF;

  IF v_local::time >= '17:00' AND v_local::time < '19:00' AND familychat.jarvis_checkin_ok(p_user, 'wrap_up', p_now) THEN
    SELECT count(*) INTO v_done FROM "Task" k WHERE k."doneBy" = p_user AND (k."doneAt" AT TIME ZONE v_tz)::date = v_today;
    SELECT count(*), string_agg('• ' || title, E'\n') FILTER (WHERE rn <= 6) INTO v_open, v_lines FROM (
      SELECT k.title, row_number() OVER (ORDER BY k.priority DESC, k."dueAt") rn FROM "Task" k
      WHERE k."doneAt" IS NULL AND (k."assigneeId" = p_user OR (k."assigneeId" IS NULL AND k."createdBy" = p_user))
        AND (k."dueAt" AT TIME ZONE CASE WHEN k."allDay" THEN 'UTC' ELSE v_tz END)::date <= v_today) a;
    IF v_open > 0 OR v_done > 0 THEN
      n := n + familychat.jarvis_alert(p_user, 'wrap_up', 'wrap:' || v_today,
        '🏁 Day wrap-up: ' || v_done || ' done, ' || v_open || ' still open' ||
        CASE WHEN v_open > 0 THEN E'\n' || v_lines || CASE WHEN v_open > 6 THEN E'\n• … and ' || (v_open - 6) || ' more' ELSE '' END ||
             E'\n\nReply “move them to tomorrow” and I will.' ELSE E'\n\nAll clear. Nice work.' END)::int;
    END IF;
  END IF;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION familychat.jarvis_checkin_ok(text, text, timestamptz), familychat.jarvis_meeting_alert(text, text, timestamptz, timestamptz, timestamptz),
  familychat.jarvis_checkins(text, timestamptz) FROM PUBLIC, anon, authenticated;

-- plug into the existing alert run, allow the new switches, and raise the daily limit from 5 to 10 (the wrap-up doesn't count)
DO $patch$
DECLARE d text; v_first boolean;
BEGIN
  d := pg_get_functiondef('familychat.jarvis_alerts_for(text,boolean)'::regprocedure);
  IF position('jarvis_checkins' IN d) = 0 THEN
    IF d !~ 'RETURN n;\s*END' THEN RAISE EXCEPTION 'jarvis_alerts_for is not the expected version'; END IF;
    EXECUTE regexp_replace(d, 'RETURN n;(\s*END)', E'n := n + familychat.jarvis_checkins(p_user);\n  RETURN n;\\1');
  END IF;
  d := pg_get_functiondef('familychat.jarvis_alert(text,text,text,text,text,jsonb)'::regprocedure);
  IF position('wrap_up' IN d) = 0 THEN
    IF position('NOT IN (''evening'', ''mail'')' IN d) = 0 OR position('v_today >= 5' IN d) = 0 THEN RAISE EXCEPTION 'jarvis_alert is not the expected version'; END IF;
    d := replace(d, 'NOT IN (''evening'', ''mail'')', 'NOT IN (''evening'', ''mail'', ''wrap_up'')');
    d := replace(d, 'v_today >= 5', 'v_today >= 10');
    EXECUTE d;
  END IF;
  SELECT position('meeting_prep' IN column_default) = 0 INTO v_first FROM information_schema.columns
   WHERE table_schema = 'familychat' AND table_name = 'JarvisSettings' AND column_name = 'alertKinds';
  FOREACH d IN ARRAY ARRAY[pg_get_functiondef('public.fc_jarvis_alert_settings()'::regprocedure),
                           pg_get_functiondef('public.fc_jarvis_save_alert_settings(boolean,text[],text,text,text)'::regprocedure)] LOOP
    IF position('meeting_prep' IN d) = 0 THEN
      EXECUTE replace(d, '''budget'',''evening''', '''budget'',''evening'',''meeting_prep'',''meeting_after'',''due_today'',''wrap_up''');
    END IF;
  END LOOP;
  IF v_first THEN      -- only the first time, so a switch someone turns off later stays off
    UPDATE familychat."JarvisSettings" SET "alertKinds" = "alertKinds" || ARRAY['meeting_prep','meeting_after','due_today','wrap_up'];
    ALTER TABLE familychat."JarvisSettings" ALTER COLUMN "alertKinds" SET DEFAULT
      ARRAY['task_soon','overdue','assigned_done','birthday','no_dinner','budget','evening','meeting_prep','meeting_after','due_today','wrap_up'];
  END IF;
END $patch$;
