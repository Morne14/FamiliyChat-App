-- Security hardening (13 Dec 2026). Least privilege only; no behaviour change for the apps.
-- 1. The wallet tables share this project and the anon key ships inside the phone app. Row security already limits everyone to their own rows,
--    but anon should have no access at all, and nobody needs TRUNCATE / TRIGGER / REFERENCES from a client.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['holdings','keystores','price_alerts','security_settings','watchlist'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
      EXECUTE format('REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.%I FROM authenticated', t);
    END IF;
  END LOOP;
END $$;
-- 2. Internal helpers that nobody should call from a client
REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION familychat.fc_bot_auth(text) FROM PUBLIC, anon, authenticated;   -- only the bot RPCs (which run as owner) call it
