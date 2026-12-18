-- Meeting prep and follow-up from Google Calendar. Apply ONLY after the google function with /meetings is deployed.
-- Needs jarvis-checkins.sql and google.sql. The function reads the events; these decide who and send the alert.
CREATE OR REPLACE FUNCTION public.meeting_users() RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
  SELECT coalesce(array_agg(DISTINCT g."userId"), '{}') FROM "GoogleAccount" g
  WHERE g.status = 'ok' AND 'https://www.googleapis.com/auth/calendar.events' = ANY (g.scopes)
    AND (familychat.jarvis_checkin_ok(g."userId", 'meeting_prep') OR familychat.jarvis_checkin_ok(g."userId", 'meeting_after'))
    AND (now() AT TIME ZONE familychat.task_tz(g."userId"))::time BETWEEN '07:25' AND '19:30'
$$;
CREATE OR REPLACE FUNCTION public.meeting_alert(p_user text, p_title text, p_start timestamptz, p_end timestamptz) RETURNS int
LANGUAGE sql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
  SELECT familychat.jarvis_meeting_alert(p_user, p_title, p_start, p_end)
$$;
REVOKE ALL ON FUNCTION public.meeting_users(), public.meeting_alert(text, text, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.meeting_users(), public.meeting_alert(text, text, timestamptz, timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION familychat.meetings_kick() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
BEGIN
  IF cardinality(public.meeting_users()) > 0 THEN PERFORM familychat.google_call('/meetings', '{}'::jsonb); END IF;
END $$;
REVOKE ALL ON FUNCTION familychat.meetings_kick() FROM PUBLIC, anon, authenticated;
SELECT cron.unschedule('jarvis-meetings') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'jarvis-meetings');
SELECT cron.schedule('jarvis-meetings', '*/5 * * * *', $$SELECT familychat.meetings_kick();$$);
