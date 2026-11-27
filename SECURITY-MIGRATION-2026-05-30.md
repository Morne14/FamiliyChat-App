# Security migration — 2026-05-30

Applied to Supabase project `pzbgpvihuqdhsoseiqko` (shared by FamilyChat + crypto wallet).
All changes applied in a single transaction, then verified by logging in as a real user.

## Context

FamilyChat and the crypto wallet share ONE Supabase project, separated only by schema:
- `public` → crypto wallet (`holdings`, `keystores`, `price_alerts`, `security_settings`, `watchlist`)
- `familychat` → chat app

The FamilyChat APK ships a public anon key for this project, so RLS correctness matters.

## Pre-migration audit

**Crypto tables — verified safe, no action needed:**
- RLS enabled on all 5, each with a restrictive `auth.uid() = user_id` policy
- All tables empty (0 rows)
- Confirmed by calling the REST API with the APK's anon key: all returned `[]`

**Claim investigated and disproved:** that a shared `familychat_app` DB credential plus
`SET app.account_id = '<uuid>'` session-variable RLS allowed reading anyone's messages.
- No role matching `familychat`/`app` exists in `pg_roles`
- No policy anywhere references `current_setting()`
- Every policy keys off `auth.uid()`, derived from the signed JWT (not client-settable)

**Live exploit test (before fixes):** logged in as a real low-privilege user and called
`fc_get_messages` on a conversation they were not a participant of (6 messages present)
→ returned `[]`. Blocked by two layers: the `familychat` schema is not exposed via
PostgREST, and the `fc_*` RPCs check participation correctly.

## Bugs found and fixed (were latent — would go live if `familychat` were ever exposed)

1. `Message.msg_select` — tautology `cp."conversationId" = cp."conversationId"`
   → fixed to `cp."conversationId" = "Message"."conversationId"`
2. `Message.msg_update` — same tautology → fixed
3. `ConversationParticipant.cp_select` — tautology on `cp2` → fixed to correlate on the outer row
4. `Conversation.conv_select` — `cp."conversationId" = cp.id` → fixed to `= "Conversation".id`
5. `Conversation.conv_update` — same → fixed
6. `User.users_select` was `USING (true)` (every column of every user readable)
   → scoped to self + users sharing a conversation
7. Dropped legacy columns from `familychat."User"`: `passwordHash` (19 rows populated),
   `passwordResetToken`, `passwordResetExpires` — leftovers from the pre-Supabase backend
8. `RefreshToken` and `ChildContactApproval` had RLS OFF (both empty) → RLS enabled
9. `PinnedMessage` had RLS ON with zero policies (deny-all) → participant-scoped policy added

`familychat.handle_new_auth_user()` was rewritten first, since it inserted `''` into the
NOT NULL `passwordHash` column and would have broken signup once that column was dropped.

## Post-migration verification

Logged in as a real user and confirmed:
- `fc_get_me` → OK
- `fc_get_conversations` → 3 conversations
- `fc_get_messages` on own conversation → 40 messages
- `fc_get_messages` on someone else's conversation → **blocked**
- `fc_search_users` → 18 users
- No tautologies remain; `users_select` no longer `true`; legacy columns gone;
  RLS on for every `familychat` table

## Recommendation (not yet done)

Move the crypto wallet to its **own Supabase project**. Schema separation is correct today,
but a chat app's publicly-shipped anon key should not share a blast radius with wallet data.
The crypto tables are still empty — cheapest possible moment to split.

---

# Storage lockdown — 2026-10-24

## The problem

All three storage buckets (`familychat-media`, `familychat-avatars`, `familychat-status`)
were **public**, and two `storage.objects` SELECT policies granted the `public` role read
access. Verified by downloading a real family photo from a private chat with no apikey, no
token and no login: `HTTP 200`, 179,618 bytes.

URLs contain random UUIDs, so they can't be guessed — but that is obscurity, not access
control. A forwarded or logged URL stays fetchable forever, and no password change revokes it.

## What changed

**Database** (single transaction):
1. Created `storage_avatar_select_auth` (authenticated, avatars) — avatars had *no*
   authenticated SELECT policy, so dropping the public ones first would have broken avatars.
2. Dropped `media read public` (role `public`, covered media + avatars).
3. Dropped `storage_avatar_select` (role `public`, avatars).
4. Set `public = false` on all three buckets.

Remaining SELECT policies, all `authenticated`: `storage_avatar_select_auth`,
`storage_media_select`, `storage_status_select`. INSERT policies were left untouched, so
uploads continue to work.

**App** — new `mobile/src/utils/media.js`:
- `toStorageKey()` parses `bucket/path` out of the stored `.../object/public/...` string
- `resolveMediaUrl()` mints a 1-hour signed URL, cached in memory and refreshed at 80% of life
- `useSignedUrl()` hook for render sites

Stored rows were deliberately **not** migrated. The legacy public URL is now treated purely as
an identifier that bucket+path is parsed from, so there was no destructive data migration and
old and new rows behave identically. A bare `bucket/path` also works, so uploads can store
either form later.

Signing was added to: `Avatar` (covers 15 of 21 call sites on its own), `MessageBubble`
(image, video, voice note, fullscreen viewer), `MediaGalleryScreen`, `StatusViewerScreen`.

## Verification

| Test | Result |
|---|---|
| Old public URL, no credentials | 400 — blocked |
| Authenticated object path, no credentials | 400 — blocked |
| With only the anon key shipped in the APK | 400 — blocked |
| Minting a signed URL with only the anon key | 400 — blocked |
| Logged-in family member signs + fetches | 200, 156,063 bytes — works |

## Consequence

Any build older than 2026-10-24 shows blank media, because it requests the now-dead
`/object/public/` path. Everyone must install the new APK.
