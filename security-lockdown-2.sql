-- Security lockdown (Dec 2026 audit).
-- 1. Storage reads were open to ANY signed-in account, including a stranger who signs up with the public app key and is still
--    waiting for approval. Reads now require an approved (active) family member.
CREATE OR REPLACE FUNCTION familychat.fc_is_active_user() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'familychat' AS $$
  SELECT EXISTS (SELECT 1 FROM "User" WHERE id = auth.uid()::text AND "isActive" = true)
$$;
REVOKE ALL ON FUNCTION familychat.fc_is_active_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION familychat.fc_is_active_user() TO authenticated;

DROP POLICY IF EXISTS storage_avatar_select_auth ON storage.objects;
DROP POLICY IF EXISTS storage_media_select ON storage.objects;
DROP POLICY IF EXISTS storage_status_select ON storage.objects;
CREATE POLICY storage_avatar_select_auth ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'familychat-avatars' AND familychat.fc_is_active_user());
CREATE POLICY storage_media_select ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'familychat-media' AND familychat.fc_is_active_user());
CREATE POLICY storage_status_select ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'familychat-status' AND familychat.fc_is_active_user());

-- Uploads by a not-yet-approved account would also let a stranger fill the family's storage; require approval for writes too.
DROP POLICY IF EXISTS fc_media_write ON storage.objects;
CREATE POLICY fc_media_write ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id IN ('familychat-media','familychat-status') AND (storage.foldername(name))[2] = auth.uid()::text AND familychat.fc_is_active_user());
DROP POLICY IF EXISTS fc_avatar_write ON storage.objects;
CREATE POLICY fc_avatar_write ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'familychat-avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

-- 2. Functions that did not need to be callable with just the public key.
REVOKE ALL ON FUNCTION familychat.fc_send_due_scheduled() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION familychat.fc_is_admin(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION familychat.fc_is_admin(text) TO authenticated;
-- 3. SECURITY DEFINER trigger function without a pinned search_path.
ALTER FUNCTION familychat.send_push_notification() SET search_path TO 'familychat', 'public', 'net', 'extensions';

-- 4. User-only RPCs no longer callable with just the public key (they already reject callers without a login; this is defence in depth).
--    Bot RPCs (fc_bot_*) stay open on purpose: bots authenticate with their own token, not a login.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname IN ('fc_add_bot_to_chat','fc_cancel_scheduled_message','fc_create_bot','fc_get_or_create_saved','fc_get_scheduled_messages',
             'fc_list_bots','fc_regenerate_bot_token','fc_reset_chat_order','fc_revoke_bot','fc_schedule_message','fc_set_chat_order','fc_start_bot_chat','fc_update_bot')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', r.sig);
  END LOOP;
END $$;
