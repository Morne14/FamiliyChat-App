-- Expired statuses were never removed: rows (and their view records) piled up forever (9 of 10 were stale).
-- Statuses expire after 24h; this deletes ones that expired more than a day ago. Uploaded status photos live in
-- Storage and cannot be deleted from SQL (Supabase blocks it) — those files remain until removed via the Storage API.

BEGIN;

CREATE OR REPLACE FUNCTION familychat.fc_purge_expired_statuses() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE n integer;
BEGIN
  DELETE FROM "StatusView" WHERE "statusId" IN (SELECT id FROM "Status" WHERE "expiresAt" < NOW() - INTERVAL '1 day');
  DELETE FROM "Status" WHERE "expiresAt" < NOW() - INTERVAL '1 day';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END; $$;
REVOKE EXECUTE ON FUNCTION familychat.fc_purge_expired_statuses() FROM PUBLIC, anon, authenticated;

-- Also purge opportunistically whenever someone posts a status, so cleanup happens even without a scheduler.
CREATE OR REPLACE FUNCTION public.fc_create_status(
  p_type text, p_content text DEFAULT NULL, p_bg_color text DEFAULT NULL, p_font text DEFAULT NULL, p_media_url text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth'
AS $function$
DECLARE v_id text; v_result JSONB;
BEGIN
  PERFORM familychat.fc_require_active();
  PERFORM familychat.fc_purge_expired_statuses();
  INSERT INTO "Status" (id, "userId", type, content, "mediaUrl", "bgColor", font, "expiresAt", "createdAt")
  VALUES (gen_random_uuid()::text, auth.uid()::text, p_type, p_content, p_media_url, p_bg_color, p_font, NOW() + INTERVAL '24 hours', NOW())
  RETURNING id INTO v_id;
  SELECT row_to_json(s)::jsonb INTO v_result FROM "Status" s WHERE s.id = v_id;
  RETURN v_result;
END;
$function$;

COMMIT;
