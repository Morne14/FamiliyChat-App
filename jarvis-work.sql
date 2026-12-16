-- Jarvis work superpowers: PLAYBOOKS (his own "skills") and a WAITING-ON tracker.
-- Playbook = a named way of doing a task ("weekly report": steps). Only the NAME and when-to-use go in every prompt;
--   the full steps are loaded on demand (playbook_get), so playbooks cost almost no tokens.
-- Waiting-on = "chase Dave about the invoice on Friday": on the due day Jarvis checks Gmail for a reply (no AI, no cost)
--   and nudges only if nothing came. Max 3 nudges, 3 days apart, then he stops.
-- Apply: node apply-sql.js ../jarvis-work.sql  (then the two "patched copies" at the bottom are applied by patch-jarvis-work.js)

-- ---------- tables ----------
CREATE TABLE IF NOT EXISTS familychat."JarvisPlaybook" (
  id          text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "ownerId"   text REFERENCES familychat."User"(id) ON DELETE CASCADE,      -- NULL = the whole family (adults)
  name        text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 60),
  "whenToUse" text NOT NULL CHECK (char_length("whenToUse") BETWEEN 3 AND 200),
  steps       text NOT NULL CHECK (char_length(steps) BETWEEN 5 AND 4000),
  "createdBy" text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS jarvis_playbook_name ON familychat."JarvisPlaybook" (coalesce("ownerId", '_family'), lower(name));

CREATE TABLE IF NOT EXISTS familychat."JarvisWaiting" (
  id              text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "userId"        text NOT NULL REFERENCES familychat."User"(id) ON DELETE CASCADE,
  who             text NOT NULL CHECK (char_length(who) BETWEEN 1 AND 100),
  "whoEmail"      text CHECK ("whoEmail" IS NULL OR "whoEmail" ~ '^[^\s@"<>,;]+@[^\s@"<>,;]+\.[^\s@"<>,;]+$'),
  topic           text NOT NULL CHECK (char_length(topic) BETWEEN 1 AND 200),
  "sinceAt"       timestamptz NOT NULL DEFAULT now(),
  "checkAfter"    timestamptz NOT NULL,
  status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'replied', 'closed')),
  nudges          int NOT NULL DEFAULT 0,
  "lastCheckedAt" timestamptz,
  note            text,
  "createdAt"     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jarvis_waiting_due ON familychat."JarvisWaiting" ("checkAfter") WHERE status = 'open';

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['JarvisPlaybook', 'JarvisWaiting'] LOOP
    EXECUTE format('ALTER TABLE familychat.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON familychat.%I FROM anon, authenticated', t);
  END LOOP;
END $$;

-- ---------- who may use the new tools (adults and the owner; children never) ----------
INSERT INTO familychat."JarvisPermission" (tool, "minLevel", "requiresConfirm") VALUES
  ('playbook_save', 'adult', false), ('playbook_get', 'adult', false), ('playbook_list', 'adult', false), ('playbook_delete', 'adult', false),
  ('waiting_add', 'adult', false), ('waiting_list', 'adult', false), ('waiting_close', 'adult', false)
ON CONFLICT (tool) DO UPDATE SET "minLevel" = EXCLUDED."minLevel", "requiresConfirm" = EXCLUDED."requiresConfirm";

-- ---------- the waiting-on engine ----------
-- people with something due AND a Google account Jarvis can read; the Google function checks their inbox (no AI)
CREATE OR REPLACE FUNCTION public.waiting_due_users() RETURNS text[] LANGUAGE sql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
  SELECT coalesce(array_agg(DISTINCT w."userId"), '{}') FROM "JarvisWaiting" w
  WHERE w.status = 'open' AND w."checkAfter" <= now() AND (w."lastCheckedAt" IS NULL OR w."lastCheckedAt" < now() - interval '18 hours')
    AND EXTRACT(hour FROM now() AT TIME ZONE familychat.task_tz(w."userId")) BETWEEN 8 AND 19
    AND familychat.jarvis_level(w."userId") IN ('adult', 'owner') AND coalesce((SELECT enabled FROM "JarvisSettings" s WHERE s."userId" = w."userId"), true)
    AND EXISTS (SELECT 1 FROM "GoogleAccount" g WHERE g."userId" = w."userId" AND g.status = 'ok')
$$;

CREATE OR REPLACE FUNCTION public.waiting_due_items(p_user text) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'who', w.who, 'whoEmail', w."whoEmail", 'topic', w.topic, 'sinceAt', w."sinceAt") ORDER BY w."checkAfter"), '[]')
  FROM "JarvisWaiting" w
  WHERE w."userId" = p_user AND w.status = 'open' AND w."checkAfter" <= now() AND (w."lastCheckedAt" IS NULL OR w."lastCheckedAt" < now() - interval '18 hours')
$$;

-- the outcome of one check: a reply was found (close it quietly), or not (nudge, up to 3 times)
CREATE OR REPLACE FUNCTION public.waiting_result(p_id text, p_replied boolean, p_checked boolean DEFAULT true, p_subject text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE w "JarvisWaiting"; v_n int; v_txt text; v_tz text;
BEGIN
  SELECT * INTO w FROM "JarvisWaiting" WHERE id = p_id AND status = 'open' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_replied THEN
    UPDATE "JarvisWaiting" SET status = 'replied', "lastCheckedAt" = now(), note = left(coalesce('Reply found' || nullif(': ' || p_subject, ': '), 'Reply found'), 300) WHERE id = p_id;
    RETURN;
  END IF;
  v_n := w.nudges + 1;
  v_tz := familychat.task_tz(w."userId");
  v_txt := format('📬 Still %s from %s about “%s” (you asked on %s).%s Want me to draft a chase email?%s',
    CASE WHEN p_checked THEN 'no reply' ELSE 'waiting to hear' END, w.who, w.topic, to_char(w."sinceAt" AT TIME ZONE v_tz, 'Mon FMDD'),
    CASE WHEN p_checked THEN '' ELSE ' (I couldn''t check your inbox, so tell me if it''s sorted and I''ll close this.)' END,
    CASE WHEN v_n >= 3 THEN ' That was my last nudge on this one.' ELSE '' END);
  PERFORM familychat.jarvis_post(familychat.jarvis_dm(w."userId"), v_txt);
  UPDATE "JarvisWaiting" SET nudges = v_n, "lastCheckedAt" = now(), "checkAfter" = now() + interval '3 days',
         status = CASE WHEN v_n >= 3 THEN 'closed' ELSE 'open' END, note = CASE WHEN v_n >= 3 THEN 'Stopped after 3 nudges' ELSE note END
   WHERE id = p_id;
END $$;

-- every 30 minutes: people WITHOUT a readable Google account are nudged straight away; people with one wake the inbox check
CREATE OR REPLACE FUNCTION familychat.waiting_kick() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE r record;
BEGIN
  FOR r IN SELECT w.id FROM "JarvisWaiting" w
           WHERE w.status = 'open' AND w."checkAfter" <= now() AND (w."lastCheckedAt" IS NULL OR w."lastCheckedAt" < now() - interval '18 hours')
             AND EXTRACT(hour FROM now() AT TIME ZONE familychat.task_tz(w."userId")) BETWEEN 8 AND 19
             AND familychat.jarvis_level(w."userId") IN ('adult', 'owner') AND coalesce((SELECT enabled FROM "JarvisSettings" s WHERE s."userId" = w."userId"), true)
             AND NOT EXISTS (SELECT 1 FROM "GoogleAccount" g WHERE g."userId" = w."userId" AND g.status = 'ok')
           LIMIT 20 LOOP
    PERFORM public.waiting_result(r.id, false, false, NULL);
  END LOOP;
  IF cardinality(public.waiting_due_users()) > 0 THEN PERFORM familychat.google_call('/waiting', '{}'::jsonb); END IF;
END $$;
SELECT cron.unschedule('jarvis-waiting') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'jarvis-waiting');
SELECT cron.schedule('jarvis-waiting', '*/30 * * * *', $$SELECT familychat.waiting_kick();$$);

-- ---------- app screens (Settings → Jarvis): see and remove what he holds ----------
CREATE OR REPLACE FUNCTION public.fc_jarvis_playbooks() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
BEGIN
  PERFORM familychat.fc_require_active();
  IF familychat.jarvis_level(auth.uid()::text) = 'child' THEN RETURN '[]'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'whenToUse', "whenToUse", 'steps', steps,
            'scope', CASE WHEN "ownerId" IS NULL THEN 'family' ELSE 'me' END,
            'canDelete', coalesce("ownerId" = auth.uid()::text, ("ownerId" IS NULL AND familychat.jarvis_level(auth.uid()::text) = 'owner'), false)) ORDER BY "createdAt"), '[]')
          FROM "JarvisPlaybook" WHERE "ownerId" = auth.uid()::text OR "ownerId" IS NULL);
END $$;

CREATE OR REPLACE FUNCTION public.fc_jarvis_playbook_delete(p_id text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
BEGIN
  PERFORM familychat.fc_require_active();
  DELETE FROM "JarvisPlaybook" WHERE id = p_id AND ("ownerId" = auth.uid()::text OR ("ownerId" IS NULL AND familychat.jarvis_level(auth.uid()::text) = 'owner'));
END $$;

CREATE OR REPLACE FUNCTION public.fc_jarvis_waiting() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'who', who, 'topic', topic, 'status', status, 'checkAfter', "checkAfter", 'nudges', nudges, 'note', note)
            ORDER BY (status = 'open') DESC, "checkAfter"), '[]')
          FROM "JarvisWaiting" WHERE "userId" = auth.uid()::text AND (status = 'open' OR "createdAt" > now() - interval '14 days'));
END $$;

CREATE OR REPLACE FUNCTION public.fc_jarvis_waiting_close(p_id text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
BEGIN
  PERFORM familychat.fc_require_active();
  UPDATE "JarvisWaiting" SET status = 'closed', note = coalesce(note, 'Closed by you') WHERE id = p_id AND "userId" = auth.uid()::text AND status = 'open';
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['public.waiting_due_users()', 'public.waiting_due_items(text)', 'public.waiting_result(text,boolean,boolean,text)', 'familychat.waiting_kick()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.waiting_due_users()', 'public.waiting_due_items(text)', 'public.waiting_result(text,boolean,boolean,text)'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.fc_jarvis_playbooks()', 'public.fc_jarvis_playbook_delete(text)', 'public.fc_jarvis_waiting()', 'public.fc_jarvis_waiting_close(text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $$;

-- ===== patched copies of existing Jarvis functions (generated from the live database after patching) =====
-- jarvis_tool_exec: + playbook_save/get/list/delete and waiting_add/list/close.  jarvis_claim_job: + 'playbooks' (names and when-to-use only).
CREATE OR REPLACE FUNCTION familychat.jarvis_tool_exec(p_user text, p_conv text, p_tool text, p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'extensions'
AS $function$
DECLARE v_out jsonb; v_n int; v_owner text; v_at timestamptz; v_list text; v_b jsonb; v_m jsonb; v_url text;
BEGIN
  -- every app RPC below sees auth.uid() = the asking user, so their own permission checks apply
  PERFORM set_config('request.jwt.claim.sub', p_user, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);

  CASE p_tool
  WHEN 'remember_fact' THEN
    SELECT count(*) INTO v_n FROM "JarvisMemory" WHERE "userId" = p_user;
    IF v_n >= 200 THEN RAISE EXCEPTION 'Memory is full (200 facts). Ask me to forget some first.'; END IF;
    INSERT INTO "JarvisMemory" ("userId", fact, category) VALUES (p_user, btrim(p_input->>'fact'), coalesce(nullif(btrim(p_input->>'category'), ''), 'general'))
      RETURNING jsonb_build_object('id', id, 'fact', fact) INTO v_out;
  WHEN 'forget_fact' THEN
    WITH d AS (DELETE FROM "JarvisMemory" WHERE "userId" = p_user AND (id = p_input->>'id' OR (p_input->>'id' IS NULL AND fact ILIKE '%' || (p_input->>'match') || '%')) RETURNING fact)
    SELECT jsonb_build_object('forgotten', coalesce(jsonb_agg(fact), '[]')) INTO v_out FROM d;
  WHEN 'list_memories' THEN
    SELECT jsonb_build_object('memories', coalesce(jsonb_agg(jsonb_build_object('id', id, 'fact', fact, 'category', category) ORDER BY "createdAt"), '[]')) INTO v_out
    FROM "JarvisMemory" WHERE "userId" = p_user;
  WHEN 'set_reminder' THEN
    v_at := (p_input->>'at')::timestamptz;
    IF v_at < now() - interval '1 minute' THEN RAISE EXCEPTION 'That time is in the past'; END IF;
    IF v_at > now() + interval '366 days' THEN RAISE EXCEPTION 'I can only remind you up to a year ahead'; END IF;
    SELECT count(*) INTO v_n FROM "JarvisReminder" WHERE "userId" = p_user AND "sentAt" IS NULL;
    IF v_n >= 50 THEN RAISE EXCEPTION 'You already have 50 reminders waiting'; END IF;
    INSERT INTO "JarvisReminder" ("userId", text, "dueAt") VALUES (p_user, btrim(p_input->>'text'), v_at)
      RETURNING jsonb_build_object('id', id, 'text', text, 'dueAt', "dueAt") INTO v_out;
  WHEN 'list_reminders' THEN
    SELECT jsonb_build_object('reminders', coalesce(jsonb_agg(jsonb_build_object('text', text, 'dueAt', "dueAt") ORDER BY "dueAt"), '[]')) INTO v_out
    FROM "JarvisReminder" WHERE "userId" = p_user AND "sentAt" IS NULL;
  WHEN 'list_tasks', 'create_task', 'update_task', 'clear_overdue', 'nudge_task', 'search_tasks' THEN
    IF to_regprocedure('familychat.jarvis_task_tool(text,jsonb)') IS NULL THEN       -- before tasks-jarvis.sql: the old basic tools
      IF p_tool = 'list_tasks' THEN v_out := jsonb_build_object('tasks', public.fc_my_tasks());
      ELSIF p_tool = 'create_task' THEN v_out := public.fc_task_save(NULL, NULL, btrim(p_input->>'title'), p_input->>'notes', (p_input->>'due_at')::timestamptz, coalesce((p_input->>'all_day')::boolean, true), NULL, 'NONE');
      ELSE v_out := jsonb_build_object('status', 'not set up yet'); END IF;
    ELSE v_out := familychat.jarvis_task_tool(p_tool, p_input); END IF;      -- tasks-jarvis.sql
  WHEN 'board_list', 'board_read', 'board_map', 'board_to_tasks' THEN
    v_out := familychat.jarvis_board_tool(p_tool, p_input);                  -- jarvis-boards.sql
  WHEN 'playbook_save' THEN
    IF coalesce(p_input->>'scope', 'me') NOT IN ('me', 'family') THEN RAISE EXCEPTION 'scope must be me or family'; END IF;
    IF p_input->>'scope' = 'family' AND familychat.jarvis_level(p_user) <> 'owner' THEN RAISE EXCEPTION 'Only the account owner can save family-wide playbooks. I can save it just for you.'; END IF;
    IF btrim(coalesce(p_input->>'name', '')) = '' OR btrim(coalesce(p_input->>'steps', '')) = '' THEN RAISE EXCEPTION 'A playbook needs a name and steps'; END IF;
    v_owner := CASE WHEN p_input->>'scope' = 'family' THEN NULL ELSE p_user END;
    SELECT count(*) INTO v_n FROM "JarvisPlaybook" WHERE "ownerId" IS NOT DISTINCT FROM v_owner;
    IF v_n >= 30 AND NOT EXISTS (SELECT 1 FROM "JarvisPlaybook" WHERE "ownerId" IS NOT DISTINCT FROM v_owner AND lower(name) = lower(btrim(p_input->>'name'))) THEN
      RAISE EXCEPTION 'That is already 30 playbooks. Ask me to delete one first.'; END IF;
    INSERT INTO "JarvisPlaybook" ("ownerId", name, "whenToUse", steps, "createdBy")
    VALUES (v_owner, left(btrim(p_input->>'name'), 60), left(btrim(coalesce(nullif(p_input->>'when', ''), p_input->>'name')), 200), left(btrim(p_input->>'steps'), 4000), p_user)
    ON CONFLICT (coalesce("ownerId", '_family'), lower(name)) DO UPDATE SET "whenToUse" = EXCLUDED."whenToUse", steps = EXCLUDED.steps, "updatedAt" = now()
    RETURNING jsonb_build_object('saved', name, 'scope', CASE WHEN "ownerId" IS NULL THEN 'family' ELSE 'me' END, 'replacedOlder', (xmax <> 0)) INTO v_out;
  WHEN 'playbook_get' THEN
    SELECT jsonb_build_object('name', b.name, 'whenToUse', b."whenToUse", 'steps', b.steps, 'scope', CASE WHEN b."ownerId" IS NULL THEN 'family' ELSE 'me' END) INTO v_out
    FROM "JarvisPlaybook" b
    WHERE (b."ownerId" = p_user OR b."ownerId" IS NULL) AND (lower(b.name) = lower(btrim(p_input->>'name')) OR b.name ILIKE '%' || btrim(p_input->>'name') || '%')
    ORDER BY (lower(b.name) = lower(btrim(p_input->>'name'))) DESC, (b."ownerId" IS NOT NULL) DESC LIMIT 1;
    IF v_out IS NULL THEN RAISE EXCEPTION 'No playbook called "%"', p_input->>'name'; END IF;
  WHEN 'playbook_list' THEN
    SELECT jsonb_build_object('playbooks', coalesce(jsonb_agg(jsonb_build_object('name', b.name, 'whenToUse', b."whenToUse", 'scope', CASE WHEN b."ownerId" IS NULL THEN 'family' ELSE 'me' END) ORDER BY b."createdAt"), '[]')) INTO v_out
    FROM "JarvisPlaybook" b WHERE b."ownerId" = p_user OR b."ownerId" IS NULL;
  WHEN 'playbook_delete' THEN
    WITH d AS (DELETE FROM "JarvisPlaybook" b WHERE lower(b.name) = lower(btrim(p_input->>'name'))
                 AND (b."ownerId" = p_user OR (b."ownerId" IS NULL AND familychat.jarvis_level(p_user) = 'owner')) RETURNING b.name)
    SELECT jsonb_build_object('deleted', coalesce(jsonb_agg(d.name), '[]')) INTO v_out FROM d;
  WHEN 'waiting_add' THEN
    IF btrim(coalesce(p_input->>'who', '')) = '' OR btrim(coalesce(p_input->>'topic', '')) = '' THEN RAISE EXCEPTION 'Who are you waiting on, and about what?'; END IF;
    v_at := coalesce(nullif(p_input->>'check_on', '')::timestamptz, now() + interval '3 days');
    IF v_at < now() - interval '1 day' OR v_at > now() + interval '120 days' THEN RAISE EXCEPTION 'Pick a check date within the next 120 days'; END IF;
    SELECT count(*) INTO v_n FROM "JarvisWaiting" WHERE "userId" = p_user AND status = 'open';
    IF v_n >= 40 THEN RAISE EXCEPTION 'You are already waiting on 40 things. Close some first.'; END IF;
    INSERT INTO "JarvisWaiting" ("userId", who, "whoEmail", topic, "checkAfter")
    VALUES (p_user, left(btrim(p_input->>'who'), 100), nullif(lower(btrim(coalesce(p_input->>'email', ''))), ''), left(btrim(p_input->>'topic'), 200), greatest(v_at, now()))
    RETURNING jsonb_build_object('id', id, 'who', who, 'topic', topic, 'checkAfter', "checkAfter") INTO v_out;
  WHEN 'waiting_list' THEN
    SELECT jsonb_build_object('waiting', coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'who', w.who, 'email', w."whoEmail", 'topic', w.topic, 'status', w.status, 'since', w."sinceAt",
             'checkAfter', w."checkAfter", 'nudges', w.nudges, 'note', w.note) ORDER BY (w.status = 'open') DESC, w."checkAfter"), '[]')) INTO v_out
    FROM "JarvisWaiting" w WHERE w."userId" = p_user AND (w.status = 'open' OR w."createdAt" > now() - interval '14 days');
  WHEN 'waiting_close' THEN
    WITH d AS (UPDATE "JarvisWaiting" w SET status = 'closed', note = coalesce(nullif(p_input->>'note', ''), 'Closed') WHERE w."userId" = p_user AND w.status = 'open'
                 AND (w.id = p_input->>'id' OR (p_input->>'id' IS NULL AND (w.who ILIKE '%' || (p_input->>'match') || '%' OR w.topic ILIKE '%' || (p_input->>'match') || '%'))) RETURNING w.who, w.topic)
    SELECT jsonb_build_object('closed', coalesce(jsonb_agg(jsonb_build_object('who', d.who, 'topic', d.topic)), '[]')) INTO v_out FROM d;
  WHEN 'list_events' THEN
    v_out := jsonb_build_object('events', public.fc_cal_list(coalesce((p_input->>'from')::timestamptz, date_trunc('day', now())),
                                                             coalesce((p_input->>'to')::timestamptz, date_trunc('day', now()) + interval '7 days')));
  WHEN 'create_event' THEN
    v_out := public.fc_cal_save(NULL, btrim(p_input->>'title'), p_input->>'notes', (p_input->>'starts_at')::timestamptz,
                                coalesce((p_input->>'ends_at')::timestamptz, (p_input->>'starts_at')::timestamptz + interval '1 hour'),
                                coalesce((p_input->>'all_day')::boolean, false), coalesce(p_input->>'scope', 'FAMILY'), 'NONE', NULL,
                                (p_input->>'remind_min')::int);
  WHEN 'money_summary' THEN
    v_out := jsonb_build_object('budgets', '[]'::jsonb);
    FOR v_b IN SELECT * FROM jsonb_array_elements(public.fc_fin_list_budgets()) LOOP
      v_m := public.fc_fin_month(v_b->>'id', coalesce((p_input->>'year')::int, extract(year FROM now())::int), coalesce((p_input->>'month')::int, extract(month FROM now())::int));
      v_out := jsonb_set(v_out, '{budgets}', (v_out->'budgets') || jsonb_build_object(
        'name', v_b->>'name', 'currency', v_b->>'currency', 'incomeCents', v_m->'incomeCents', 'expenseCents', v_m->'expenseCents',
        'categories', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', c->>'name', 'kind', c->>'kind', 'spentCents', c->'spentCents', 'limitCents', c->'limitCents'))
                       FILTER (WHERE (c->>'spentCents')::bigint > 0 OR c->>'limitCents' IS NOT NULL), '[]') FROM jsonb_array_elements(v_m->'categories') c)));
    END LOOP;
  WHEN 'run_n8n_workflow' THEN
    v_url := (familychat.jarvis_cfg('n8n_allowlist')::jsonb)->>(p_input->>'workflow');
    IF v_url IS NULL THEN RAISE EXCEPTION 'Workflow "%" is not on the allow-list', p_input->>'workflow'; END IF;
    PERFORM net.http_post(url := v_url, body := coalesce(p_input->'payload', '{}'::jsonb), headers := '{"Content-Type":"application/json"}'::jsonb);
    v_out := jsonb_build_object('started', p_input->>'workflow');
  WHEN 'shop_get', 'shop_build', 'shop_add', 'shop_staple', 'shop_pantry' THEN
    v_out := familychat.jarvis_shop_tool(p_tool, p_input);
  WHEN 'meal_plan_get', 'meal_plan_set', 'meal_plan_groceries' THEN
    IF to_regprocedure('familychat.jarvis_meal_tool(text,jsonb)') IS NULL THEN v_out := jsonb_build_object('status', 'not set up yet');
    ELSE v_out := familychat.jarvis_meal_tool(p_tool, p_input); END IF;     -- meal-plan.sql
  WHEN 'recipe_search', 'recipe_get', 'recipe_save', 'recipe_groceries' THEN
    IF to_regprocedure('familychat.jarvis_recipe_tool(text,jsonb)') IS NULL THEN v_out := jsonb_build_object('status', 'not set up yet');
    ELSE v_out := familychat.jarvis_recipe_tool(p_tool, p_input); END IF;   -- cookbook.sql
  WHEN 'home_status', 'home_control', 'home_arm', 'home_run_scene', 'home_history', 'home_alerts' THEN
    IF to_regprocedure('familychat.jarvis_home_tool(text,text,jsonb)') IS NULL THEN v_out := jsonb_build_object('status', 'not connected yet');
    ELSE v_out := familychat.jarvis_home_tool(p_conv, p_tool, p_input); END IF;   -- home-jarvis.sql
  WHEN 'gmail_send', 'gmail_trash' THEN                                      -- google-mail2.sql: sent by the Edge Function after Approve
    IF NOT EXISTS (SELECT 1 FROM "GoogleAccount" WHERE "userId" = p_user AND status = 'ok' AND 'https://www.googleapis.com/auth/gmail.modify' = ANY (scopes))
      THEN RAISE EXCEPTION 'Jarvis isn''t allowed to send or change your Gmail yet (Settings → Jarvis → Google → Allow replies)'; END IF;
    PERFORM familychat.google_call('/exec', jsonb_build_object('user', p_user, 'conv', p_conv, 'tool', p_tool, 'input', p_input));
    v_out := jsonb_build_object('status', 'sending');
  WHEN 'google_create_event' THEN                                           -- google.sql: the Edge Function writes it and posts the result
    IF NOT EXISTS (SELECT 1 FROM "GoogleAccount" WHERE "userId" = p_user AND status = 'ok') THEN RAISE EXCEPTION 'Your Google account isn''t connected (Settings → Jarvis → Google)'; END IF;
    PERFORM familychat.google_call('/exec', jsonb_build_object('user', p_user, 'conv', p_conv, 'tool', p_tool, 'input', p_input));
    v_out := jsonb_build_object('status', 'sending');
  ELSE
    RAISE EXCEPTION 'Unknown tool %', p_tool;
  END CASE;
  RETURN v_out;
END $function$
;

CREATE OR REPLACE FUNCTION public.jarvis_claim_job(p_job bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public'
AS $function$
DECLARE j "JarvisJob"; u "User"; v_msgs jsonb; v_trigger jsonb; v_replied jsonb; v_spent numeric;
BEGIN
  UPDATE "JarvisJob" SET status = 'running', "startedAt" = now()
   WHERE id = p_job AND status = 'queued' AND "createdAt" > now() - interval '10 minutes' RETURNING * INTO j;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO u FROM "User" WHERE id = j."userId";
  SELECT coalesce(sum("costMicros"), 0) / 1e6 INTO v_spent FROM "JarvisJob" WHERE "createdAt" >= date_trunc('month', now());

  -- last 20 messages the asker can see in this chat, oldest first
  SELECT coalesce(jsonb_agg(x ORDER BY x->>'at'), '[]') INTO v_msgs FROM (
    SELECT jsonb_build_object('id', m.id, 'at', m."createdAt", 'sender', s.name, 'isJarvis', m."senderId" = 'jarvis', 'type', m.type,
                              'text', CASE WHEN m.format = 'html' THEN familychat.fc_strip_html(m.content) ELSE m.content END,
                              'mediaUrl', m."mediaUrl", 'mediaType', m."mediaType") x
    FROM "Message" m JOIN "User" s ON s.id = m."senderId"
    WHERE m."conversationId" = j."conversationId" AND NOT m."deletedForEveryone" AND NOT (m."deletedFor" @> ARRAY[j."userId"])
      AND m."createdAt" <= coalesce((SELECT "createdAt" FROM "Message" WHERE id = j."messageId"), now())
    ORDER BY m."createdAt" DESC LIMIT 20) t;

  SELECT jsonb_build_object('id', m.id, 'type', m.type, 'text', m.content, 'mediaUrl', m."mediaUrl", 'mediaType', m."mediaType", 'replyToId', m."replyToId")
    INTO v_trigger FROM "Message" m WHERE m.id = j."messageId";
  IF v_trigger->>'replyToId' IS NOT NULL THEN
    SELECT jsonb_build_object('sender', s.name, 'text', m.content, 'type', m.type) INTO v_replied
    FROM "Message" m JOIN "User" s ON s.id = m."senderId" WHERE m.id = v_trigger->>'replyToId' AND NOT m."deletedForEveryone";
  END IF;

  RETURN jsonb_build_object(
    'job', jsonb_build_object('id', j.id, 'kind', j.kind, 'prompt', j.prompt, 'conversationId', j."conversationId", 'messageId', j."messageId"),
    'user', jsonb_build_object('id', u.id, 'name', u.name, 'level', familychat.jarvis_level(u.id), 'isChild', u."isChild",
                               'timeZone', coalesce(u."timeZone", 'America/Toronto')),
    'isGroup', (SELECT "isGroup" FROM "Conversation" WHERE id = j."conversationId"),
    'settings', (SELECT to_jsonb(s) FROM "JarvisSettings" s WHERE s."userId" = u.id),
    'memories', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'fact', fact, 'category', category) ORDER BY "createdAt"), '[]') FROM "JarvisMemory" WHERE "userId" = u.id),
    'playbooks', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', b.name, 'when', b."whenToUse", 'scope', CASE WHEN b."ownerId" IS NULL THEN 'family' ELSE 'me' END) ORDER BY b."createdAt"), '[]') FROM "JarvisPlaybook" b WHERE (b."ownerId" = u.id OR b."ownerId" IS NULL) AND familychat.jarvis_level(u.id) <> 'child'),
    'tools', familychat.jarvis_allowed_tools(u.id),
    'messages', v_msgs, 'trigger', v_trigger, 'repliedTo', v_replied,
    'budget', jsonb_build_object('spentUsd', v_spent, 'limitUsd', coalesce(familychat.jarvis_cfg('monthly_budget_usd')::numeric, 10)));
END $function$
;
