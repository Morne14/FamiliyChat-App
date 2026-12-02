-- Planner: a shared family calendar + task lists. Everything goes through fc_* functions (no direct table access),
-- so the app, the desktop app and later an AI agent (via a token, like the bot API) all use the same rules.
--
-- Visibility:  scope FAMILY = every active family member can see it; scope PRIVATE = only its owner.
-- Edit rules:  an event: its creator, or a family admin (family events). A task list: its owner, or a family admin.
--              A task in a FAMILY list: any family member can edit / complete it (it is shared work).

CREATE TABLE IF NOT EXISTS familychat."CalendarEvent" (
  id            text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "createdBy"   text NOT NULL,
  scope         text NOT NULL DEFAULT 'FAMILY' CHECK (scope IN ('FAMILY','PRIVATE')),
  title         text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  notes         text CHECK (notes IS NULL OR length(notes) <= 4000),
  "startsAt"    timestamptz NOT NULL,
  "endsAt"      timestamptz NOT NULL,
  "allDay"      boolean NOT NULL DEFAULT false,
  repeat        text NOT NULL DEFAULT 'NONE' CHECK (repeat IN ('NONE','DAILY','WEEKLY','MONTHLY','YEARLY')),
  "repeatUntil" timestamptz,
  "remindMin"   integer CHECK ("remindMin" IS NULL OR "remindMin" BETWEEN 0 AND 20160),
  "createdAt"   timestamptz NOT NULL DEFAULT now(),
  "updatedAt"   timestamptz NOT NULL DEFAULT now(),
  CHECK ("endsAt" >= "startsAt")
);
CREATE INDEX IF NOT EXISTS cal_event_time_idx ON familychat."CalendarEvent" ("startsAt");

CREATE TABLE IF NOT EXISTS familychat."TaskList" (
  id          text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "ownerId"   text NOT NULL,
  scope       text NOT NULL DEFAULT 'FAMILY' CHECK (scope IN ('FAMILY','PRIVATE')),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS familychat."Task" (
  id           text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "listId"     text NOT NULL REFERENCES familychat."TaskList"(id) ON DELETE CASCADE,
  "createdBy"  text NOT NULL,
  "assigneeId" text,
  title        text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 300),
  notes        text CHECK (notes IS NULL OR length(notes) <= 4000),
  "dueAt"      timestamptz,
  "allDay"     boolean NOT NULL DEFAULT true,
  repeat       text NOT NULL DEFAULT 'NONE' CHECK (repeat IN ('NONE','DAILY','WEEKLY','MONTHLY','YEARLY')),
  "doneAt"     timestamptz,
  "doneBy"     text,
  "createdAt"  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS task_list_idx ON familychat."Task" ("listId");
CREATE INDEX IF NOT EXISTS task_due_idx ON familychat."Task" ("dueAt") WHERE "doneAt" IS NULL;

ALTER TABLE familychat."CalendarEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE familychat."TaskList" ENABLE ROW LEVEL SECURITY;
ALTER TABLE familychat."Task" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON familychat."CalendarEvent", familychat."TaskList", familychat."Task" FROM anon, authenticated;

-- helpers --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION familychat.fc_is_admin(p_uid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'familychat' AS $$
  SELECT EXISTS (SELECT 1 FROM "User" WHERE id = p_uid AND role = 'ADMIN' AND "isActive" = true AND "isBot" = false)
$$;

CREATE OR REPLACE FUNCTION familychat.fc_repeat_interval(p_repeat text) RETURNS interval LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_repeat WHEN 'DAILY' THEN interval '1 day' WHEN 'WEEKLY' THEN interval '7 days'
                       WHEN 'MONTHLY' THEN interval '1 month' WHEN 'YEARLY' THEN interval '1 year' END
$$;

-- calendar --------------------------------------------------------------------
-- Create (p_id null) or change an event.
CREATE OR REPLACE FUNCTION public.fc_cal_save(
  p_id text, p_title text, p_notes text, p_starts timestamptz, p_ends timestamptz, p_all_day boolean DEFAULT false,
  p_scope text DEFAULT 'FAMILY', p_repeat text DEFAULT 'NONE', p_repeat_until timestamptz DEFAULT NULL, p_remind_min integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_me text := auth.uid()::text; v_row "CalendarEvent"; v_ends timestamptz := coalesce(p_ends, p_starts);
BEGIN
  PERFORM familychat.fc_require_active();
  IF p_starts IS NULL THEN RAISE EXCEPTION 'Pick a start time'; END IF;
  IF v_ends < p_starts THEN RAISE EXCEPTION 'The end can''t be before the start'; END IF;
  IF p_id IS NULL THEN
    INSERT INTO "CalendarEvent" ("createdBy", scope, title, notes, "startsAt", "endsAt", "allDay", repeat, "repeatUntil", "remindMin")
    VALUES (v_me, coalesce(p_scope, 'FAMILY'), btrim(p_title), nullif(btrim(coalesce(p_notes, '')), ''), p_starts, v_ends,
            coalesce(p_all_day, false), coalesce(p_repeat, 'NONE'), p_repeat_until, p_remind_min)
    RETURNING * INTO v_row;
  ELSE
    UPDATE "CalendarEvent" SET scope = coalesce(p_scope, scope), title = btrim(p_title), notes = nullif(btrim(coalesce(p_notes, '')), ''),
           "startsAt" = p_starts, "endsAt" = v_ends, "allDay" = coalesce(p_all_day, false), repeat = coalesce(p_repeat, 'NONE'),
           "repeatUntil" = p_repeat_until, "remindMin" = p_remind_min, "updatedAt" = now()
    WHERE id = p_id AND ("createdBy" = v_me OR (scope = 'FAMILY' AND familychat.fc_is_admin(v_me)))
    RETURNING * INTO v_row;
    IF NOT FOUND THEN RAISE EXCEPTION 'Event not found'; END IF;
  END IF;
  RETURN to_jsonb(v_row);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_cal_delete(p_id text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
BEGIN
  PERFORM familychat.fc_require_active();
  DELETE FROM "CalendarEvent" WHERE id = p_id AND ("createdBy" = auth.uid()::text OR (scope = 'FAMILY' AND familychat.fc_is_admin(auth.uid()::text)));
  IF NOT FOUND THEN RAISE EXCEPTION 'Event not found'; END IF;
END;
$function$;

-- Everything that happens between p_from and p_to (repeating events are expanded into their occurrences), with
-- the tasks that fall due in that range, so one call fills a calendar screen. Range is limited to 400 days.
CREATE OR REPLACE FUNCTION public.fc_cal_list(p_from timestamptz, p_to timestamptz)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_me text := auth.uid()::text; v_events jsonb; v_tasks jsonb;
BEGIN
  PERFORM familychat.fc_require_active();
  IF p_from IS NULL OR p_to IS NULL OR p_to <= p_from THEN RAISE EXCEPTION 'Bad date range'; END IF;
  IF p_to - p_from > interval '400 days' THEN RAISE EXCEPTION 'Date range too long'; END IF;

  SELECT coalesce(jsonb_agg(o.j ORDER BY o.s), '[]'::jsonb) INTO v_events FROM (
    SELECT occ.s,
      jsonb_build_object('id', e.id, 'title', e.title, 'notes', e.notes, 'allDay', e."allDay", 'scope', e.scope,
        'startsAt', occ.s, 'endsAt', occ.s + (e."endsAt" - e."startsAt"), 'repeat', e.repeat, 'repeatUntil', e."repeatUntil",
        'remindMin', e."remindMin", 'createdBy', e."createdBy", 'creatorName', u.name,
        'isRepeat', e.repeat <> 'NONE', 'originalStartsAt', e."startsAt",
        'canEdit', (e."createdBy" = v_me OR (e.scope = 'FAMILY' AND familychat.fc_is_admin(v_me)))) AS j
    FROM "CalendarEvent" e
    JOIN "User" u ON u.id = e."createdBy"
    CROSS JOIN LATERAL (
      SELECT s FROM (
        SELECT e."startsAt" AS s WHERE e.repeat = 'NONE'
        UNION ALL
        SELECT g FROM generate_series(e."startsAt", least(p_to, coalesce(e."repeatUntil", p_to)), familychat.fc_repeat_interval(e.repeat)) g
        WHERE e.repeat <> 'NONE'
      ) x
      WHERE x.s < p_to AND x.s + (e."endsAt" - e."startsAt") >= p_from
    ) occ
    WHERE (e.scope = 'FAMILY' OR e."createdBy" = v_me)
  ) o;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'dueAt', t."dueAt", 'allDay', t."allDay", 'listId', t."listId",
      'listName', l.name, 'assigneeId', t."assigneeId", 'assigneeName', a.name, 'doneAt', t."doneAt") ORDER BY t."dueAt"), '[]'::jsonb) INTO v_tasks
  FROM "Task" t JOIN "TaskList" l ON l.id = t."listId" LEFT JOIN "User" a ON a.id = t."assigneeId"
  WHERE t."dueAt" >= p_from AND t."dueAt" < p_to AND (l.scope = 'FAMILY' OR l."ownerId" = v_me);

  RETURN jsonb_build_object('events', v_events, 'tasks', v_tasks);
END;
$function$;

-- tasks -----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fc_task_list_save(p_id text, p_name text, p_scope text DEFAULT 'FAMILY')
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_me text := auth.uid()::text; v_row "TaskList";
BEGIN
  PERFORM familychat.fc_require_active();
  IF p_id IS NULL THEN
    INSERT INTO "TaskList" ("ownerId", scope, name) VALUES (v_me, coalesce(p_scope, 'FAMILY'), btrim(p_name)) RETURNING * INTO v_row;
  ELSE
    UPDATE "TaskList" SET name = btrim(p_name), scope = coalesce(p_scope, scope)
    WHERE id = p_id AND ("ownerId" = v_me OR (scope = 'FAMILY' AND familychat.fc_is_admin(v_me))) RETURNING * INTO v_row;
    IF NOT FOUND THEN RAISE EXCEPTION 'List not found'; END IF;
  END IF;
  RETURN to_jsonb(v_row);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_task_list_delete(p_id text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
BEGIN
  PERFORM familychat.fc_require_active();
  DELETE FROM "TaskList" WHERE id = p_id AND ("ownerId" = auth.uid()::text OR (scope = 'FAMILY' AND familychat.fc_is_admin(auth.uid()::text)));
  IF NOT FOUND THEN RAISE EXCEPTION 'List not found'; END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_task_lists() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_me text := auth.uid()::text;
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'scope', l.scope, 'ownerId', l."ownerId",
      'openCount', (SELECT count(*) FROM "Task" t WHERE t."listId" = l.id AND t."doneAt" IS NULL),
      'canEdit', (l."ownerId" = v_me OR (l.scope = 'FAMILY' AND familychat.fc_is_admin(v_me)))) ORDER BY l."createdAt")
    FROM "TaskList" l WHERE l.scope = 'FAMILY' OR l."ownerId" = v_me), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_tasks(p_list_id text, p_include_done boolean DEFAULT false)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_me text := auth.uid()::text;
BEGIN
  PERFORM familychat.fc_require_active();
  IF NOT EXISTS (SELECT 1 FROM "TaskList" l WHERE l.id = p_list_id AND (l.scope = 'FAMILY' OR l."ownerId" = v_me)) THEN RAISE EXCEPTION 'List not found'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'listId', t."listId", 'title', t.title, 'notes', t.notes,
      'dueAt', t."dueAt", 'allDay', t."allDay", 'repeat', t.repeat, 'assigneeId', t."assigneeId", 'assigneeName', a.name,
      'doneAt', t."doneAt", 'doneByName', d.name, 'createdBy', t."createdBy")
      ORDER BY (t."doneAt" IS NOT NULL), t."dueAt" NULLS LAST, t."createdAt")
    FROM "Task" t LEFT JOIN "User" a ON a.id = t."assigneeId" LEFT JOIN "User" d ON d.id = t."doneBy"
    WHERE t."listId" = p_list_id AND (p_include_done OR t."doneAt" IS NULL)), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_task_save(
  p_id text, p_list_id text, p_title text, p_notes text DEFAULT NULL, p_due timestamptz DEFAULT NULL, p_all_day boolean DEFAULT true,
  p_assignee text DEFAULT NULL, p_repeat text DEFAULT 'NONE')
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_me text := auth.uid()::text; v_row "Task"; v_list "TaskList";
BEGIN
  PERFORM familychat.fc_require_active();
  IF p_id IS NULL THEN
    SELECT * INTO v_list FROM "TaskList" WHERE id = p_list_id AND (scope = 'FAMILY' OR "ownerId" = v_me);
  ELSE
    SELECT l.* INTO v_list FROM "Task" t JOIN "TaskList" l ON l.id = t."listId" WHERE t.id = p_id AND (l.scope = 'FAMILY' OR l."ownerId" = v_me);
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'List not found'; END IF;
  IF p_assignee IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "User" WHERE id = p_assignee AND "isActive" = true AND "isBot" = false) THEN
    RAISE EXCEPTION 'That person can''t be assigned';
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO "Task" ("listId", "createdBy", "assigneeId", title, notes, "dueAt", "allDay", repeat)
    VALUES (v_list.id, v_me, p_assignee, btrim(p_title), nullif(btrim(coalesce(p_notes, '')), ''), p_due, coalesce(p_all_day, true), coalesce(p_repeat, 'NONE'))
    RETURNING * INTO v_row;
  ELSE
    UPDATE "Task" SET "assigneeId" = p_assignee, title = btrim(p_title), notes = nullif(btrim(coalesce(p_notes, '')), ''),
           "dueAt" = p_due, "allDay" = coalesce(p_all_day, true), repeat = coalesce(p_repeat, 'NONE'),
           "listId" = coalesce(p_list_id, "listId")
    WHERE id = p_id RETURNING * INTO v_row;
  END IF;
  RETURN to_jsonb(v_row);
END;
$function$;

-- Tick a task off (or back on). A repeating task that is ticked off gets its next one created automatically.
CREATE OR REPLACE FUNCTION public.fc_task_set_done(p_id text, p_done boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_me text := auth.uid()::text; v_t "Task"; v_next timestamptz;
BEGIN
  PERFORM familychat.fc_require_active();
  SELECT t.* INTO v_t FROM "Task" t JOIN "TaskList" l ON l.id = t."listId" WHERE t.id = p_id AND (l.scope = 'FAMILY' OR l."ownerId" = v_me) FOR UPDATE OF t;
  IF NOT FOUND THEN RAISE EXCEPTION 'Task not found'; END IF;
  IF p_done AND v_t."doneAt" IS NULL THEN
    UPDATE "Task" SET "doneAt" = now(), "doneBy" = v_me WHERE id = p_id;
    IF v_t.repeat <> 'NONE' THEN
      v_next := coalesce(v_t."dueAt", now()) + familychat.fc_repeat_interval(v_t.repeat);
      WHILE v_next < now() - interval '1 day' LOOP v_next := v_next + familychat.fc_repeat_interval(v_t.repeat); END LOOP;
      INSERT INTO "Task" ("listId", "createdBy", "assigneeId", title, notes, "dueAt", "allDay", repeat)
      VALUES (v_t."listId", v_t."createdBy", v_t."assigneeId", v_t.title, v_t.notes, v_next, v_t."allDay", v_t.repeat);
    END IF;
  ELSIF NOT p_done THEN
    UPDATE "Task" SET "doneAt" = NULL, "doneBy" = NULL WHERE id = p_id;
  END IF;
  RETURN jsonb_build_object('id', p_id, 'done', p_done);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_task_delete(p_id text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
BEGIN
  PERFORM familychat.fc_require_active();
  DELETE FROM "Task" t USING "TaskList" l WHERE t.id = p_id AND l.id = t."listId" AND (l.scope = 'FAMILY' OR l."ownerId" = auth.uid()::text);
  IF NOT FOUND THEN RAISE EXCEPTION 'Task not found'; END IF;
END;
$function$;

-- Everything open and assigned to me or due soon: for a "today" view and for the agent.
CREATE OR REPLACE FUNCTION public.fc_my_tasks() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_me text := auth.uid()::text;
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'listId', t."listId", 'listName', l.name, 'title', t.title,
      'dueAt', t."dueAt", 'allDay', t."allDay", 'repeat', t.repeat) ORDER BY t."dueAt" NULLS LAST, t."createdAt")
    FROM "Task" t JOIN "TaskList" l ON l.id = t."listId"
    WHERE t."doneAt" IS NULL AND t."assigneeId" = v_me AND (l.scope = 'FAMILY' OR l."ownerId" = v_me)), '[]'::jsonb);
END;
$function$;

REVOKE ALL ON FUNCTION
  public.fc_cal_save(text, text, text, timestamptz, timestamptz, boolean, text, text, timestamptz, integer), public.fc_cal_delete(text),
  public.fc_cal_list(timestamptz, timestamptz), public.fc_task_list_save(text, text, text), public.fc_task_list_delete(text),
  public.fc_task_lists(), public.fc_tasks(text, boolean),
  public.fc_task_save(text, text, text, text, timestamptz, boolean, text, text), public.fc_task_set_done(text, boolean),
  public.fc_task_delete(text), public.fc_my_tasks() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.fc_cal_save(text, text, text, timestamptz, timestamptz, boolean, text, text, timestamptz, integer), public.fc_cal_delete(text),
  public.fc_cal_list(timestamptz, timestamptz), public.fc_task_list_save(text, text, text), public.fc_task_list_delete(text),
  public.fc_task_lists(), public.fc_tasks(text, boolean),
  public.fc_task_save(text, text, text, text, timestamptz, boolean, text, text), public.fc_task_set_done(text, boolean),
  public.fc_task_delete(text), public.fc_my_tasks() TO authenticated;
