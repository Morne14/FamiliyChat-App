-- Home activity history: search a year of events (adults only). Applied after home.sql.
-- Filters (all optional): kind group, device, person, day (in the asker's time zone), text search. Paged by id.
CREATE INDEX IF NOT EXISTS home_event_device ON familychat."HomeEvent" ("deviceId", id DESC);
CREATE INDEX IF NOT EXISTS home_event_user ON familychat."HomeEvent" ("userId", id DESC);

CREATE OR REPLACE FUNCTION public.fc_home_history(p_before bigint DEFAULT NULL, p_group text DEFAULT NULL, p_device text DEFAULT NULL,
  p_user text DEFAULT NULL, p_day date DEFAULT NULL, p_search text DEFAULT NULL, p_limit int DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := familychat.home_require_adult(); v_tz text; v_kinds text[]; v_rows jsonb; v_n int := greatest(1, least(coalesce(p_limit, 50), 200));
BEGIN
  SELECT coalesce("timeZone", 'America/Toronto') INTO v_tz FROM "User" WHERE id = v_me;
  -- groups the app shows as filter chips
  v_kinds := CASE p_group
    WHEN 'alarm' THEN ARRAY['alarm', 'security']
    WHEN 'doors' THEN ARRAY['zone', 'lock']
    WHEN 'commands' THEN ARRAY['command', 'automation']
    WHEN 'problems' THEN ARRAY['error', 'hub']
    ELSE CASE WHEN nullif(p_group, '') IS NULL THEN NULL ELSE ARRAY[p_group] END END;   -- (CASE x WHEN NULL never matches)
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'message', e.message, 'at', e."createdAt",
           'deviceId', e."deviceId", 'by', u.name, 'byId', e."userId") ORDER BY e.id DESC), '[]')
    INTO v_rows
    FROM (SELECT * FROM "HomeEvent" e
          WHERE (p_before IS NULL OR e.id < p_before)
            AND (v_kinds IS NULL OR e.kind = ANY (v_kinds))
            AND (p_device IS NULL OR e."deviceId" = p_device)
            AND (p_user IS NULL OR e."userId" = p_user)
            AND (p_day IS NULL OR (e."createdAt" AT TIME ZONE v_tz)::date = p_day)
            AND (nullif(btrim(p_search), '') IS NULL OR e.message ILIKE '%' || replace(replace(btrim(p_search), '%', '\%'), '_', '\_') || '%')
          ORDER BY e.id DESC LIMIT v_n) e
    LEFT JOIN "User" u ON u.id = e."userId";
  RETURN jsonb_build_object('events', v_rows,
    'nextBefore', CASE WHEN jsonb_array_length(v_rows) = v_n THEN (v_rows->(v_n - 1)->>'id')::bigint END,
    -- for the filter pickers
    'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) ORDER BY name), '[]') FROM "User"
               WHERE id IN (SELECT DISTINCT "userId" FROM "HomeEvent" WHERE "userId" IS NOT NULL)),
    'devices', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'kind', kind) ORDER BY "sortOrder", name), '[]') FROM "HomeDevice" WHERE NOT hidden));
END $$;
REVOKE ALL ON FUNCTION public.fc_home_history(bigint, text, text, text, date, text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fc_home_history(bigint, text, text, text, date, text, int) TO authenticated;
