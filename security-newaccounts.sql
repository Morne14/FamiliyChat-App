-- Limits for brand-new (not yet approved) accounts, because the project allows open sign-ups and the wallet app shares it.
-- 1. An unapproved FamilyChat account can only reach the few calls it needs to show "waiting for approval" and set up a profile.
--    Wallet users and anonymous callers are untouched (only fc_* calls from a FamilyChat user who is not approved are blocked).
CREATE OR REPLACE FUNCTION public.fc_pre_request() RETURNS void LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_uid text := auth.uid()::text; v_path text := current_setting('request.path', true);
BEGIN
  IF v_uid IS NULL OR v_path IS NULL OR v_path NOT LIKE '/rpc/fc\_%' THEN RETURN; END IF;
  IF substr(v_path, 6) IN ('fc_get_me', 'fc_update_profile', 'fc_update_push_token', 'fc_update_last_seen', 'fc_report_error', 'fc_health') THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM "User" WHERE id = v_uid AND NOT "isActive") THEN
    RAISE EXCEPTION 'Your account is waiting for approval' USING ERRCODE = '42501';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.fc_pre_request() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fc_pre_request() TO anon, authenticated, authenticator, service_role;
ALTER ROLE authenticator SET pgrst.db_pre_request = 'public.fc_pre_request';
NOTIFY pgrst, 'reload config';

-- 2. Sign-up throttle: at most 20 new logins an hour project-wide (stops mass account creation; normal use is a few a month)
CREATE OR REPLACE FUNCTION public.fc_signup_throttle() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'auth', 'public' AS $$
BEGIN
  IF (SELECT count(*) FROM auth.users WHERE created_at > now() - interval '1 hour') >= 20 THEN
    RAISE EXCEPTION 'Too many sign-ups right now, please try again later';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fc_signup_throttle() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS fc_signup_throttle ON auth.users;
CREATE TRIGGER fc_signup_throttle BEFORE INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.fc_signup_throttle();

-- 3. Only approved people can upload avatars (media uploads already required it)
ALTER POLICY fc_avatar_write ON storage.objects WITH CHECK (bucket_id = 'familychat-avatars' AND (storage.foldername(name))[1] = auth.uid()::text AND familychat.fc_is_active_user());
