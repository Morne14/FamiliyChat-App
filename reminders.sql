-- Event reminders: once a minute the server looks for events whose "remind me" moment has just arrived and pushes a
-- notification (through the same Expo push route as chat messages) to everyone who should get it: a Family event goes to every
-- active family member, a Private event only to its creator. Each occurrence of an event is reminded exactly once.
-- The text says "In 10 minutes" rather than a clock time, so it is right whatever time zone the phone is in.
CREATE TABLE IF NOT EXISTS familychat."ReminderSent" (
  "eventId"    text NOT NULL,
  occurrence   timestamptz NOT NULL,
  "sentAt"     timestamptz NOT NULL DEFAULT now(),
  recipients   integer NOT NULL DEFAULT 0,
  PRIMARY KEY ("eventId", occurrence)
);
ALTER TABLE familychat."ReminderSent" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON familychat."ReminderSent" FROM anon, authenticated;

CREATE OR REPLACE FUNCTION familychat.fc_reminder_text(p_min integer) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p_min = 0 THEN 'Starting now'
    WHEN p_min < 60 THEN 'In ' || p_min || (CASE WHEN p_min = 1 THEN ' minute' ELSE ' minutes' END)
    WHEN p_min = 1440 THEN 'Tomorrow'
    WHEN p_min % 1440 = 0 THEN 'In ' || (p_min / 1440) || ' days'
    WHEN p_min % 60 = 0 THEN 'In ' || (p_min / 60) || (CASE WHEN p_min = 60 THEN ' hour' ELSE ' hours' END)
    ELSE 'In ' || p_min || ' minutes'
  END
$$;

-- Returns how many reminders and notifications were sent (for tests and the log).
CREATE OR REPLACE FUNCTION familychat.fc_send_reminders() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'extensions' AS $function$
DECLARE r record; v_rec record; v_n_events int := 0; v_n_push int := 0; v_count int; v_title text;
BEGIN
  FOR r IN
    SELECT e.id, e.title, e.scope, e."createdBy", e."remindMin", occ.s AS occurrence
    FROM "CalendarEvent" e
    CROSS JOIN LATERAL (
      SELECT x.s FROM (
        SELECT e."startsAt" AS s WHERE e.repeat = 'NONE'
        UNION ALL
        SELECT g FROM generate_series(e."startsAt", least(now() + make_interval(mins => e."remindMin") + interval '1 hour', coalesce(e."repeatUntil", 'infinity'::timestamptz)),
                                      familychat.fc_repeat_interval(e.repeat)) g WHERE e.repeat <> 'NONE'
      ) x
      -- the reminder moment (start minus the lead time) has passed in the last 10 minutes (so a short outage still delivers), and the event is not over
      WHERE x.s - make_interval(mins => e."remindMin") <= now()
        AND x.s - make_interval(mins => e."remindMin") > now() - interval '10 minutes'
        AND x.s + (e."endsAt" - e."startsAt") > now()
    ) occ
    WHERE e."remindMin" IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM "ReminderSent" rs WHERE rs."eventId" = e.id AND rs.occurrence = occ.s)
  LOOP
    INSERT INTO "ReminderSent" ("eventId", occurrence) VALUES (r.id, r.occurrence) ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count = 0 THEN CONTINUE; END IF;   -- another run got there first
    v_n_events := v_n_events + 1; v_count := 0;
    v_title := '📅 ' || r.title;
    FOR v_rec IN
      SELECT u.id, u."pushToken" FROM "User" u
      WHERE u."isActive" AND NOT u."isBot" AND u."pushToken" IS NOT NULL AND u."notifyMessages" = true
        AND (r.scope = 'FAMILY' OR u.id = r."createdBy")
    LOOP
      BEGIN
        PERFORM net.http_post(
          url := 'https://exp.host/--/api/v2/push/send',
          body := jsonb_build_object('to', v_rec."pushToken", 'title', v_title, 'body', familychat.fc_reminder_text(r."remindMin"),
                                     'sound', 'default', 'data', jsonb_build_object('type', 'reminder', 'eventId', r.id)),
          headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb);
        v_count := v_count + 1; v_n_push := v_n_push + 1;
      EXCEPTION WHEN OTHERS THEN NULL;  -- one bad token must not stop the others
      END;
    END LOOP;
    UPDATE "ReminderSent" SET recipients = v_count WHERE "eventId" = r.id AND occurrence = r.occurrence;
  END LOOP;
  RETURN jsonb_build_object('events', v_n_events, 'pushes', v_n_push);
END;
$function$;
REVOKE ALL ON FUNCTION familychat.fc_send_reminders() FROM PUBLIC, anon, authenticated;

-- housekeeping: forget sent-reminder rows older than 30 days
DO $$ BEGIN PERFORM cron.unschedule('fc-send-reminders'); EXCEPTION WHEN OTHERS THEN NULL; END $$;
SELECT cron.schedule('fc-send-reminders', '* * * * *', $$select familychat.fc_send_reminders()$$);
DO $$ BEGIN PERFORM cron.unschedule('fc-purge-reminders'); EXCEPTION WHEN OTHERS THEN NULL; END $$;
SELECT cron.schedule('fc-purge-reminders', '41 3 * * *', $$delete from familychat."ReminderSent" where "sentAt" < now() - interval '30 days'$$);
