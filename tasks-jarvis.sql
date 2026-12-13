-- Tasks 2.0 phase 3: Jarvis as the task super-power. Needs tasks2.sql and jarvis.sql. Safe to re-run.
--   * morning brief (7:30) built on the Today view: overdue, today with times/priority, tomorrow, reminders; kids skipped
--   * one-tap clean-up: move all my overdue tasks to today (app button and Jarvis tool)
--   * nudge: send the assignee a Jarvis message about a task
--   * Jarvis tools: create_task (time, reminders, priority, repeat, checklist, who), update_task (anything, done, snooze),
--     list_tasks (grouped like the app), clear_overdue, nudge_task

ALTER TABLE familychat."JarvisSettings" ALTER COLUMN "briefTime" SET DEFAULT '07:30';
UPDATE familychat."JarvisSettings" SET "briefTime" = '07:30' WHERE "briefTime" = '07:00';
ALTER TABLE familychat."Task" ADD COLUMN IF NOT EXISTS "nudgedAt" timestamptz;

-- ---------- overdue clean-up ----------
-- move my open overdue tasks (mine = assigned to me, or unassigned and created by me) to today, keeping their time of day
CREATE OR REPLACE FUNCTION public.fc_tasks_clear_overdue(p_to text DEFAULT 'today') RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_tz text := familychat.task_tz(auth.uid()::text); v_day date; n int;
BEGIN
  PERFORM familychat.fc_require_active();
  v_day := (now() AT TIME ZONE v_tz)::date + CASE WHEN p_to = 'tomorrow' THEN 1 ELSE 0 END;
  WITH moved AS (
    -- keep the time of day; if that time has already gone by today, it becomes an all-day task for today
    UPDATE "Task" t SET "dueAt" = CASE WHEN t."allDay" OR (v_day + (t."dueAt" AT TIME ZONE v_tz)::time) AT TIME ZONE v_tz <= now()
                                       THEN v_day::timestamp AT TIME ZONE 'UTC'
                                       ELSE (v_day + (t."dueAt" AT TIME ZONE v_tz)::time) AT TIME ZONE v_tz END,
                        "allDay" = t."allDay" OR (v_day + (t."dueAt" AT TIME ZONE v_tz)::time) AT TIME ZONE v_tz <= now(),
                        "updatedAt" = now()
    FROM "TaskList" l
    WHERE l.id = t."listId" AND (l.scope = 'FAMILY' OR l."ownerId" = v_me) AND t."doneAt" IS NULL AND t."dueAt" IS NOT NULL
      AND (t."assigneeId" = v_me OR (t."assigneeId" IS NULL AND (t."createdBy" = v_me OR l."ownerId" = v_me)))
      AND CASE WHEN t."allDay" THEN (t."dueAt" AT TIME ZONE 'UTC')::date < (now() AT TIME ZONE v_tz)::date ELSE t."dueAt" < now() END
    RETURNING 1)
  SELECT count(*) INTO n FROM moved;
  RETURN jsonb_build_object('moved', n, 'to', v_day);
END $$;

-- ---------- nudge ----------
CREATE OR REPLACE FUNCTION public.fc_task_nudge(p_id text, p_note text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; t "Task"; v_from text; v_tz text; v_when text;
BEGIN
  PERFORM familychat.fc_require_active();
  SELECT k.* INTO t FROM "Task" k JOIN "TaskList" l ON l.id = k."listId" WHERE k.id = p_id AND (l.scope = 'FAMILY' OR l."ownerId" = v_me);
  IF NOT FOUND THEN RAISE EXCEPTION 'Task not found'; END IF;
  IF t."assigneeId" IS NULL OR t."assigneeId" = v_me THEN RAISE EXCEPTION 'Assign the task to someone first'; END IF;
  IF t."doneAt" IS NOT NULL THEN RAISE EXCEPTION 'That task is already done'; END IF;
  IF t."nudgedAt" > now() - interval '1 hour' THEN RAISE EXCEPTION 'Already nudged in the last hour'; END IF;
  SELECT split_part(name, ' ', 1) INTO v_from FROM "User" WHERE id = v_me;
  v_tz := familychat.task_tz(t."assigneeId");
  v_when := CASE WHEN t."dueAt" IS NULL THEN ''
                 WHEN t."allDay" THEN ' (due ' || to_char(t."dueAt" AT TIME ZONE 'UTC', 'Dy DD Mon') || ')'
                 ELSE ' (due ' || to_char(t."dueAt" AT TIME ZONE v_tz, 'Dy DD Mon HH24:MI') || ')' END;
  UPDATE "Task" SET "nudgedAt" = now() WHERE id = p_id;
  PERFORM familychat.jarvis_post(familychat.jarvis_dm(t."assigneeId"),
    '👋 ' || v_from || ' is reminding you: ' || t.title || v_when || coalesce(E'\n“' || left(nullif(btrim(p_note), ''), 300) || '”', '')
    || E'\nTick it off in Planner → Tasks when it''s done.');
  RETURN jsonb_build_object('nudged', true);
END $$;

-- ---------- the morning brief ----------
-- motivational quotes for the morning brief: one per day, same for everyone, cycles through the list
CREATE OR REPLACE FUNCTION familychat.jarvis_quote(p_day date) RETURNS text LANGUAGE sql IMMUTABLE AS $q$
  SELECT q[1 + (p_day - date '2026-01-01') % array_length(q, 1)] FROM (SELECT ARRAY[
    '“The secret of getting ahead is getting started.” — Mark Twain',
    '“It always seems impossible until it’s done.” — Nelson Mandela',
    '“Well done is better than well said.” — Benjamin Franklin',
    '“You miss 100% of the shots you don’t take.” — Wayne Gretzky',
    '“Whether you think you can, or you think you can’t — you’re right.” — Henry Ford',
    '“The best way out is always through.” — Robert Frost',
    '“Do what you can, with what you have, where you are.” — Theodore Roosevelt',
    '“Action is the foundational key to all success.” — Pablo Picasso',
    '“Quality is not an act, it is a habit.” — Aristotle',
    '“It does not matter how slowly you go as long as you do not stop.” — Confucius',
    '“Energy and persistence conquer all things.” — Benjamin Franklin',
    '“Nothing will work unless you do.” — Maya Angelou',
    '“Simplicity is the ultimate sophistication.” — Leonardo da Vinci',
    '“Small deeds done are better than great deeds planned.” — Peter Marshall',
    '“Begin, be bold, and venture to be wise.” — Horace',
    '“The future depends on what you do today.” — Mahatma Gandhi',
    '“If you are going through hell, keep going.” — Winston Churchill',
    '“Discipline is the bridge between goals and accomplishment.” — Jim Rohn',
    '“Either you run the day or the day runs you.” — Jim Rohn',
    '“What you do today can improve all your tomorrows.” — Ralph Marston',
    '“Focus on being productive instead of busy.” — Tim Ferriss',
    '“The man who moves a mountain begins by carrying away small stones.” — Confucius',
    '“Done is better than perfect.” — Sheryl Sandberg',
    '“Courage is grace under pressure.” — Ernest Hemingway',
    '“Act as if what you do makes a difference. It does.” — William James',
    '“Great things are done by a series of small things brought together.” — Vincent van Gogh',
    '“The way to get started is to quit talking and begin doing.” — Walt Disney',
    '“He who has a why to live can bear almost any how.” — Friedrich Nietzsche',
    '“Opportunity is missed by most people because it is dressed in overalls and looks like work.” — Thomas Edison',
    '“Keep your face always toward the sunshine, and shadows will fall behind you.” — Walt Whitman',
    '“With the new day comes new strength and new thoughts.” — Eleanor Roosevelt',
    '“Do the hard jobs first. The easy jobs will take care of themselves.” — Dale Carnegie'
  ] q) x
$q$;

CREATE OR REPLACE FUNCTION familychat.jarvis_brief_text(p_user text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE v_tz text := familychat.task_tz(p_user); v_from timestamptz; v_to timestamptz; v_ev jsonb; v_view jsonb; v_sec text[] := '{}';
        e jsonb; v_name text; n int; v_rem int := 0; v_nev int := 0; v_ntoday int := 0; v_nover int := 0; v_ntom int := 0; v_head text; v_bits text[] := '{}';
BEGIN
  SELECT split_part(name, ' ', 1) INTO v_name FROM "User" WHERE id = p_user;
  v_from := (date_trunc('day', now() AT TIME ZONE v_tz)) AT TIME ZONE v_tz;
  v_to := v_from + interval '1 day';
  PERFORM set_config('request.jwt.claim.sub', p_user, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  -- Fixed layout (the phone app draws it as a card; other apps show it as readable text):
  --   ☀️ Good morning NAME / Weekday D Month · N events · N tasks · N overdue / 💬 quote
  --   then one block per section, each starting "ICON Title · COUNT" followed by "• TIME · Title" lines.
  BEGIN v_ev := coalesce(public.fc_cal_list(v_from, v_to)->'events', '[]'); EXCEPTION WHEN OTHERS THEN v_ev := '[]'; END;
  BEGIN v_view := public.fc_tasks_view('mine', NULL, NULL); EXCEPTION WHEN OTHERS THEN v_view := '{}'; END;
  v_nev := jsonb_array_length(v_ev);
  v_ntoday := jsonb_array_length(coalesce(v_view->'sections'->'today', '[]'));
  v_nover := jsonb_array_length(coalesce(v_view->'sections'->'overdue', '[]'));
  v_ntom := jsonb_array_length(coalesce(v_view->'sections'->'tomorrow', '[]'));

  IF v_nev > 0 THEN
    v_sec := v_sec || (E'\n📅 Schedule · ' || v_nev);
    FOR e IN SELECT * FROM jsonb_array_elements(v_ev) LIMIT 8 LOOP
      v_sec := v_sec || ('• ' || CASE WHEN (e->>'allDay')::boolean THEN 'All day' ELSE to_char((e->>'startsAt')::timestamptz AT TIME ZONE v_tz, 'HH24:MI') END || ' · ' || coalesce(e->>'title', ''));
    END LOOP;
    IF v_nev > 8 THEN v_sec := v_sec || ('+ ' || (v_nev - 8) || ' more in Planner'); END IF;
  END IF;

  IF v_ntoday > 0 THEN
    v_sec := v_sec || (E'\n✅ To do · ' || v_ntoday);
    FOR e IN SELECT x FROM jsonb_array_elements(v_view->'sections'->'today') x
             ORDER BY (x->>'allDay')::boolean, CASE WHEN NOT (x->>'allDay')::boolean THEN (x->>'dueAt')::timestamptz END, (x->>'priority')::int DESC LIMIT 10 LOOP
      v_sec := v_sec || ('• ' || CASE WHEN (e->>'allDay')::boolean THEN 'Today' ELSE to_char((e->>'dueAt')::timestamptz AT TIME ZONE v_tz, 'HH24:MI') END
        || ' · ' || (e->>'title')
        || CASE (e->>'priority')::int WHEN 3 THEN ' 🔴' WHEN 2 THEN ' 🟠' WHEN 1 THEN ' 🔵' ELSE '' END
        || CASE WHEN e->>'assigneeId' IS NOT NULL AND e->>'assigneeId' <> p_user THEN ' → ' || coalesce(e->>'assigneeName', '') ELSE '' END);
    END LOOP;
    IF v_ntoday > 10 THEN v_sec := v_sec || ('+ ' || (v_ntoday - 10) || ' more in Planner'); END IF;
  END IF;

  IF v_nover > 0 THEN
    v_sec := v_sec || (E'\n⚠️ Overdue · ' || v_nover);
    FOR e IN SELECT * FROM jsonb_array_elements(v_view->'sections'->'overdue') LIMIT 6 LOOP
      v_sec := v_sec || ('• ' || to_char(CASE WHEN (e->>'allDay')::boolean THEN (e->>'dueAt')::timestamptz AT TIME ZONE 'UTC' ELSE (e->>'dueAt')::timestamptz AT TIME ZONE v_tz END, 'Dy DD Mon')
        || ' · ' || (e->>'title') || CASE (e->>'priority')::int WHEN 3 THEN ' 🔴' WHEN 2 THEN ' 🟠' WHEN 1 THEN ' 🔵' ELSE '' END);
    END LOOP;
    IF v_nover > 6 THEN v_sec := v_sec || ('+ ' || (v_nover - 6) || ' more'); END IF;
    v_sec := v_sec || 'Tip: Planner → Tasks → “Move all to today”, or ask me to sort them.'::text;
  END IF;

  FOR e IN SELECT jsonb_build_object('text', text, 'dueAt', "dueAt") FROM "JarvisReminder" WHERE "userId" = p_user AND "sentAt" IS NULL AND "dueAt" < v_to ORDER BY "dueAt" LOOP
    v_rem := v_rem + 1;
    IF v_rem = 1 THEN v_sec := v_sec || E'\n⏰ Reminders'::text; END IF;
    v_sec := v_sec || ('• ' || to_char((e->>'dueAt')::timestamptz AT TIME ZONE v_tz, 'HH24:MI') || ' · ' || (e->>'text'));
  END LOOP;

  -- tonight's dinner from the meal plan (meal-plan.sql)
  IF to_regclass('familychat."MealPlan"') IS NOT NULL THEN
    FOR e IN EXECUTE $m$SELECT familychat.meal_json(m) FROM familychat."MealPlan" m WHERE m.day = $1 AND m.slot = 'dinner' ORDER BY m."createdAt"$m$
             USING (now() AT TIME ZONE v_tz)::date LOOP
      v_sec := v_sec || (E'\n🍽 Tonight'::text) || ('• ' || (e->>'title') || coalesce(' · ' || CASE WHEN (e->>'totalMin')::int >= 60
        THEN ((e->>'totalMin')::int / 60) || ' h' || CASE WHEN (e->>'totalMin')::int % 60 > 0 THEN ' ' || ((e->>'totalMin')::int % 60) || ' min' ELSE '' END
        ELSE (e->>'totalMin') || ' min' END, ''));
    END LOOP;
  END IF;

  IF v_ntom > 0 THEN v_sec := v_sec || (E'\n🗓 Tomorrow'::text) || ('• ' || v_ntom || ' task' || CASE WHEN v_ntom > 1 THEN 's' ELSE '' END || ' lined up'); END IF;
  IF v_nev = 0 AND v_ntoday = 0 AND v_nover = 0 THEN v_sec := v_sec || E'\nNothing planned today. Enjoy it 🙂'::text; END IF;

  IF v_nev > 0 THEN v_bits := v_bits || (v_nev || ' event' || CASE WHEN v_nev > 1 THEN 's' ELSE '' END); END IF;
  IF v_ntoday > 0 THEN v_bits := v_bits || (v_ntoday || ' task' || CASE WHEN v_ntoday > 1 THEN 's' ELSE '' END); END IF;
  IF v_nover > 0 THEN v_bits := v_bits || (v_nover || ' overdue'); END IF;
  v_head := to_char(now() AT TIME ZONE v_tz, 'FMDay FMDD FMMonth') || CASE WHEN array_length(v_bits, 1) > 0 THEN ' · ' || array_to_string(v_bits, ' · ') ELSE '' END;
  RETURN ('☀️ Good morning ' || v_name) || E'\n' || v_head || E'\n\n💬 ' || familychat.jarvis_quote((now() AT TIME ZONE v_tz)::date)
         || E'\n' || array_to_string(v_sec, E'\n');
END $$;

CREATE OR REPLACE FUNCTION familychat.jarvis_send_briefs() RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE r record; n int := 0; v_local timestamp;
BEGIN
  FOR r IN SELECT s.*, familychat.task_tz(u.id) tz FROM "JarvisSettings" s JOIN "User" u ON u.id = s."userId"
           WHERE s."morningBrief" AND s.enabled AND u."isActive" AND NOT coalesce(u."isChild", false) LOOP     -- no briefs for kids (for now)
    v_local := now() AT TIME ZONE r.tz;
    IF v_local::time >= r."briefTime" AND v_local::time < r."briefTime" + interval '2 hours'
       AND (r."lastBriefOn" IS NULL OR r."lastBriefOn" < v_local::date) THEN
      UPDATE "JarvisSettings" SET "lastBriefOn" = v_local::date WHERE "userId" = r."userId";
      PERFORM familychat.jarvis_post(familychat.jarvis_dm(r."userId"), familychat.jarvis_brief_text(r."userId"));
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;

-- ---------- Jarvis task tools (run as the asking person: jarvis_tool_exec has set auth.uid()) ----------
-- find a family member by first name (for "give it to Chanel")
CREATE OR REPLACE FUNCTION familychat.jarvis_person(p_name text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
  SELECT id FROM "User" WHERE "isActive" AND NOT "isBot" AND nullif(btrim(p_name), '') IS NOT NULL
    AND (lower(name) = lower(btrim(p_name)) OR lower(split_part(name, ' ', 1)) = lower(btrim(p_name)) OR lower(name) LIKE lower(btrim(p_name)) || '%')
  ORDER BY (lower(split_part(name, ' ', 1)) = lower(btrim(p_name))) DESC LIMIT 1
$$;

CREATE OR REPLACE FUNCTION familychat.jarvis_task_tool(p_tool text, p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v jsonb := '{}'; v_who text; v_list text; r jsonb; v_tz text := familychat.task_tz(auth.uid()::text); v_allday boolean;
BEGIN
  IF p_tool IN ('create_task', 'update_task') THEN
    IF p_input ? 'title' THEN v := v || jsonb_build_object('title', p_input->>'title'); END IF;
    IF p_input ? 'notes' THEN v := v || jsonb_build_object('notes', p_input->'notes'); END IF;
    IF p_input ? 'due_at' THEN
      -- a date with no time part = all day; all-day dates are stored as UTC midnight of that calendar day
      v_allday := coalesce((p_input->>'all_day')::boolean, NOT (coalesce(p_input->>'due_at', '') ~ 'T[0-9]'));
      v := v || jsonb_build_object('allDay', v_allday, 'dueAt', CASE WHEN p_input->>'due_at' IS NULL THEN NULL
        WHEN v_allday THEN to_jsonb((left(p_input->>'due_at', 10)::date)::timestamp AT TIME ZONE 'UTC') ELSE p_input->'due_at' END);
    END IF;
    IF p_input ? 'priority' THEN v := v || jsonb_build_object('priority', CASE lower(p_input->>'priority') WHEN 'high' THEN 3 WHEN 'medium' THEN 2 WHEN 'low' THEN 1 WHEN 'none' THEN 0 ELSE (p_input->>'priority')::int END); END IF;
    IF p_input ? 'remind_min' THEN v := v || jsonb_build_object('remindMin', p_input->'remind_min'); END IF;
    IF p_input ? 'repeat' THEN v := v || jsonb_build_object('repeat', upper(p_input->>'repeat')); END IF;
    IF p_input ? 'repeat_every' THEN v := v || jsonb_build_object('repeatEvery', p_input->'repeat_every'); END IF;
    IF p_input ? 'checklist' THEN
      v := v || jsonb_build_object('checklist', (SELECT coalesce(jsonb_agg(CASE WHEN jsonb_typeof(x) = 'string' THEN jsonb_build_object('text', x #>> '{}', 'done', false) ELSE x END), '[]')
                                                FROM jsonb_array_elements(p_input->'checklist') x));
    END IF;
    IF p_input ? 'assignee' THEN
      IF nullif(btrim(p_input->>'assignee'), '') IS NULL OR lower(p_input->>'assignee') IN ('nobody', 'none') THEN v := v || '{"assigneeId": null}';
      ELSIF lower(p_input->>'assignee') = 'me' THEN v := v || jsonb_build_object('assigneeId', v_me);
      ELSE
        v_who := familychat.jarvis_person(p_input->>'assignee');
        IF v_who IS NULL THEN RAISE EXCEPTION 'I don''t know who "%" is', p_input->>'assignee'; END IF;
        v := v || jsonb_build_object('assigneeId', v_who);
      END IF;
    END IF;
    IF p_input ? 'list' THEN
      SELECT id INTO v_list FROM "TaskList" WHERE (scope = 'FAMILY' OR "ownerId" = v_me) AND lower(name) LIKE lower(btrim(p_input->>'list')) || '%' ORDER BY length(name) LIMIT 1;
      IF v_list IS NULL THEN RAISE EXCEPTION 'No list called "%"', p_input->>'list'; END IF;
      v := v || jsonb_build_object('listId', v_list);
    END IF;
    IF p_tool = 'create_task' THEN
      r := public.fc_task_upsert(NULL, v);
    ELSE
      IF nullif(p_input->>'id', '') IS NULL THEN RAISE EXCEPTION 'Which task? Use list_tasks to find its id'; END IF;
      IF v <> '{}' THEN r := public.fc_task_upsert(p_input->>'id', v); END IF;
      IF p_input ? 'done' THEN PERFORM public.fc_task_set_done(p_input->>'id', (p_input->>'done')::boolean); END IF;
      IF coalesce((p_input->>'delete')::boolean, false) THEN PERFORM public.fc_task_delete(p_input->>'id'); RETURN jsonb_build_object('deleted', true); END IF;
      r := coalesce(r, (SELECT familychat.task_json(t, v_me) FROM "Task" t WHERE id = p_input->>'id'));
    END IF;
    RETURN jsonb_build_object('task', jsonb_build_object('id', r->'id', 'title', r->'title', 'due', r->'dueAt', 'allDay', r->'allDay', 'priority', r->'priority',
      'reminders', r->'remindMin', 'repeat', r->'repeat', 'who', r->'assigneeName', 'list', r->'listName', 'checklist', r->'checklist', 'done', r->'doneAt'),
      'note', 'Saved. Reminders ring on the phone of the person doing it (and the person who made it).');
  ELSIF p_tool = 'list_tasks' THEN
    r := public.fc_tasks_view(coalesce(p_input->>'view', 'mine'), NULL, CASE WHEN p_input ? 'person' THEN familychat.jarvis_person(p_input->>'person') END);
    RETURN jsonb_build_object('timezone', v_tz, 'now', to_char(now() AT TIME ZONE v_tz, 'Dy DD Mon HH24:MI'),
      'sections', (SELECT coalesce(jsonb_object_agg(k, (SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', t->'id', 'title', t->'title',
          'due', CASE WHEN t->>'dueAt' IS NULL THEN NULL WHEN (t->>'allDay')::boolean THEN to_char((t->>'dueAt')::timestamptz AT TIME ZONE 'UTC', 'Dy DD Mon')
                      ELSE to_char((t->>'dueAt')::timestamptz AT TIME ZONE v_tz, 'Dy DD Mon HH24:MI') END,
          'priority', nullif((t->>'priority')::int, 0), 'who', t->'assigneeName', 'list', t->'listName',
          'steps', CASE WHEN jsonb_array_length(t->'checklist') > 0 THEN t->'checklist' END, 'notes', t->'notes'))) FROM jsonb_array_elements(sec) t)), '{}')
        FROM jsonb_each(r->'sections') s(k, sec)),
      'doneToday', r->'doneToday');
  ELSIF p_tool = 'clear_overdue' THEN
    RETURN public.fc_tasks_clear_overdue(coalesce(p_input->>'to', 'today'));
  ELSIF p_tool = 'nudge_task' THEN
    RETURN public.fc_task_nudge(p_input->>'id', p_input->>'note');
  END IF;
  RAISE EXCEPTION 'Unknown task tool %', p_tool;
END $$;

INSERT INTO familychat."JarvisPermission" (tool, "minLevel", "requiresConfirm") VALUES
  ('update_task', 'adult', false), ('clear_overdue', 'adult', false), ('nudge_task', 'adult', false)
ON CONFLICT (tool) DO UPDATE SET "minLevel" = EXCLUDED."minLevel", "requiresConfirm" = EXCLUDED."requiresConfirm";

REVOKE ALL ON FUNCTION familychat.jarvis_task_tool(text, jsonb), familychat.jarvis_person(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fc_tasks_clear_overdue(text), public.fc_task_nudge(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fc_tasks_clear_overdue(text), public.fc_task_nudge(text, text) TO authenticated;
