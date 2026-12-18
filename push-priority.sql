-- Late alerts: send every push as high priority (Android may hold normal ones while the phone sleeps),
-- and check all-day task reminders every minute instead of every 10.
DO $patch$
DECLARE f text; d text;
BEGIN
  FOREACH f IN ARRAY ARRAY['familychat.send_push_notification()', 'familychat.fc_send_reminders()', 'familychat.fc_send_task_reminders()'] LOOP
    d := pg_get_functiondef(f::regprocedure);
    IF d ~ '''priority'', ''high''' THEN CONTINUE; END IF;   -- already patched
    IF d !~ '''sound'',\s*''default''' THEN RAISE EXCEPTION '% is not the expected version', f; END IF;
    EXECUTE regexp_replace(d, '''sound'',\s*''default''', '''sound'', ''default'', ''priority'', ''high''', 'g');
  END LOOP;
END $patch$;

SELECT cron.schedule('fc-send-task-reminders', '* * * * *', $$select familychat.fc_send_task_reminders()$$);
