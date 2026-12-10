-- Tasks 2.0 (phase 1): time + reminders, priority, checklist, richer repeats, a Today view, and what each phone should remind.
-- Builds on planner.sql. Safe to re-run. The old fc_task_save stays (Jarvis and older app versions use it).

ALTER TABLE familychat."Task" ADD COLUMN IF NOT EXISTS priority smallint NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 3);
-- reminders as "minutes before due" (0 = at the time). Relative, so moving the due date moves the reminders.
ALTER TABLE familychat."Task" ADD COLUMN IF NOT EXISTS "remindMin" int[] NOT NULL DEFAULT '{}';
ALTER TABLE familychat."Task" ADD COLUMN IF NOT EXISTS checklist jsonb NOT NULL DEFAULT '[]';
ALTER TABLE familychat."Task" ADD COLUMN IF NOT EXISTS "repeatEvery" smallint NOT NULL DEFAULT 1 CHECK ("repeatEvery" BETWEEN 1 AND 365);
ALTER TABLE familychat."Task" ADD COLUMN IF NOT EXISTS "repeatFromDone" boolean NOT NULL DEFAULT false;
ALTER TABLE familychat."Task" ADD COLUMN IF NOT EXISTS "sourceMessageId" text;
ALTER TABLE familychat."Task" ADD COLUMN IF NOT EXISTS "updatedAt" timestamptz NOT NULL DEFAULT now();
ALTER TABLE familychat."Task" DROP CONSTRAINT IF EXISTS "Task_repeat_check";
ALTER TABLE familychat."Task" ADD CONSTRAINT "Task_repeat_check" CHECK (repeat IN ('NONE','DAILY','WEEKDAYS','WEEKLY','MONTHLY','YEARLY'));
ALTER TABLE familychat."Task" DROP CONSTRAINT IF EXISTS "Task_checklist_check";
ALTER TABLE familychat."Task" ADD CONSTRAINT "Task_checklist_check" CHECK (jsonb_typeof(checklist) = 'array' AND jsonb_array_length(checklist) <= 50);
CREATE INDEX IF NOT EXISTS task_assignee_open_idx ON familychat."Task" ("assigneeId") WHERE "doneAt" IS NULL;

-- next due date for a repeating task
CREATE OR REPLACE FUNCTION familychat.task_next_due(p_from timestamptz, p_repeat text, p_every int, p_tz text) RETURNS timestamptz
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE v timestamp := p_from AT TIME ZONE coalesce(p_tz, 'UTC'); n int := greatest(coalesce(p_every, 1), 1);
BEGIN
  IF p_repeat = 'WEEKDAYS' THEN
    v := v + interval '1 day';
    WHILE extract(isodow FROM v) > 5 LOOP v := v + interval '1 day'; END LOOP;
  ELSE
    v := v + n * familychat.fc_repeat_interval(p_repeat);
  END IF;
  RETURN v AT TIME ZONE coalesce(p_tz, 'UTC');      -- local wall-clock time kept across daylight-saving changes
END $$;

CREATE OR REPLACE FUNCTION familychat.task_tz(p_user text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = u."timeZone") THEN u."timeZone" ELSE 'America/Toronto' END
  FROM "User" u WHERE u.id = p_user
$$;

-- one task as the app shows it
CREATE OR REPLACE FUNCTION familychat.task_json(t familychat."Task", p_me text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
  SELECT jsonb_build_object('id', t.id, 'listId', t."listId", 'listName', l.name, 'listScope', l.scope, 'title', t.title, 'notes', t.notes,
    'dueAt', t."dueAt", 'allDay', t."allDay", 'repeat', t.repeat, 'repeatEvery', t."repeatEvery", 'repeatFromDone', t."repeatFromDone",
    'priority', t.priority, 'remindMin', to_jsonb(t."remindMin"), 'checklist', t.checklist,
    'assigneeId', t."assigneeId", 'assigneeName', split_part(a.name, ' ', 1), 'assigneeAvatar', a.avatar,
    'createdBy', t."createdBy", 'creatorName', split_part(c.name, ' ', 1), 'doneAt', t."doneAt", 'doneByName', split_part(d.name, ' ', 1),
    'sourceMessageId', t."sourceMessageId", 'createdAt', t."createdAt",
    'canEdit', true)
  FROM "TaskList" l LEFT JOIN "User" a ON a.id = t."assigneeId" LEFT JOIN "User" c ON c.id = t."createdBy" LEFT JOIN "User" d ON d.id = t."doneBy"
  WHERE l.id = t."listId"
$$;

-- create (p_id NULL) or update from one JSON object. Only the keys sent are changed on update.
-- keys: listId, title, notes, dueAt, allDay, priority, remindMin[], checklist[{text,done}], repeat, repeatEvery, repeatFromDone,
--       assigneeId, sourceMessageId
CREATE OR REPLACE FUNCTION public.fc_task_upsert(p_id text, p_task jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_list text; v_row "Task"; v_check jsonb; v_rem int[];
BEGIN
  PERFORM familychat.fc_require_active();
  IF jsonb_typeof(p_task) <> 'object' THEN RAISE EXCEPTION 'Bad task'; END IF;
  v_list := coalesce(p_task->>'listId', (SELECT "listId" FROM "Task" WHERE id = p_id));
  IF v_list IS NULL THEN   -- default: the private list I last added a task to, else my first private list, else a family list
    SELECT l.id INTO v_list FROM "TaskList" l WHERE l.scope = 'FAMILY' OR l."ownerId" = v_me
    ORDER BY (l."ownerId" = v_me AND l.scope = 'PRIVATE') DESC,
             (SELECT max(t."createdAt") FROM "Task" t WHERE t."listId" = l.id AND t."createdBy" = v_me) DESC NULLS LAST, l."createdAt" LIMIT 1;
    IF v_list IS NULL THEN INSERT INTO "TaskList" ("ownerId", scope, name) VALUES (v_me, 'PRIVATE', 'My tasks') RETURNING id INTO v_list; END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "TaskList" WHERE id = v_list AND (scope = 'FAMILY' OR "ownerId" = v_me)) THEN RAISE EXCEPTION 'List not found'; END IF;
  IF p_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Task" t JOIN "TaskList" l ON l.id = t."listId" WHERE t.id = p_id AND (l.scope = 'FAMILY' OR l."ownerId" = v_me)) THEN
    RAISE EXCEPTION 'Task not found';
  END IF;
  IF p_task ? 'assigneeId' AND p_task->>'assigneeId' IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "User" WHERE id = p_task->>'assigneeId' AND "isActive" AND NOT "isBot") THEN
    RAISE EXCEPTION 'That person can''t be assigned';
  END IF;
  IF p_task ? 'checklist' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('text', left(btrim(x->>'text'), 200), 'done', coalesce((x->>'done')::boolean, false))), '[]')
      INTO v_check FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_task->'checklist') = 'array' THEN p_task->'checklist' ELSE '[]' END) x
      WHERE btrim(coalesce(x->>'text', '')) <> '';
  END IF;
  IF p_task ? 'remindMin' THEN
    SELECT coalesce(array_agg(DISTINCT m ORDER BY m), '{}') INTO v_rem
      FROM (SELECT (x)::int m FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_task->'remindMin') = 'array' THEN p_task->'remindMin' ELSE '[]' END) x) y
      WHERE m BETWEEN 0 AND 40320;     -- up to 4 weeks before
    IF cardinality(v_rem) > 5 THEN v_rem := v_rem[1:5]; END IF;
  END IF;

  IF p_id IS NULL THEN
    IF btrim(coalesce(p_task->>'title', '')) = '' THEN RAISE EXCEPTION 'A task needs a title'; END IF;
    INSERT INTO "Task" ("listId", "createdBy", "assigneeId", title, notes, "dueAt", "allDay", repeat, "repeatEvery", "repeatFromDone",
                        priority, "remindMin", checklist, "sourceMessageId")
    VALUES (v_list, v_me, p_task->>'assigneeId', btrim(p_task->>'title'), nullif(btrim(coalesce(p_task->>'notes', '')), ''),
            (p_task->>'dueAt')::timestamptz, coalesce((p_task->>'allDay')::boolean, true), coalesce(p_task->>'repeat', 'NONE'),
            coalesce((p_task->>'repeatEvery')::int, 1), coalesce((p_task->>'repeatFromDone')::boolean, false),
            coalesce((p_task->>'priority')::int, 0), coalesce(v_rem, '{}'), coalesce(v_check, '[]'), p_task->>'sourceMessageId')
    RETURNING * INTO v_row;
  ELSE
    UPDATE "Task" SET
      "listId" = v_list,
      title = CASE WHEN p_task ? 'title' THEN btrim(p_task->>'title') ELSE title END,
      notes = CASE WHEN p_task ? 'notes' THEN nullif(btrim(coalesce(p_task->>'notes', '')), '') ELSE notes END,
      "dueAt" = CASE WHEN p_task ? 'dueAt' THEN (p_task->>'dueAt')::timestamptz ELSE "dueAt" END,
      "allDay" = CASE WHEN p_task ? 'allDay' THEN coalesce((p_task->>'allDay')::boolean, true) ELSE "allDay" END,
      repeat = CASE WHEN p_task ? 'repeat' THEN coalesce(p_task->>'repeat', 'NONE') ELSE repeat END,
      "repeatEvery" = CASE WHEN p_task ? 'repeatEvery' THEN coalesce((p_task->>'repeatEvery')::int, 1) ELSE "repeatEvery" END,
      "repeatFromDone" = CASE WHEN p_task ? 'repeatFromDone' THEN coalesce((p_task->>'repeatFromDone')::boolean, false) ELSE "repeatFromDone" END,
      priority = CASE WHEN p_task ? 'priority' THEN coalesce((p_task->>'priority')::int, 0) ELSE priority END,
      "remindMin" = CASE WHEN p_task ? 'remindMin' THEN v_rem ELSE "remindMin" END,
      checklist = CASE WHEN p_task ? 'checklist' THEN v_check ELSE checklist END,
      "assigneeId" = CASE WHEN p_task ? 'assigneeId' THEN p_task->>'assigneeId' ELSE "assigneeId" END,
      "updatedAt" = now()
    WHERE id = p_id RETURNING * INTO v_row;
    IF btrim(v_row.title) = '' THEN RAISE EXCEPTION 'A task needs a title'; END IF;
  END IF;
  RETURN familychat.task_json(v_row, v_me);
END $$;

-- tick off / undo. A repeating task makes its next one (from its due date, or from today if "repeat from completion").
CREATE OR REPLACE FUNCTION public.fc_task_set_done(p_id text, p_done boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_t "Task"; v_next timestamptz; v_tz text := familychat.task_tz(auth.uid()::text); v_new text;
BEGIN
  PERFORM familychat.fc_require_active();
  SELECT t.* INTO v_t FROM "Task" t JOIN "TaskList" l ON l.id = t."listId" WHERE t.id = p_id AND (l.scope = 'FAMILY' OR l."ownerId" = v_me) FOR UPDATE OF t;
  IF NOT FOUND THEN RAISE EXCEPTION 'Task not found'; END IF;
  IF p_done AND v_t."doneAt" IS NULL THEN
    UPDATE "Task" SET "doneAt" = now(), "doneBy" = v_me, "updatedAt" = now() WHERE id = p_id;
    IF v_t."allDay" THEN v_tz := 'UTC'; END IF;      -- all-day dates are UTC-midnight calendar days
    IF v_t.repeat <> 'NONE' THEN
      IF v_t."repeatFromDone" OR v_t."dueAt" IS NULL THEN
        -- keep the time of day, start from today
        v_next := familychat.task_next_due(CASE WHEN v_t."dueAt" IS NULL THEN now()
          ELSE ((now() AT TIME ZONE v_tz)::date + (v_t."dueAt" AT TIME ZONE v_tz)::time) AT TIME ZONE v_tz END, v_t.repeat, v_t."repeatEvery", v_tz);
      ELSE
        v_next := familychat.task_next_due(v_t."dueAt", v_t.repeat, v_t."repeatEvery", v_tz);
        WHILE v_next < now() - interval '1 day' LOOP v_next := familychat.task_next_due(v_next, v_t.repeat, v_t."repeatEvery", v_tz); END LOOP;
      END IF;
      INSERT INTO "Task" ("listId", "createdBy", "assigneeId", title, notes, "dueAt", "allDay", repeat, "repeatEvery", "repeatFromDone",
                          priority, "remindMin", checklist)
      VALUES (v_t."listId", v_t."createdBy", v_t."assigneeId", v_t.title, v_t.notes, v_next, v_t."allDay", v_t.repeat, v_t."repeatEvery",
              v_t."repeatFromDone", v_t.priority, v_t."remindMin",
              (SELECT coalesce(jsonb_agg(x || '{"done": false}'), '[]') FROM jsonb_array_elements(v_t.checklist) x))
      RETURNING id INTO v_new;
    END IF;
  ELSIF NOT p_done THEN
    UPDATE "Task" SET "doneAt" = NULL, "doneBy" = NULL, "updatedAt" = now() WHERE id = p_id;
  END IF;
  RETURN jsonb_build_object('id', p_id, 'done', p_done, 'nextId', v_new, 'nextDueAt', v_next);
END $$;

-- tick one checklist item
CREATE OR REPLACE FUNCTION public.fc_task_check(p_id text, p_index int, p_done boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_row "Task";
BEGIN
  PERFORM familychat.fc_require_active();
  UPDATE "Task" t SET checklist = jsonb_set(checklist, ARRAY[p_index::text, 'done'], to_jsonb(coalesce(p_done, false))), "updatedAt" = now()
    FROM "TaskList" l WHERE t.id = p_id AND l.id = t."listId" AND (l.scope = 'FAMILY' OR l."ownerId" = v_me)
      AND p_index >= 0 AND p_index < jsonb_array_length(t.checklist)
    RETURNING t.* INTO v_row;
  IF NOT FOUND THEN RAISE EXCEPTION 'Task not found'; END IF;
  RETURN familychat.task_json(v_row, v_me);
END $$;

-- The Today view, grouped in the person's own time zone.
--   p_view: 'mine' (assigned to me, or mine and unassigned) | 'all' (everything I can see) | 'list' (one list, p_list) | 'done'
-- sections: overdue, today, tomorrow, week (next 7 days), later, someday (no date)
CREATE OR REPLACE FUNCTION public.fc_tasks_view(p_view text DEFAULT 'mine', p_list text DEFAULT NULL, p_person text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_tz text := familychat.task_tz(auth.uid()::text); v_today date; r jsonb;
BEGIN
  PERFORM familychat.fc_require_active();
  v_today := (now() AT TIME ZONE v_tz)::date;
  IF p_view = 'done' THEN
    RETURN jsonb_build_object('done', (SELECT coalesce(jsonb_agg(familychat.task_json(t, v_me) ORDER BY t."doneAt" DESC), '[]') FROM (
      SELECT t.* FROM "Task" t JOIN "TaskList" l ON l.id = t."listId"
      WHERE t."doneAt" IS NOT NULL AND (l.scope = 'FAMILY' OR l."ownerId" = v_me)
        AND (p_list IS NULL OR t."listId" = p_list) AND (p_person IS NULL OR t."assigneeId" = p_person OR t."doneBy" = p_person)
      ORDER BY t."doneAt" DESC LIMIT 100) t));
  END IF;
  WITH vis AS (
    -- all-day tasks are stored as UTC midnight of their calendar day (same day for everyone); timed ones are real moments
    SELECT t AS tr, t."dueAt", t.priority, t."createdAt", CASE
        WHEN t."dueAt" IS NULL THEN 'someday'
        WHEN (CASE WHEN t."allDay" THEN dd.d < v_today ELSE t."dueAt" < now() END) THEN 'overdue'
        WHEN dd.d = v_today THEN 'today'
        WHEN dd.d = v_today + 1 THEN 'tomorrow'
        WHEN dd.d <= v_today + 7 THEN 'week'
        ELSE 'later' END AS sec
    FROM "Task" t JOIN "TaskList" l ON l.id = t."listId"
    CROSS JOIN LATERAL (SELECT CASE WHEN t."allDay" THEN (t."dueAt" AT TIME ZONE 'UTC')::date ELSE (t."dueAt" AT TIME ZONE v_tz)::date END AS d) dd
    WHERE t."doneAt" IS NULL AND (l.scope = 'FAMILY' OR l."ownerId" = v_me)
      AND CASE coalesce(p_view, 'mine')
            WHEN 'mine' THEN t."assigneeId" = v_me OR (t."assigneeId" IS NULL AND (t."createdBy" = v_me OR l."ownerId" = v_me))
            WHEN 'list' THEN t."listId" = p_list
            ELSE true END
      AND (p_person IS NULL OR t."assigneeId" = p_person)
  )
  SELECT jsonb_object_agg(sec, items) INTO r FROM (
    SELECT sec, jsonb_agg(familychat.task_json(v.tr, v_me) ORDER BY v."dueAt" NULLS LAST, v.priority DESC, v."createdAt") items
    FROM vis v GROUP BY sec) x;
  RETURN jsonb_build_object('today', v_today, 'tz', v_tz,
    'sections', coalesce(r, '{}'),
    'doneToday', (SELECT count(*) FROM "Task" t JOIN "TaskList" l ON l.id = t."listId"
                  WHERE (t."doneAt" AT TIME ZONE v_tz)::date = v_today AND t."doneBy" = v_me));
END $$;

-- What THIS person's phone should remind them about: open tasks with a time and reminders, due in the next 14 days, where
-- they're the assignee, or they created it (the creator is reminded too), or it's unassigned in their own private list.
-- Children are not reminded for now.
CREATE OR REPLACE FUNCTION public.fc_task_reminders() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text;
BEGIN
  PERFORM familychat.fc_require_active();
  IF coalesce((SELECT "isChild" FROM "User" WHERE id = v_me), false) THEN RETURN '[]'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'dueAt', t."dueAt", 'allDay', t."allDay",
      'remindMin', to_jsonb(t."remindMin"), 'assigneeName', CASE WHEN t."assigneeId" <> v_me THEN split_part(a.name, ' ', 1) END,
      'listName', l.name) ORDER BY t."dueAt")
    FROM "Task" t JOIN "TaskList" l ON l.id = t."listId" LEFT JOIN "User" a ON a.id = t."assigneeId"
    WHERE t."doneAt" IS NULL AND t."dueAt" IS NOT NULL AND cardinality(t."remindMin") > 0
      AND t."dueAt" < now() + interval '14 days' AND t."dueAt" > now() - interval '1 day'
      AND (l.scope = 'FAMILY' OR l."ownerId" = v_me)
      AND (t."assigneeId" = v_me OR t."createdBy" = v_me)), '[]');
END $$;

REVOKE ALL ON FUNCTION public.fc_task_upsert(text, jsonb), public.fc_task_check(text, int, boolean), public.fc_tasks_view(text, text, text),
  public.fc_task_reminders(), public.fc_task_set_done(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fc_task_upsert(text, jsonb), public.fc_task_check(text, int, boolean), public.fc_tasks_view(text, text, text),
  public.fc_task_reminders(), public.fc_task_set_done(text, boolean) TO authenticated;
REVOKE ALL ON FUNCTION familychat.task_json(familychat."Task", text), familychat.task_tz(text) FROM PUBLIC, anon, authenticated;
