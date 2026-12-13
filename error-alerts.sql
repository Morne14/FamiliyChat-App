-- Tells the developer (Morne) in his Jarvis chat when new error reports arrive. Checked every 5 minutes; silent when there is nothing new.
ALTER TABLE familychat."ErrorReport" ADD COLUMN IF NOT EXISTS "notifiedAt" timestamptz;
UPDATE familychat."ErrorReport" SET "notifiedAt" = now() WHERE "notifiedAt" IS NULL;   -- existing rows are not news

CREATE TABLE IF NOT EXISTS familychat."ErrorAlertConfig" (
  "userId" text PRIMARY KEY, enabled boolean NOT NULL DEFAULT true, "ignoreUsers" text[] NOT NULL DEFAULT '{}'
);
ALTER TABLE familychat."ErrorAlertConfig" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON familychat."ErrorAlertConfig" FROM PUBLIC, anon, authenticated;
INSERT INTO familychat."ErrorAlertConfig" ("userId", "ignoreUsers")
VALUES ('3a7b2485-b513-45ff-ab5f-e2569df4ddfd', ARRAY['e17db99b-4fec-486f-9a26-36d0da22f08e'])   -- Morne; the zz test account is not news
ON CONFLICT ("userId") DO NOTHING;

CREATE OR REPLACE FUNCTION familychat.jarvis_error_alerts() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE c record; v_text text; v_n int; v_people int; v_lines text; v_sent int := 0;
BEGIN
  FOR c IN SELECT * FROM "ErrorAlertConfig" WHERE enabled LOOP
    SELECT count(*), count(DISTINCT "userId") INTO v_n, v_people FROM "ErrorReport"
      WHERE "notifiedAt" IS NULL AND NOT ("userId" = ANY(c."ignoreUsers"));
    IF v_n = 0 THEN CONTINUE; END IF;
    SELECT string_agg(l, E'\n') INTO v_lines FROM (
      SELECT '• ' || CASE WHEN bool_or(NOT auto) THEN '✍️ ' WHEN bool_or(kind IN ('fatal','boundary')) THEN '💥 ' ELSE '' END
             || left(regexp_replace((array_agg(message ORDER BY id DESC))[1], E'[\\r\\n]+', ' ', 'g'), 90)
             || ' · ' || coalesce((array_agg(screen ORDER BY id DESC))[1], '?') || ' · ×' || count(*) AS l, max(id) mid
      FROM "ErrorReport" WHERE "notifiedAt" IS NULL AND NOT ("userId" = ANY(c."ignoreUsers"))
      GROUP BY fingerprint ORDER BY max(id) DESC LIMIT 5) t;
    v_text := '🛠 ' || v_n || ' new error report' || CASE WHEN v_n = 1 THEN '' ELSE 's' END || ' from ' || v_people || ' ' || CASE WHEN v_people = 1 THEN 'person' ELSE 'people' END
              || E'\n' || v_lines || E'\n\nTell Claude: "check error reports" and it will read the details and fix them.';
    PERFORM jarvis_post(jarvis_dm(c."userId"), v_text);
    v_sent := v_sent + 1;
  END LOOP;
  UPDATE "ErrorReport" SET "notifiedAt" = now() WHERE "notifiedAt" IS NULL;
  RETURN v_sent;
END $$;
REVOKE ALL ON FUNCTION familychat.jarvis_error_alerts() FROM PUBLIC, anon, authenticated;
SELECT cron.unschedule('jarvis-error-alerts') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'jarvis-error-alerts');
SELECT cron.schedule('jarvis-error-alerts', '*/5 * * * *', $$SELECT familychat.jarvis_error_alerts();$$);
