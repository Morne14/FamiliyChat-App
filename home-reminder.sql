-- Nightly "the alarm is still off" reminder (apply after home-automation.sql).
-- At the set time (default 23:00, house time zone), if the alarm is disarmed and the hub is online, every adult gets
-- one Jarvis message, naming any doors/windows still open and offering the "Goodnight" scene if there is one.
-- Only once per night. The owner can change the time or switch it off (NULL).

ALTER TABLE familychat."HomeSettings" ADD COLUMN IF NOT EXISTS "armReminder" time DEFAULT '23:00';
ALTER TABLE familychat."HomeSettings" ADD COLUMN IF NOT EXISTS "armReminderSentOn" date;

CREATE OR REPLACE FUNCTION familychat.home_arm_reminder() RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
DECLARE st "HomeSettings"; v_local timestamp; v_day date; a "HomeDevice"; v_open text; v_scene text;
BEGIN
  SELECT * INTO st FROM "HomeSettings" WHERE id = 1 FOR UPDATE;
  IF st."armReminder" IS NULL THEN RETURN false; END IF;
  v_local := now() AT TIME ZONE st.tz;
  -- a reminder late in the evening belongs to "tonight"; one after midnight (e.g. 00:30) too
  v_day := (v_local - interval '6 hours')::date;
  IF st."armReminderSentOn" = v_day THEN RETURN false; END IF;
  -- within 15 minutes after the reminder time (works across midnight, e.g. 23:55)
  IF mod(extract(epoch FROM v_local::time - st."armReminder")::int + 86400, 86400) > 900 THEN RETURN false; END IF;
  SELECT d.* INTO a FROM "HomeDevice" d JOIN "HomeHub" h ON h.id = d."hubId" WHERE d.kind = 'alarm' AND NOT d.hidden AND h.online LIMIT 1;
  IF NOT FOUND OR a.state->>'state' <> 'disarmed' THEN RETURN false; END IF;
  UPDATE "HomeSettings" SET "armReminderSentOn" = v_day WHERE id = 1;
  SELECT string_agg(name, ', ' ORDER BY name) INTO v_open FROM "HomeDevice" WHERE "hubId" = a."hubId" AND kind = 'zone' AND NOT hidden AND (state->>'open')::boolean;
  SELECT name INTO v_scene FROM "HomeScene" WHERE lower(name) IN ('goodnight', 'good night', 'night') LIMIT 1;
  PERFORM familychat.home_alert('🔓 It''s ' || to_char(v_local, 'HH24:MI') || ' and the alarm is still off.' ||
    coalesce(' Still open: ' || v_open || '.', '') ||
    CASE WHEN v_scene IS NOT NULL THEN ' Tap "' || v_scene || '" in the Home tab, or tell me "run ' || v_scene || '".' ELSE ' Arm it in the Home tab, or tell me "arm stay".' END, 'reminder');
  INSERT INTO "HomeEvent" ("hubId", kind, message) VALUES (a."hubId", 'automation', 'Reminder: alarm still off at ' || to_char(v_local, 'HH24:MI'));
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION familychat.home_arm_reminder() FROM PUBLIC, anon, authenticated;

-- piggy-back on the every-minute schedule runner
CREATE OR REPLACE FUNCTION familychat.home_minute() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
BEGIN
  PERFORM familychat.home_run_schedules();
  BEGIN PERFORM familychat.home_arm_reminder(); EXCEPTION WHEN OTHERS THEN RAISE WARNING 'arm reminder: %', SQLERRM; END;
  BEGIN PERFORM familychat.home_deliver_held(); EXCEPTION WHEN OTHERS THEN RAISE WARNING 'held alerts: %', SQLERRM; END;
END $$;
REVOKE ALL ON FUNCTION familychat.home_minute() FROM PUBLIC, anon, authenticated;
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'home-schedules';
SELECT cron.schedule('home-schedules', '* * * * *', $$SELECT familychat.home_minute();$$);

-- owner: change the time ('23:30') or switch it off (NULL / '')
CREATE OR REPLACE FUNCTION public.fc_home_set_arm_reminder(p_time text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := familychat.home_require_adult();
BEGIN
  IF familychat.jarvis_level(v_me) <> 'owner' THEN RAISE EXCEPTION 'Only the family owner can change the reminder'; END IF;
  IF coalesce(p_time, '') <> '' AND p_time !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'Time must look like 23:00'; END IF;
  UPDATE "HomeSettings" SET "armReminder" = nullif(p_time, '')::time WHERE id = 1;
END $$;
REVOKE ALL ON FUNCTION public.fc_home_set_arm_reminder(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fc_home_set_arm_reminder(text) TO authenticated;

-- the app shows/edits it with the other automations
CREATE OR REPLACE FUNCTION public.fc_home_arm_reminder_time() RETURNS text LANGUAGE sql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
  SELECT CASE WHEN familychat.home_require_adult() IS NOT NULL THEN to_char("armReminder", 'HH24:MI') END FROM familychat."HomeSettings" WHERE id = 1
$$;
REVOKE ALL ON FUNCTION public.fc_home_arm_reminder_time() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fc_home_arm_reminder_time() TO authenticated;
