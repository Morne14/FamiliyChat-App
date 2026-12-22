-- "Report a problem": a comment plus up to 3 screenshots from the app, stored where only the developer (service connection) can read them.
-- Screenshots are shrunk on the phone (about 1000 px, JPEG) and kept as base64 text for 30 days.
CREATE TABLE IF NOT EXISTS familychat."ErrorShot" (
  id          bigserial PRIMARY KEY,
  "reportId"  bigint NOT NULL REFERENCES familychat."ErrorReport"(id) ON DELETE CASCADE,
  "userId"    text NOT NULL,
  mime        text NOT NULL DEFAULT 'image/jpeg',
  data        text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "ErrorShot_mime" CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  CONSTRAINT "ErrorShot_size" CHECK (length(data) <= 1500000)
);
CREATE INDEX IF NOT EXISTS "ErrorShot_report" ON familychat."ErrorShot" ("reportId");
ALTER TABLE familychat."ErrorShot" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON familychat."ErrorShot" FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fc_report_problem(p_report jsonb, p_shots jsonb DEFAULT '[]') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_res jsonb; v_id bigint; x jsonb; v_n int := 0; v_mime text; v_data text;
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'Sign in first'; END IF;
  PERFORM familychat.fc_require_active();
  IF jsonb_typeof(p_report) <> 'object' THEN RAISE EXCEPTION 'Nothing to send'; END IF;
  IF btrim(coalesce(p_report->>'note', '')) = '' AND jsonb_array_length(CASE WHEN jsonb_typeof(p_shots) = 'array' THEN p_shots ELSE '[]'::jsonb END) = 0 THEN
    RAISE EXCEPTION 'Add a comment or a screenshot'; END IF;
  v_res := public.fc_report_error(p_report || '{"auto": false, "kind": "manual"}'::jsonb);
  IF v_res ? 'skipped' THEN RAISE EXCEPTION 'Too many reports in the last hour. Try again later.'; END IF;
  SELECT id INTO v_id FROM "ErrorReport" WHERE "userId" = v_me AND auto = false ORDER BY id DESC LIMIT 1;
  IF jsonb_typeof(p_shots) = 'array' THEN
    FOR x IN SELECT * FROM jsonb_array_elements(p_shots) LOOP
      EXIT WHEN v_n >= 3;
      v_mime := coalesce(x->>'mime', 'image/jpeg'); v_data := x->>'data';
      IF v_mime NOT IN ('image/jpeg', 'image/png', 'image/webp') THEN RAISE EXCEPTION 'Only picture files can be attached'; END IF;
      IF v_data IS NULL OR v_data !~ '^[A-Za-z0-9+/=]+$' THEN RAISE EXCEPTION 'That screenshot could not be read'; END IF;
      IF length(v_data) > 1500000 THEN RAISE EXCEPTION 'A screenshot is too large (limit about 1 MB)'; END IF;
      INSERT INTO "ErrorShot" ("reportId", "userId", mime, data) VALUES (v_id, v_me, v_mime, v_data);
      v_n := v_n + 1;
    END LOOP;
  END IF;
  DELETE FROM "ErrorShot" WHERE "createdAt" < now() - interval '30 days' AND random() < 0.05;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'shots', v_n);
END $$;
REVOKE ALL ON FUNCTION public.fc_report_problem(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fc_report_problem(jsonb, jsonb) TO authenticated;
