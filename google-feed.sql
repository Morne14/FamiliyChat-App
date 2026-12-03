-- Each person's Google Calendar "secret address in iCal format", kept on their account so every device (phone, desktop) shows the same calendar.
-- The link is a secret: the table is closed to direct access and only the owner can read or change their own link through these functions.
CREATE TABLE IF NOT EXISTS familychat."UserFeed" (
  "userId" text PRIMARY KEY, url text NOT NULL, "updatedAt" timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE familychat."UserFeed" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON familychat."UserFeed" FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.fc_get_google_feed() RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN (SELECT url FROM "UserFeed" WHERE "userId" = auth.uid()::text);
END; $function$;

CREATE OR REPLACE FUNCTION public.fc_set_google_feed(p_url text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_me text := auth.uid()::text; v text := btrim(coalesce(p_url, ''));
BEGIN
  PERFORM familychat.fc_require_active();
  IF v = '' THEN DELETE FROM "UserFeed" WHERE "userId" = v_me; RETURN; END IF;
  IF v !~* '^https://[^[:space:]]+$' OR length(v) > 2000 THEN RAISE EXCEPTION 'That does not look like a calendar link'; END IF;
  INSERT INTO "UserFeed" ("userId", url) VALUES (v_me, v) ON CONFLICT ("userId") DO UPDATE SET url = excluded.url, "updatedAt" = now();
END; $function$;

REVOKE ALL ON FUNCTION public.fc_get_google_feed(), public.fc_set_google_feed(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fc_get_google_feed(), public.fc_set_google_feed(text) TO authenticated;
