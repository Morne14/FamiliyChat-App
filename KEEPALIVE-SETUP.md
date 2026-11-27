# Supabase keep-alive — setup

## Why

The Supabase free tier auto-pauses a project after ~7 days of inactivity. When it pauses,
every project subdomain stops resolving (NXDOMAIN) and the whole backend disappears — login,
messages, push, password resets all fail. This is exactly what happened on 2026-05-30:
everyone was logged out and password-reset emails led nowhere.

A scheduled request every 2 days keeps the project marked active.

## The endpoint

A purpose-built health function was added to the database:

```sql
CREATE OR REPLACE FUNCTION public.fc_health()
RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'ok ' || now()::text; $$;
GRANT EXECUTE ON FUNCTION public.fc_health() TO anon, authenticated;
```

It is `STABLE`, so PostgREST allows it over **GET** — meaning the whole thing is a single
URL with no headers or POST body. It runs a query, so it counts as genuine database
activity rather than just hitting a web server.

Verified: `HTTP 200`, returns `"ok 2026-08-07 15:11:20+00"`.

## Ping URL

```
https://pzbgpvihuqdhsoseiqko.supabase.co/rest/v1/rpc/fc_health?apikey=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB6YmdwdmlodXFkaHNvc2VpcWtvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY2MjYxODYsImV4cCI6MjA5MjIwMjE4Nn0.VuAQDj-dLnvTLGRtB-3gjLX2ZvTQVOaXGJe03rrHX7M
```

The key in the URL is the **anon** key — the same one already shipped publicly inside the
APK. It is not a secret, and `fc_health()` exposes nothing but a timestamp.

## cron-job.org setup

1. Sign up at https://cron-job.org (free)
2. **Create cronjob**
3. **Title:** `FamilyChat Supabase keep-alive`
4. **URL:** paste the URL above
5. **Schedule:** every 2 days (e.g. custom → day-of-month `*/2`, hour `6`, minute `0`)
   — anything under 7 days works; 2 days leaves margin for a missed run
6. **Request method:** GET (default)
7. Enable **notify on failure** so a broken ping is visible
8. Save, then use **Test run** — expect `200` and a body starting `"ok `

## Verifying later

Run this any time to confirm the endpoint is still healthy:

```bash
curl -s -w "\nHTTP %{http_code}\n" "https://pzbgpvihuqdhsoseiqko.supabase.co/rest/v1/rpc/fc_health?apikey=<anon-key>"
```

cron-job.org also keeps an execution history showing every ping and its status code.

## If the project pauses anyway

Symptom: all `*.pzbgpvihuqdhsoseiqko.supabase.co` subdomains return NXDOMAIN from public DNS
(8.8.8.8), while `supabase.com` itself resolves fine. That is a paused project, not a network
or DNS problem, and not a deleted project.

Fix: https://supabase.com/dashboard → the project → **Restore/Resume**. Data is retained.

## Related

Note that this project is shared by FamilyChat and the crypto wallet (separated by schema
only). See SECURITY-MIGRATION-2026-05-30.md. If the wallet moves to its own project, that
project needs its own keep-alive.
