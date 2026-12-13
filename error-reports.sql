-- Error reports from the apps. Written only through fc_report_error (scrubbed by the app, size-capped and rate-limited here).
-- Read with the service connection only; no client can select from the table.
CREATE TABLE IF NOT EXISTS familychat."ErrorReport" (
  id          bigserial PRIMARY KEY,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "userId"    text,
  source      text NOT NULL DEFAULT 'mobile',        -- mobile | desktop
  kind        text NOT NULL DEFAULT 'error',         -- fatal | error | boundary | manual
  auto        boolean NOT NULL DEFAULT true,         -- false = the person pressed Report
  message     text NOT NULL,
  stack       text,
  screen      text,
  "appVersion" text,
  "updateId"  text,
  device      jsonb,
  log         jsonb,                                  -- recent log lines (scrubbed)
  note        text,                                   -- what the person said they were doing
  fingerprint text,                                   -- groups the same error together
  status      text NOT NULL DEFAULT 'new',            -- new | fixing | fixed | ignored
  CONSTRAINT "ErrorReport_status_check" CHECK (status IN ('new','fixing','fixed','ignored'))
);
CREATE INDEX IF NOT EXISTS "ErrorReport_created" ON familychat."ErrorReport" ("createdAt" DESC);
CREATE INDEX IF NOT EXISTS "ErrorReport_fp" ON familychat."ErrorReport" (fingerprint, "createdAt" DESC);
ALTER TABLE familychat."ErrorReport" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON familychat."ErrorReport" FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fc_report_error(p_report jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE
  v_me text := auth.uid()::text; v_msg text; v_fp text; v_n int; v_auto boolean := coalesce((p_report->>'auto')::boolean, true);
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'Sign in first'; END IF;
  v_msg := left(coalesce(nullif(btrim(p_report->>'message'), ''), '(no message)'), 2000);
  -- rate limit: 30 automatic reports per hour per person (manual ones always go through, up to 20/hour)
  SELECT count(*) INTO v_n FROM "ErrorReport" WHERE "userId" = v_me AND "createdAt" > now() - interval '1 hour' AND auto = v_auto;
  IF v_n >= (CASE WHEN v_auto THEN 30 ELSE 20 END) THEN RETURN jsonb_build_object('ok', true, 'skipped', 'rate limit'); END IF;
  v_fp := md5(left(regexp_replace(v_msg, '[0-9]+', '#', 'g'), 300) || coalesce(left(p_report->>'screen', 60), ''));
  -- the same automatic error from the same person within 10 minutes is counted once
  IF v_auto AND EXISTS (SELECT 1 FROM "ErrorReport" WHERE "userId" = v_me AND fingerprint = v_fp AND "createdAt" > now() - interval '10 minutes') THEN
    RETURN jsonb_build_object('ok', true, 'skipped', 'duplicate');
  END IF;
  INSERT INTO "ErrorReport" ("userId", source, kind, auto, message, stack, screen, "appVersion", "updateId", device, log, note, fingerprint)
  VALUES (v_me, left(coalesce(p_report->>'source', 'mobile'), 20), left(coalesce(p_report->>'kind', 'error'), 20), v_auto, v_msg,
          left(p_report->>'stack', 8000), left(p_report->>'screen', 120), left(p_report->>'appVersion', 40), left(p_report->>'updateId', 80),
          CASE WHEN jsonb_typeof(p_report->'device') = 'object' THEN p_report->'device' END,
          CASE WHEN jsonb_typeof(p_report->'log') = 'array' THEN (SELECT jsonb_agg(left(x, 600)) FROM (SELECT jsonb_array_elements_text(p_report->'log') x LIMIT 60) t) END,
          left(p_report->>'note', 1500), v_fp);
  -- keep the table small: 90 days
  DELETE FROM "ErrorReport" WHERE "createdAt" < now() - interval '90 days' AND random() < 0.02;
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.fc_report_error(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fc_report_error(jsonb) TO authenticated;
