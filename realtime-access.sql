-- Makes Supabase Realtime (postgres_changes) deliver to signed-in users.
-- Realtime evaluates each change as the subscriber: the role needs USAGE on the schema and SELECT on the table,
-- and Row Level Security then limits what each user actually receives. Without these grants nothing was ever
-- delivered, so the desktop app (which relied only on this feed) never got messages live, and mobile only got
-- them through the per-chat broadcast channel.
--
-- Safe because: every table below has RLS enabled with participant-only SELECT policies, anon gets nothing, and
-- the helper functions in familychat are now un-callable by clients (they're only used inside SECURITY DEFINER
-- functions that run as the owner).
--
-- ROLLBACK:
--   REVOKE SELECT ON familychat."Message", familychat."MessageReaction", familychat."MessageStatus",
--                    familychat."Conversation" FROM authenticated;
--   REVOKE USAGE ON SCHEMA familychat FROM authenticated;

BEGIN;

GRANT USAGE ON SCHEMA familychat TO authenticated;
GRANT SELECT ON familychat."Message", familychat."MessageReaction", familychat."MessageStatus",
                familychat."Conversation" TO authenticated;

-- With schema USAGE granted, any function in familychat that is executable by PUBLIC (the default) could be
-- called directly. The helpers (fc_is_group_admin, fc_ensure_group_admin, fc_privacy_ok, fc_require_active,
-- the push trigger) must only ever run from inside the public.fc_* functions.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA familychat FROM PUBLIC, anon, authenticated;

COMMIT;
