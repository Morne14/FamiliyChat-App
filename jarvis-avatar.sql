-- Jarvis's profile picture: anyone signed in can read it, only an admin can change it.
CREATE OR REPLACE FUNCTION public.fc_jarvis_avatar() RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path = familychat, public, auth AS $$
  SELECT avatar FROM "User" WHERE id = 'jarvis';
$$;

CREATE OR REPLACE FUNCTION public.fc_admin_set_jarvis_avatar(p_url text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = familychat, public, auth AS $$
DECLARE v_me text := auth.uid()::text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "User" WHERE id = v_me AND role = 'ADMIN') THEN RAISE EXCEPTION 'Admin only'; END IF;
  -- only a picture already uploaded to the avatar bucket by this admin
  IF p_url IS NOT NULL AND p_url NOT LIKE '%/familychat-avatars/' || v_me || '/%' THEN RAISE EXCEPTION 'Invalid picture'; END IF;
  UPDATE "User" SET avatar = p_url, "updatedAt" = NOW() WHERE id = 'jarvis';
END; $$;

REVOKE ALL ON FUNCTION public.fc_jarvis_avatar() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fc_admin_set_jarvis_avatar(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fc_jarvis_avatar() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fc_admin_set_jarvis_avatar(text) TO authenticated;
