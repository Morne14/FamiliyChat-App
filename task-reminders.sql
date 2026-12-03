-- Task due-date reminders. Each person picks the hour (their own clock) they want to hear about tasks due that day, or turns it off.
-- The phone reports its time zone; a task due on a calendar day is reminded once, on that day, at/after the person's hour (within 4 hours).
-- Who is reminded: the assignee; a task with no assignee in a PRIVATE list goes to the list's owner; unassigned family tasks remind nobody.
ALTER TABLE familychat."User" ADD COLUMN IF NOT EXISTS "timeZone" text;
ALTER TABLE familychat."User" ADD COLUMN IF NOT EXISTS "taskRemindHour" integer DEFAULT 8;   -- 0-23 local hour; NULL = off

CREATE TABLE IF NOT EXISTS familychat."TaskReminderSent" (
  "taskId" text NOT NULL, "userId" text NOT NULL, "dueAt" timestamptz NOT NULL, "sentAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("taskId", "userId", "dueAt")
);
ALTER TABLE familychat."TaskReminderSent" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON familychat."TaskReminderSent" FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.fc_set_planner_prefs(p_time_zone text DEFAULT NULL, p_remind_hour integer DEFAULT NULL, p_clear_hour boolean DEFAULT false)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_me text := auth.uid()::text;
BEGIN
  PERFORM familychat.fc_require_active();
  IF p_time_zone IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = p_time_zone) THEN RAISE EXCEPTION 'Unknown time zone'; END IF;
    UPDATE "User" SET "timeZone" = p_time_zone WHERE id = v_me;
  END IF;
  IF p_clear_hour THEN UPDATE "User" SET "taskRemindHour" = NULL WHERE id = v_me;
  ELSIF p_remind_hour IS NOT NULL THEN
    IF p_remind_hour NOT BETWEEN 0 AND 23 THEN RAISE EXCEPTION 'Pick an hour from 0 to 23'; END IF;
    UPDATE "User" SET "taskRemindHour" = p_remind_hour WHERE id = v_me;
  END IF;
  RETURN (SELECT jsonb_build_object('timeZone', "timeZone", 'taskRemindHour', "taskRemindHour") FROM "User" WHERE id = v_me);
END; $function$;

CREATE OR REPLACE FUNCTION public.fc_get_planner_prefs()
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN (SELECT jsonb_build_object('timeZone', "timeZone", 'taskRemindHour', "taskRemindHour") FROM "User" WHERE id = auth.uid()::text);
END; $function$;
REVOKE ALL ON FUNCTION public.fc_set_planner_prefs(text, integer, boolean), public.fc_get_planner_prefs() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fc_set_planner_prefs(text, integer, boolean), public.fc_get_planner_prefs() TO authenticated;

CREATE OR REPLACE FUNCTION familychat.fc_send_task_reminders() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'extensions' AS $function$
DECLARE r record; v_n int := 0; v_ins int;
BEGIN
  FOR r IN
    SELECT t.id AS task_id, t.title, t."dueAt", u.id AS user_id, u."pushToken", l.name AS list_name
    FROM "Task" t
    JOIN "TaskList" l ON l.id = t."listId"
    JOIN "User" u ON u.id = coalesce(t."assigneeId", CASE WHEN l.scope = 'PRIVATE' THEN l."ownerId" END)
    WHERE t."doneAt" IS NULL AND t."dueAt" IS NOT NULL AND t."allDay"
      AND u."isActive" AND NOT u."isBot" AND u."pushToken" IS NOT NULL AND u."notifyMessages" = true
      AND u."taskRemindHour" IS NOT NULL AND u."timeZone" IS NOT NULL
      -- due day (stored as UTC midnight of that calendar day) = the person's local date today, and it is within 4 hours after their chosen hour
      AND (t."dueAt" AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE u."timeZone")::date
      AND extract(hour FROM now() AT TIME ZONE u."timeZone") BETWEEN u."taskRemindHour" AND u."taskRemindHour" + 3
      AND NOT EXISTS (SELECT 1 FROM "TaskReminderSent" s WHERE s."taskId" = t.id AND s."userId" = u.id AND s."dueAt" = t."dueAt")
  LOOP
    INSERT INTO "TaskReminderSent" ("taskId", "userId", "dueAt") VALUES (r.task_id, r.user_id, r."dueAt") ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS v_ins = ROW_COUNT;
    IF v_ins = 0 THEN CONTINUE; END IF;
    BEGIN
      PERFORM net.http_post(
        url := 'https://exp.host/--/api/v2/push/send',
        body := jsonb_build_object('to', r."pushToken", 'title', '✅ ' || r.title, 'body', 'Due today · ' || r.list_name,
                                   'sound', 'default', 'data', jsonb_build_object('type', 'reminder', 'taskId', r.task_id)),
        headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb);
      v_n := v_n + 1;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END LOOP;
  RETURN jsonb_build_object('pushes', v_n);
END; $function$;
REVOKE ALL ON FUNCTION familychat.fc_send_task_reminders() FROM PUBLIC, anon, authenticated;

DO $$ BEGIN PERFORM cron.unschedule('fc-send-task-reminders'); EXCEPTION WHEN OTHERS THEN NULL; END $$;
SELECT cron.schedule('fc-send-task-reminders', '*/10 * * * *', $$select familychat.fc_send_task_reminders()$$);
DO $$ BEGIN PERFORM cron.unschedule('fc-purge-task-reminders'); EXCEPTION WHEN OTHERS THEN NULL; END $$;
SELECT cron.schedule('fc-purge-task-reminders', '43 3 * * *', $$delete from familychat."TaskReminderSent" where "sentAt" < now() - interval '30 days'$$);
