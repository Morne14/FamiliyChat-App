-- ============================================================================================================
-- Jarvis: the family AI assistant.
--
-- How it fits together
--   * Jarvis is a bot account (User."isBot"). Its replies are ordinary messages, so push, unread counts and
--     realtime all work with no extra code.
--   * A trigger on Message decides when Jarvis should answer (a DM to Jarvis, "@jarvis" anywhere, or the
--     "Ask Jarvis" action) and queues a JarvisJob, then pokes the Edge Function (supabase/functions/jarvis).
--   * The Edge Function (service role) reads the job context with jarvis_claim_job, talks to Claude, runs tools
--     through jarvis_run_tool and posts the answer with jarvis_post.
--   * Every tool runs AS THE PERSON WHO ASKED, through the same RPCs the app uses, so a child or a non-member
--     can never do more through Jarvis than in the app. Tool levels (owner / adult / child) are checked here,
--     on the server, whatever the model asks for.
--   * Reminders, the morning brief and the alert endpoint need no AI and work as soon as this file is applied.
--
-- Tables are locked like the rest of familychat: RLS on, no grants; access only through the functions below.
-- ============================================================================================================

-- ---------- Jarvis account ----------
INSERT INTO familychat."User" (id, name, email, role, "isChild", "isActive", "isBot", about, "privacyLastSeen", "privacyAvatar",
                               "privacyStatus", "notifyMessages", "notifyCalls", "notifyGroups", "createdAt", "updatedAt")
VALUES ('jarvis', 'Jarvis', 'jarvis@bots.invalid', 'MEMBER', false, true, true, 'Your family assistant. Say @jarvis in any chat.',
        'everyone', 'everyone', 'everyone', false, false, false, NOW(), NOW())
ON CONFLICT (id) DO UPDATE SET "isBot" = true, "isActive" = true;

-- Kaylee is a child account (decided 8 Dec 2026)
UPDATE familychat."User" SET "isChild" = true WHERE id = 'ffd181c6-c4be-442e-87bb-4cb3eb03d049';

-- ---------- tables ----------
CREATE TABLE IF NOT EXISTS familychat."JarvisConfig" (key text PRIMARY KEY, value text);
CREATE TABLE IF NOT EXISTS familychat."JarvisSettings" (
  "userId" text PRIMARY KEY REFERENCES familychat."User"(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT true,
  "voiceReplies" boolean NOT NULL DEFAULT false,
  "morningBrief" boolean NOT NULL DEFAULT false,
  "briefTime" time NOT NULL DEFAULT '07:00',
  "showProvider" boolean NOT NULL DEFAULT false,
  "lastBriefOn" date,
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS familychat."JarvisMemory" (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "userId" text NOT NULL REFERENCES familychat."User"(id) ON DELETE CASCADE,
  fact text NOT NULL CHECK (length(fact) BETWEEN 1 AND 500),
  category text NOT NULL DEFAULT 'general' CHECK (length(category) <= 40),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jarvis_memory_user ON familychat."JarvisMemory" ("userId");
CREATE TABLE IF NOT EXISTS familychat."JarvisJob" (
  id bigserial PRIMARY KEY,
  "userId" text NOT NULL,
  "conversationId" text NOT NULL,
  "messageId" text,
  kind text NOT NULL CHECK (kind IN ('dm', 'mention', 'ask', 'import')),
  prompt text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed', 'limited', 'off')),
  error text,
  provider text, model text, "inputTokens" integer, "outputTokens" integer, "latencyMs" integer, "costMicros" bigint,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "startedAt" timestamptz, "finishedAt" timestamptz
);
CREATE INDEX IF NOT EXISTS jarvis_job_user_time ON familychat."JarvisJob" ("userId", "createdAt");
CREATE TABLE IF NOT EXISTS familychat."JarvisPermission" (
  tool text PRIMARY KEY,
  "minLevel" text NOT NULL CHECK ("minLevel" IN ('child', 'adult', 'owner')),
  "requiresConfirm" boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS familychat."JarvisAction" (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "userId" text NOT NULL,
  "conversationId" text,
  "jobId" bigint,
  tool text NOT NULL,
  input jsonb NOT NULL DEFAULT '{}',
  output jsonb,
  status text NOT NULL CHECK (status IN ('pending', 'done', 'failed', 'denied', 'cancelled', 'expired')),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "decidedAt" timestamptz
);
CREATE INDEX IF NOT EXISTS jarvis_action_user ON familychat."JarvisAction" ("userId", "createdAt");
CREATE TABLE IF NOT EXISTS familychat."JarvisReminder" (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "userId" text NOT NULL REFERENCES familychat."User"(id) ON DELETE CASCADE,
  text text NOT NULL CHECK (length(text) BETWEEN 1 AND 300),
  "dueAt" timestamptz NOT NULL,
  "sentAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jarvis_reminder_due ON familychat."JarvisReminder" ("dueAt") WHERE "sentAt" IS NULL;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['JarvisConfig','JarvisSettings','JarvisMemory','JarvisJob','JarvisPermission','JarvisAction','JarvisReminder'] LOOP
    EXECUTE format('ALTER TABLE familychat.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON familychat.%I FROM anon, authenticated', t);
  END LOOP;
END $$;
REVOKE ALL ON SEQUENCE familychat."JarvisJob_id_seq" FROM anon, authenticated;

-- ---------- configuration ----------
INSERT INTO familychat."JarvisConfig" (key, value) VALUES
  ('owner_user_id', (SELECT id FROM familychat."User" WHERE email = 'morne.moolman14@gmail.com')),
  ('rate_per_hour', '30'),
  ('monthly_budget_usd', '10'),
  ('webhook_secret', encode(gen_random_bytes(24), 'hex')),
  ('alert_secret_hash', NULL),
  ('function_url', NULL),
  ('n8n_allowlist', '{}')
ON CONFLICT (key) DO NOTHING;

INSERT INTO familychat."JarvisPermission" (tool, "minLevel", "requiresConfirm") VALUES
  ('remember_fact', 'child', false), ('forget_fact', 'child', false), ('list_memories', 'child', false),
  ('set_reminder', 'child', false), ('list_reminders', 'child', false), ('summarise_chat', 'child', false),
  ('web_search', 'adult', false),
  ('list_tasks', 'adult', false), ('create_task', 'adult', false),
  ('list_events', 'adult', false), ('create_event', 'adult', true),
  ('money_summary', 'adult', false),
  ('run_n8n_workflow', 'owner', true), ('home_status', 'owner', false)
ON CONFLICT (tool) DO UPDATE SET "minLevel" = EXCLUDED."minLevel", "requiresConfirm" = EXCLUDED."requiresConfirm";

-- ---------- helpers ----------
CREATE OR REPLACE FUNCTION familychat.jarvis_cfg(p_key text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$ SELECT value FROM "JarvisConfig" WHERE key = p_key $$;

-- 'owner' | 'adult' | 'child' for a user
CREATE OR REPLACE FUNCTION familychat.jarvis_level(p_user text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
  SELECT CASE WHEN p_user = familychat.jarvis_cfg('owner_user_id') THEN 'owner'
              WHEN u."isChild" THEN 'child' ELSE 'adult' END
  FROM "User" u WHERE u.id = p_user AND u."isActive" AND NOT u."isBot"
$$;

CREATE OR REPLACE FUNCTION familychat.jarvis_level_rank(p_level text) RETURNS int LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_level WHEN 'child' THEN 1 WHEN 'adult' THEN 2 WHEN 'owner' THEN 3 ELSE 0 END $$;

-- tools this user may use (name + whether it needs Approve)
CREATE OR REPLACE FUNCTION familychat.jarvis_allowed_tools(p_user text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('tool', p.tool, 'requiresConfirm', p."requiresConfirm") ORDER BY p.tool), '[]')
  FROM "JarvisPermission" p
  WHERE familychat.jarvis_level_rank(p."minLevel") <= familychat.jarvis_level_rank(familychat.jarvis_level(p_user))
$$;

-- the user's 1:1 chat with Jarvis (created on first use)
CREATE OR REPLACE FUNCTION familychat.jarvis_dm(p_user text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
DECLARE v_conv text;
BEGIN
  SELECT cp1."conversationId" INTO v_conv
  FROM "ConversationParticipant" cp1
  JOIN "ConversationParticipant" cp2 ON cp2."conversationId" = cp1."conversationId" AND cp2."userId" = 'jarvis' AND cp2."leftAt" IS NULL
  JOIN "Conversation" c ON c.id = cp1."conversationId" AND NOT c."isGroup"
  WHERE cp1."userId" = p_user AND cp1."leftAt" IS NULL LIMIT 1;
  IF v_conv IS NULL THEN
    INSERT INTO "Conversation" (id, "isGroup", "createdAt", "updatedAt") VALUES (gen_random_uuid()::text, false, NOW(), NOW()) RETURNING id INTO v_conv;
    INSERT INTO "ConversationParticipant" (id, "conversationId", "userId", role, "joinedAt")
    VALUES (gen_random_uuid()::text, v_conv, p_user, 'MEMBER', NOW()), (gen_random_uuid()::text, v_conv, 'jarvis', 'MEMBER', NOW());
  END IF;
  RETURN v_conv;
END $$;

-- post a message as Jarvis (plain text). Markers like [[jarvis-action:ID]] are kept in content for the app, hidden from previews.
CREATE OR REPLACE FUNCTION familychat.jarvis_post(p_conv text, p_text text, p_reply_to text DEFAULT NULL) RETURNS text LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
DECLARE v_msg text; v_reply text; v_text text := left(coalesce(p_text, ''), 8000);
BEGIN
  IF btrim(v_text) = '' THEN RETURN NULL; END IF;
  SELECT id INTO v_reply FROM "Message" WHERE id = p_reply_to AND "conversationId" = p_conv;
  INSERT INTO "Message" (id, "conversationId", "senderId", type, content, "replyToId", "isForwarded", "deletedForEveryone", "deletedFor", format, "createdAt", "updatedAt")
  VALUES (gen_random_uuid()::text, p_conv, 'jarvis', 'TEXT', v_text, v_reply, false, false, '{}', 'plain', clock_timestamp(), clock_timestamp())
  RETURNING id INTO v_msg;
  UPDATE "Conversation" SET "lastMessage" = left(btrim(regexp_replace(v_text, '\[\[jarvis-[a-z]+:[^\]]*\]\]', '', 'g')), 200),
         "lastMessageAt" = NOW(), "updatedAt" = NOW() WHERE id = p_conv;
  UPDATE "ConversationParticipant" SET "archivedAt" = NULL WHERE "conversationId" = p_conv;
  RETURN v_msg;
END $$;

-- ---------- routing: when should Jarvis answer? ----------
CREATE OR REPLACE FUNCTION familychat.jarvis_route() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'extensions' AS $$
DECLARE v_kind text; v_is_dm boolean; v_job bigint; v_url text; v_rate int; v_recent int; v_enabled boolean;
BEGIN
  IF NEW."senderId" = 'jarvis' OR EXISTS (SELECT 1 FROM "User" WHERE id = NEW."senderId" AND "isBot") THEN RETURN NEW; END IF;
  IF NEW."deletedForEveryone" THEN RETURN NEW; END IF;

  SELECT NOT c."isGroup" AND EXISTS (SELECT 1 FROM "ConversationParticipant" cp WHERE cp."conversationId" = c.id AND cp."userId" = 'jarvis' AND cp."leftAt" IS NULL)
    INTO v_is_dm FROM "Conversation" c WHERE c.id = NEW."conversationId";

  IF v_is_dm AND NEW.type IN ('TEXT', 'AUDIO') THEN v_kind := 'dm';
  ELSIF NEW.type = 'TEXT' AND NEW.content ~* '(^|[^a-z0-9_])@jarvis([^a-z0-9_]|$)' THEN v_kind := 'mention';
  ELSE RETURN NEW; END IF;

  SELECT enabled INTO v_enabled FROM "JarvisSettings" WHERE "userId" = NEW."senderId";
  IF v_enabled IS FALSE THEN
    IF v_kind = 'dm' THEN PERFORM familychat.jarvis_post(NEW."conversationId", 'You''ve switched me off. Turn me back on in Settings → Jarvis.', NEW.id); END IF;
    RETURN NEW;
  END IF;

  v_rate := coalesce(familychat.jarvis_cfg('rate_per_hour')::int, 30);
  SELECT count(*) INTO v_recent FROM "JarvisJob" WHERE "userId" = NEW."senderId" AND "createdAt" > now() - interval '1 hour' AND status <> 'limited';
  IF v_recent >= v_rate THEN
    INSERT INTO "JarvisJob" ("userId", "conversationId", "messageId", kind, status) VALUES (NEW."senderId", NEW."conversationId", NEW.id, v_kind, 'limited');
    PERFORM familychat.jarvis_post(NEW."conversationId", format('That''s %s requests in the last hour, my limit. Try again a bit later.', v_rate), NEW.id);
    RETURN NEW;
  END IF;

  INSERT INTO "JarvisJob" ("userId", "conversationId", "messageId", kind) VALUES (NEW."senderId", NEW."conversationId", NEW.id, v_kind) RETURNING id INTO v_job;
  PERFORM familychat.jarvis_dispatch(v_job);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'jarvis_route failed: %', SQLERRM;   -- Jarvis must never break normal chat
  RETURN NEW;
END $$;

-- hand a queued job to the Edge Function; if Jarvis isn't switched on yet, say so instead of going silent
CREATE OR REPLACE FUNCTION familychat.jarvis_dispatch(p_job bigint) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'extensions' AS $$
DECLARE j "JarvisJob"; v_url text := familychat.jarvis_cfg('function_url');
BEGIN
  SELECT * INTO j FROM "JarvisJob" WHERE id = p_job;
  IF v_url IS NULL THEN
    UPDATE "JarvisJob" SET status = 'off', "finishedAt" = now() WHERE id = p_job;
    PERFORM familychat.jarvis_post(j."conversationId",
      'I''m still half asleep 😴 My brain isn''t switched on yet, but reminders and the morning brief already work.', j."messageId");
    RETURN;
  END IF;
  PERFORM net.http_post(url := v_url, body := jsonb_build_object('job_id', p_job),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-jarvis-secret', familychat.jarvis_cfg('webhook_secret')),
    timeout_milliseconds := 5000);
END $$;

DROP TRIGGER IF EXISTS jarvis_route ON familychat."Message";
CREATE TRIGGER jarvis_route AFTER INSERT ON familychat."Message" FOR EACH ROW EXECUTE FUNCTION familychat.jarvis_route();

-- ---------- tool runner: permission check, then run AS the asking user ----------
CREATE OR REPLACE FUNCTION familychat.jarvis_tool_exec(p_user text, p_conv text, p_tool text, p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'extensions' AS $$
DECLARE v_out jsonb; v_n int; v_at timestamptz; v_list text; v_b jsonb; v_m jsonb; v_url text;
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
  WHEN 'list_tasks', 'create_task', 'update_task', 'clear_overdue', 'nudge_task' THEN
    IF to_regprocedure('familychat.jarvis_task_tool(text,jsonb)') IS NULL THEN       -- before tasks-jarvis.sql: the old basic tools
      IF p_tool = 'list_tasks' THEN v_out := jsonb_build_object('tasks', public.fc_my_tasks());
      ELSIF p_tool = 'create_task' THEN v_out := public.fc_task_save(NULL, NULL, btrim(p_input->>'title'), p_input->>'notes', (p_input->>'due_at')::timestamptz, coalesce((p_input->>'all_day')::boolean, true), NULL, 'NONE');
      ELSE v_out := jsonb_build_object('status', 'not set up yet'); END IF;
    ELSE v_out := familychat.jarvis_task_tool(p_tool, p_input); END IF;      -- tasks-jarvis.sql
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
  WHEN 'meal_plan_get', 'meal_plan_set', 'meal_plan_groceries' THEN
    IF to_regprocedure('familychat.jarvis_meal_tool(text,jsonb)') IS NULL THEN v_out := jsonb_build_object('status', 'not set up yet');
    ELSE v_out := familychat.jarvis_meal_tool(p_tool, p_input); END IF;     -- meal-plan.sql
  WHEN 'recipe_search', 'recipe_get', 'recipe_save', 'recipe_groceries' THEN
    IF to_regprocedure('familychat.jarvis_recipe_tool(text,jsonb)') IS NULL THEN v_out := jsonb_build_object('status', 'not set up yet');
    ELSE v_out := familychat.jarvis_recipe_tool(p_tool, p_input); END IF;   -- cookbook.sql
  WHEN 'home_status', 'home_control', 'home_arm', 'home_run_scene', 'home_history', 'home_alerts' THEN
    IF to_regprocedure('familychat.jarvis_home_tool(text,text,jsonb)') IS NULL THEN v_out := jsonb_build_object('status', 'not connected yet');
    ELSE v_out := familychat.jarvis_home_tool(p_conv, p_tool, p_input); END IF;   -- home-jarvis.sql
  ELSE
    RAISE EXCEPTION 'Unknown tool %', p_tool;
  END CASE;
  RETURN v_out;
END $$;

-- called by the Edge Function for every tool the model wants. Returns {ok, output} | {ok:false, error} | {pending, action_id}
CREATE OR REPLACE FUNCTION public.jarvis_run_tool(p_job bigint, p_tool text, p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'extensions' AS $$
DECLARE j "JarvisJob"; p "JarvisPermission"; v_level text; v_out jsonb; v_action text;
BEGIN
  SELECT * INTO j FROM "JarvisJob" WHERE id = p_job AND status = 'running';
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'Job is not running'); END IF;
  SELECT * INTO p FROM "JarvisPermission" WHERE tool = p_tool;
  v_level := familychat.jarvis_level(j."userId");
  IF NOT FOUND OR familychat.jarvis_level_rank(p."minLevel") > familychat.jarvis_level_rank(v_level) THEN
    INSERT INTO "JarvisAction" ("userId", "conversationId", "jobId", tool, input, status, output)
    VALUES (j."userId", j."conversationId", p_job, p_tool, coalesce(p_input, '{}'), 'denied', jsonb_build_object('level', v_level));
    RETURN jsonb_build_object('ok', false, 'error', 'This person is not allowed to use ' || p_tool);
  END IF;
  IF p."requiresConfirm" THEN
    INSERT INTO "JarvisAction" ("userId", "conversationId", "jobId", tool, input, status)
    VALUES (j."userId", j."conversationId", p_job, p_tool, coalesce(p_input, '{}'), 'pending') RETURNING id INTO v_action;
    RETURN jsonb_build_object('ok', true, 'pending', true, 'action_id', v_action,
      'note', 'Not done yet. The person must tap Approve. Tell them briefly what will happen and include the marker [[jarvis-action:' || v_action || ']] at the end of your reply.');
  END IF;
  BEGIN
    v_out := familychat.jarvis_tool_exec(j."userId", j."conversationId", p_tool, coalesce(p_input, '{}'));
    INSERT INTO "JarvisAction" ("userId", "conversationId", "jobId", tool, input, output, status) VALUES (j."userId", j."conversationId", p_job, p_tool, coalesce(p_input, '{}'), v_out, 'done');
    RETURN jsonb_build_object('ok', true, 'output', v_out);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO "JarvisAction" ("userId", "conversationId", "jobId", tool, input, output, status) VALUES (j."userId", j."conversationId", p_job, p_tool, coalesce(p_input, '{}'), jsonb_build_object('error', SQLERRM), 'failed');
    RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
  END;
END $$;

-- ---------- job lifecycle (Edge Function) ----------
CREATE OR REPLACE FUNCTION public.jarvis_claim_job(p_job bigint) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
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
    'tools', familychat.jarvis_allowed_tools(u.id),
    'messages', v_msgs, 'trigger', v_trigger, 'repliedTo', v_replied,
    'budget', jsonb_build_object('spentUsd', v_spent, 'limitUsd', coalesce(familychat.jarvis_cfg('monthly_budget_usd')::numeric, 10)));
END $$;

CREATE OR REPLACE FUNCTION public.jarvis_finish_job(p_job bigint, p_reply text, p_status text DEFAULT 'done', p_error text DEFAULT NULL,
  p_provider text DEFAULT NULL, p_model text DEFAULT NULL, p_in int DEFAULT NULL, p_out int DEFAULT NULL, p_latency int DEFAULT NULL, p_cost_micros bigint DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE j "JarvisJob"; v_msg text;
BEGIN
  SELECT * INTO j FROM "JarvisJob" WHERE id = p_job AND status = 'running';
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE "JarvisJob" SET status = CASE WHEN p_status IN ('done', 'failed') THEN p_status ELSE 'failed' END, error = p_error, provider = p_provider, model = p_model,
         "inputTokens" = p_in, "outputTokens" = p_out, "latencyMs" = p_latency, "costMicros" = p_cost_micros, "finishedAt" = now() WHERE id = p_job;
  v_msg := familychat.jarvis_post(j."conversationId", coalesce(nullif(btrim(p_reply), ''), 'Oops, my brain hiccupped 🤖💫 Give it another go in a moment?'), j."messageId");
  RETURN v_msg;
END $$;

-- ---------- app RPCs ----------
CREATE OR REPLACE FUNCTION public.fc_jarvis_open_chat() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN jsonb_build_object('id', familychat.jarvis_dm(auth.uid()::text));
END $$;

CREATE OR REPLACE FUNCTION public.fc_jarvis_get_settings() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; s "JarvisSettings";
BEGIN
  PERFORM familychat.fc_require_active();
  SELECT * INTO s FROM "JarvisSettings" WHERE "userId" = v_me;
  RETURN jsonb_build_object(
    'enabled', coalesce(s.enabled, true), 'voiceReplies', coalesce(s."voiceReplies", false), 'morningBrief', coalesce(s."morningBrief", false),
    'briefTime', to_char(coalesce(s."briefTime", '07:00'::time), 'HH24:MI'), 'showProvider', coalesce(s."showProvider", false),
    'level', familychat.jarvis_level(v_me), 'brainReady', familychat.jarvis_cfg('function_url') IS NOT NULL,
    'tools', familychat.jarvis_allowed_tools(v_me),
    'memoryCount', (SELECT count(*) FROM "JarvisMemory" WHERE "userId" = v_me),
    'reminders', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'text', text, 'dueAt', "dueAt") ORDER BY "dueAt"), '[]') FROM "JarvisReminder" WHERE "userId" = v_me AND "sentAt" IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.fc_jarvis_save_settings(p_enabled boolean, p_voice boolean, p_brief boolean, p_brief_time text, p_show_provider boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text;
BEGIN
  PERFORM familychat.fc_require_active();
  IF p_brief_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'Brief time must be HH:MM'; END IF;
  INSERT INTO "JarvisSettings" ("userId", enabled, "voiceReplies", "morningBrief", "briefTime", "showProvider", "updatedAt")
  VALUES (v_me, p_enabled, p_voice, p_brief, p_brief_time::time, p_show_provider, now())
  ON CONFLICT ("userId") DO UPDATE SET enabled = EXCLUDED.enabled, "voiceReplies" = EXCLUDED."voiceReplies", "morningBrief" = EXCLUDED."morningBrief",
    "briefTime" = EXCLUDED."briefTime", "showProvider" = EXCLUDED."showProvider", "updatedAt" = now(),
    "lastBriefOn" = CASE WHEN EXCLUDED."briefTime" <> "JarvisSettings"."briefTime" THEN NULL ELSE "JarvisSettings"."lastBriefOn" END;
  RETURN public.fc_jarvis_get_settings();
END $$;

CREATE OR REPLACE FUNCTION public.fc_jarvis_memories() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'fact', fact, 'category', category, 'createdAt', "createdAt") ORDER BY "createdAt" DESC), '[]')
          FROM "JarvisMemory" WHERE "userId" = auth.uid()::text);
END $$;

CREATE OR REPLACE FUNCTION public.fc_jarvis_delete_memory(p_id text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
BEGIN
  PERFORM familychat.fc_require_active();
  IF p_id IS NULL THEN DELETE FROM "JarvisMemory" WHERE "userId" = auth.uid()::text;            -- forget everything
  ELSE DELETE FROM "JarvisMemory" WHERE id = p_id AND "userId" = auth.uid()::text; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fc_jarvis_delete_reminder(p_id text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
BEGIN
  PERFORM familychat.fc_require_active();
  DELETE FROM "JarvisReminder" WHERE id = p_id AND "userId" = auth.uid()::text AND "sentAt" IS NULL;
END $$;

-- "Ask Jarvis" on any message in a chat I'm in
CREATE OR REPLACE FUNCTION public.fc_jarvis_ask(p_message_id text, p_question text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth', 'extensions' AS $$
DECLARE v_me text := auth.uid()::text; m "Message"; v_job bigint; v_rate int; v_recent int;
BEGIN
  PERFORM familychat.fc_require_active();
  SELECT * INTO m FROM "Message" WHERE id = p_message_id AND NOT "deletedForEveryone";
  IF NOT FOUND OR NOT familychat.fc_is_member(m."conversationId") THEN RAISE EXCEPTION 'Message not found'; END IF;
  IF length(coalesce(p_question, '')) > 1000 THEN RAISE EXCEPTION 'Question is too long'; END IF;
  IF (SELECT enabled FROM "JarvisSettings" WHERE "userId" = v_me) IS FALSE THEN RAISE EXCEPTION 'Jarvis is switched off in your settings'; END IF;
  v_rate := coalesce(familychat.jarvis_cfg('rate_per_hour')::int, 30);
  SELECT count(*) INTO v_recent FROM "JarvisJob" WHERE "userId" = v_me AND "createdAt" > now() - interval '1 hour' AND status <> 'limited';
  IF v_recent >= v_rate THEN RAISE EXCEPTION 'You''ve reached % Jarvis requests this hour. Try again later.', v_rate; END IF;
  INSERT INTO "JarvisJob" ("userId", "conversationId", "messageId", kind, prompt)
  VALUES (v_me, m."conversationId", m.id, 'ask', coalesce(nullif(btrim(p_question), ''), 'Explain this message briefly. If it makes factual claims, say whether they hold up.'))
  RETURNING id INTO v_job;
  PERFORM familychat.jarvis_dispatch(v_job);
  RETURN jsonb_build_object('job', v_job);
END $$;

-- Approve / Cancel on a pending action. Only the person who asked can decide, within 10 minutes.
CREATE OR REPLACE FUNCTION public.fc_jarvis_decide(p_action_id text, p_approve boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth', 'extensions' AS $$
DECLARE v_me text := auth.uid()::text; a "JarvisAction"; v_out jsonb; v_text text;
BEGIN
  PERFORM familychat.fc_require_active();
  SELECT * INTO a FROM "JarvisAction" WHERE id = p_action_id AND "userId" = v_me FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Action not found'; END IF;
  IF a.status <> 'pending' THEN RETURN jsonb_build_object('status', a.status); END IF;
  IF now() > coalesce(a."expiresAt", a."createdAt" + interval '10 minutes') THEN
    UPDATE "JarvisAction" SET status = 'expired', "decidedAt" = now() WHERE id = a.id;
    PERFORM familychat.jarvis_post(a."conversationId", 'That request expired. Ask me again if you still want it.');
    RETURN jsonb_build_object('status', 'expired');
  END IF;
  IF NOT p_approve THEN
    UPDATE "JarvisAction" SET status = 'cancelled', "decidedAt" = now() WHERE id = a.id;
    PERFORM familychat.jarvis_post(a."conversationId", 'Cancelled. Nothing was done.');
    RETURN jsonb_build_object('status', 'cancelled');
  END IF;
  -- re-check the permission at decision time (a role may have changed since)
  IF familychat.jarvis_level_rank((SELECT "minLevel" FROM "JarvisPermission" WHERE tool = a.tool)) > familychat.jarvis_level_rank(familychat.jarvis_level(v_me)) THEN
    UPDATE "JarvisAction" SET status = 'denied', "decidedAt" = now() WHERE id = a.id;
    RETURN jsonb_build_object('status', 'denied');
  END IF;
  BEGIN
    v_out := familychat.jarvis_tool_exec(v_me, a."conversationId", a.tool, a.input);
    UPDATE "JarvisAction" SET status = 'done', output = v_out, "decidedAt" = now() WHERE id = a.id;
    v_text := CASE a.tool WHEN 'create_event' THEN 'Done: "' || (a.input->>'title') || '" is in the calendar.'
                          WHEN 'run_n8n_workflow' THEN 'Done: started ' || (a.input->>'workflow') || '.'
                          WHEN 'home_arm' THEN 'Sent: arming the alarm (' || CASE a.input->>'action' WHEN 'arm_away' THEN 'away' ELSE 'stay' END || ')' || CASE WHEN jsonb_array_length(coalesce(a.input->'bypass', '[]')) > 0 THEN ', bypassing ' || (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(a.input->'bypass') x) ELSE '' END || '. If a door is open it won''t arm; the Home tab will say.'
                          WHEN 'home_run_scene' THEN 'Sent: scene "' || coalesce(v_out->>'scene', a.input->>'scene') || '"' ||
                            CASE WHEN jsonb_array_length(coalesce(v_out->'skipped', '[]')) > 0 THEN ' (skipped: ' || (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(v_out->'skipped') x) || ')' ELSE '' END || '.'
                          WHEN 'clear_overdue' THEN CASE WHEN coalesce((v_out->>'moved')::int, 0) = 0 THEN '✅ Nothing to move — no overdue tasks left.'
                            ELSE '✅ Moved to ' || coalesce(a.input->>'to', 'today') || E'\n• ' || (v_out->>'moved') || ' task' || CASE WHEN v_out->>'moved' = '1' THEN '' ELSE 's' END END
                          WHEN 'create_task' THEN E'✅ Added to your tasks\n• ' || coalesce(a.input->>'title', 'the task')
                          WHEN 'update_task' THEN E'✅ Updated\n• ' || coalesce(v_out->'task'->>'title', 'the task') ||
                            CASE WHEN v_out->'task'->>'due' IS NOT NULL THEN ' · ' || to_char((v_out->'task'->>'due')::timestamptz AT TIME ZONE CASE WHEN (v_out->'task'->>'allDay')::boolean THEN 'UTC' ELSE familychat.task_tz(v_me) END, 'Dy DD Mon') ELSE '' END
                          ELSE 'Done.' END;
  EXCEPTION WHEN OTHERS THEN
    UPDATE "JarvisAction" SET status = 'failed', output = jsonb_build_object('error', SQLERRM), "decidedAt" = now() WHERE id = a.id;
    v_text := 'That didn''t work: ' || SQLERRM;
  END;
  PERFORM set_config('request.jwt.claim.sub', v_me, true);
  PERFORM familychat.jarvis_post(a."conversationId", v_text);
  RETURN jsonb_build_object('status', (SELECT status FROM "JarvisAction" WHERE id = a.id), 'output', v_out);
END $$;

-- pending approvals of mine in a chat (the app shows Approve / Cancel on those)
CREATE OR REPLACE FUNCTION public.fc_jarvis_pending(p_conv text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'tool', tool, 'input', input, 'createdAt', "createdAt")), '[]')
          FROM "JarvisAction" WHERE "userId" = auth.uid()::text AND "conversationId" = p_conv AND status = 'pending' AND now() <= coalesce("expiresAt", "createdAt" + interval '10 minutes'));
END $$;

-- Owner: usage this month (how much Jarvis is costing)
CREATE OR REPLACE FUNCTION public.fc_jarvis_usage() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
BEGIN
  PERFORM familychat.fc_require_active();
  IF familychat.jarvis_level(auth.uid()::text) <> 'owner' THEN RAISE EXCEPTION 'Owner only'; END IF;
  RETURN jsonb_build_object(
    'month', to_char(now(), 'YYYY-MM'),
    'requests', (SELECT count(*) FROM "JarvisJob" WHERE "createdAt" >= date_trunc('month', now()) AND status IN ('done', 'failed')),
    'costUsd', (SELECT round(coalesce(sum("costMicros"), 0) / 1e6, 4) FROM "JarvisJob" WHERE "createdAt" >= date_trunc('month', now())),
    'limitUsd', familychat.jarvis_cfg('monthly_budget_usd')::numeric,
    'avgLatencyMs', (SELECT round(avg("latencyMs")) FROM "JarvisJob" WHERE "createdAt" >= date_trunc('month', now()) AND "latencyMs" IS NOT NULL),
    'byModel', (SELECT coalesce(jsonb_object_agg(coalesce(model, '?'), n), '{}') FROM (SELECT model, count(*) n FROM "JarvisJob" WHERE "createdAt" >= date_trunc('month', now()) AND model IS NOT NULL GROUP BY 1) t));
END $$;

-- ---------- reminders + morning brief (no AI needed) ----------
CREATE OR REPLACE FUNCTION familychat.jarvis_send_due_reminders() RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN SELECT * FROM "JarvisReminder" WHERE "sentAt" IS NULL AND "dueAt" <= now() ORDER BY "dueAt" LIMIT 200 FOR UPDATE SKIP LOCKED LOOP
    UPDATE "JarvisReminder" SET "sentAt" = now() WHERE id = r.id;
    IF r."dueAt" < now() - interval '2 hours' THEN CONTINUE; END IF;   -- don't fire very stale ones (e.g. after an outage)
    PERFORM familychat.jarvis_post(familychat.jarvis_dm(r."userId"), '⏰ Reminder: ' || r.text);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION familychat.jarvis_brief_text(p_user text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE v_tz text; v_from timestamptz; v_to timestamptz; v_ev jsonb; v_tasks jsonb; v_lines text[] := '{}'; e jsonb; v_name text; n int := 0;
BEGIN
  SELECT coalesce("timeZone", 'America/Toronto'), split_part(name, ' ', 1) INTO v_tz, v_name FROM "User" WHERE id = p_user;
  v_from := (date_trunc('day', now() AT TIME ZONE v_tz)) AT TIME ZONE v_tz;
  v_to := v_from + interval '1 day';
  PERFORM set_config('request.jwt.claim.sub', p_user, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  v_lines := v_lines || ('Good morning ' || v_name || '. Here''s ' || to_char(now() AT TIME ZONE v_tz, 'FMDay FMDD FMMonth') || ':');
  BEGIN v_ev := coalesce(public.fc_cal_list(v_from, v_to)->'events', '[]'); EXCEPTION WHEN OTHERS THEN v_ev := '[]'; END;
  IF jsonb_array_length(coalesce(v_ev, '[]')) = 0 THEN v_lines := v_lines || '📅 Nothing in the calendar today.'::text;
  ELSE
    v_lines := v_lines || '📅 Today:'::text;
    FOR e IN SELECT * FROM jsonb_array_elements(v_ev) LIMIT 8 LOOP
      v_lines := v_lines || ('  • ' || CASE WHEN (e->>'allDay')::boolean THEN 'All day' ELSE to_char((e->>'startsAt')::timestamptz AT TIME ZONE v_tz, 'HH24:MI') END || '  ' || coalesce(e->>'title', ''));
    END LOOP;
  END IF;
  BEGIN v_tasks := public.fc_my_tasks(); EXCEPTION WHEN OTHERS THEN v_tasks := '[]'; END;
  FOR e IN SELECT * FROM jsonb_array_elements(coalesce(v_tasks, '[]')) t
           WHERE t->>'doneAt' IS NULL AND (t->>'dueAt' IS NULL OR (t->>'dueAt')::timestamptz < v_to) ORDER BY t->>'dueAt' NULLS LAST LIMIT 5 LOOP
    IF n = 0 THEN v_lines := v_lines || '✅ Tasks:'::text; END IF;
    n := n + 1;
    v_lines := v_lines || ('  • ' || (e->>'title') || CASE WHEN (e->>'dueAt')::timestamptz < v_from THEN ' (overdue)' ELSE '' END);
  END LOOP;
  FOR e IN SELECT jsonb_build_object('text', text, 'dueAt', "dueAt") FROM "JarvisReminder" WHERE "userId" = p_user AND "sentAt" IS NULL AND "dueAt" < v_to ORDER BY "dueAt" LOOP
    v_lines := v_lines || ('⏰ ' || to_char((e->>'dueAt')::timestamptz AT TIME ZONE v_tz, 'HH24:MI') || '  ' || (e->>'text'));
  END LOOP;
  RETURN array_to_string(v_lines, E'\n');
END $$;

CREATE OR REPLACE FUNCTION familychat.jarvis_send_briefs() RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE r record; n int := 0; v_local timestamp;
BEGIN
  FOR r IN SELECT s.*, coalesce(u."timeZone", 'America/Toronto') tz FROM "JarvisSettings" s JOIN "User" u ON u.id = s."userId"
           WHERE s."morningBrief" AND s.enabled AND u."isActive" LOOP
    v_local := now() AT TIME ZONE r.tz;
    IF v_local::time >= r."briefTime" AND v_local::time < r."briefTime" + interval '2 hours'
       AND (r."lastBriefOn" IS NULL OR r."lastBriefOn" < v_local::date) THEN
      UPDATE "JarvisSettings" SET "lastBriefOn" = v_local::date WHERE "userId" = r."userId";
      PERFORM familychat.jarvis_post(familychat.jarvis_dm(r."userId"), familychat.jarvis_brief_text(r."userId"));
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;

-- alerts from n8n / the home app: POST /rest/v1/rpc/fc_jarvis_alert {p_secret, p_text}. Goes to the owner's Jarvis chat.
CREATE OR REPLACE FUNCTION public.fc_jarvis_alert(p_secret text, p_text text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'extensions' AS $$
DECLARE v_hash text := familychat.jarvis_cfg('alert_secret_hash'); v_owner text := familychat.jarvis_cfg('owner_user_id');
BEGIN
  IF v_hash IS NULL OR p_secret IS NULL OR encode(digest(p_secret, 'sha256'), 'hex') <> v_hash THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF p_text IS NULL OR btrim(p_text) = '' OR length(p_text) > 2000 THEN RAISE EXCEPTION 'Alert text must be 1-2000 characters'; END IF;
  IF (SELECT count(*) FROM "Message" WHERE "senderId" = 'jarvis' AND content LIKE '🚨%' AND "createdAt" > now() - interval '1 minute') >= 10 THEN
    RAISE EXCEPTION 'Too many alerts (10 per minute)'; END IF;
  RETURN jsonb_build_object('message_id', familychat.jarvis_post(familychat.jarvis_dm(v_owner), '🚨 ' || btrim(p_text)));
END $$;

-- clean up: jobs stuck in 'running' (function crashed) and old rows
CREATE OR REPLACE FUNCTION familychat.jarvis_housekeeping() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE r record;
BEGIN
  FOR r IN UPDATE "JarvisJob" SET status = 'failed', error = 'timed out', "finishedAt" = now()
           WHERE (status = 'running' AND "startedAt" < now() - interval '3 minutes') OR (status = 'queued' AND "createdAt" < now() - interval '10 minutes')
           RETURNING * LOOP
    PERFORM familychat.jarvis_post(r."conversationId", 'Oops, my brain hiccupped 🤖💫 Give it another go in a moment?', r."messageId");
  END LOOP;
  UPDATE "JarvisAction" SET status = 'expired' WHERE status = 'pending' AND now() > coalesce("expiresAt", "createdAt" + interval '10 minutes');
  DELETE FROM "JarvisReminder" WHERE "sentAt" < now() - interval '30 days';
  DELETE FROM "JarvisJob" WHERE "createdAt" < now() - interval '180 days';
  DELETE FROM "JarvisAction" WHERE "createdAt" < now() - interval '180 days';
END $$;

SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname IN ('jarvis-minutely', 'jarvis-briefs');
SELECT cron.schedule('jarvis-minutely', '* * * * *', $$SELECT familychat.jarvis_send_due_reminders(); SELECT familychat.jarvis_housekeeping();$$);
SELECT cron.schedule('jarvis-briefs', '*/5 * * * *', $$SELECT familychat.jarvis_send_briefs();$$);

-- ---------- who may call what ----------
DO $$ DECLARE f text; BEGIN
  -- internal helpers + Edge Function entry points: service role only
  FOREACH f IN ARRAY ARRAY[
    'familychat.jarvis_cfg(text)', 'familychat.jarvis_level(text)', 'familychat.jarvis_allowed_tools(text)', 'familychat.jarvis_dm(text)',
    'familychat.jarvis_post(text,text,text)', 'familychat.jarvis_route()', 'familychat.jarvis_dispatch(bigint)',
    'familychat.jarvis_tool_exec(text,text,text,jsonb)', 'familychat.jarvis_send_due_reminders()', 'familychat.jarvis_brief_text(text)',
    'familychat.jarvis_send_briefs()', 'familychat.jarvis_housekeeping()',
    'public.jarvis_run_tool(bigint,text,jsonb)', 'public.jarvis_claim_job(bigint)',
    'public.jarvis_finish_job(bigint,text,text,text,text,text,integer,integer,integer,bigint)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.jarvis_run_tool(bigint,text,jsonb)', 'public.jarvis_claim_job(bigint)',
    'public.jarvis_finish_job(bigint,text,text,text,text,text,integer,integer,integer,bigint)'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
  -- app RPCs: signed-in users
  FOREACH f IN ARRAY ARRAY['public.fc_jarvis_open_chat()', 'public.fc_jarvis_get_settings()', 'public.fc_jarvis_save_settings(boolean,boolean,boolean,text,boolean)',
    'public.fc_jarvis_memories()', 'public.fc_jarvis_delete_memory(text)', 'public.fc_jarvis_delete_reminder(text)', 'public.fc_jarvis_ask(text,text)',
    'public.fc_jarvis_decide(text,boolean)', 'public.fc_jarvis_pending(text)', 'public.fc_jarvis_usage()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
  -- alert endpoint: secret-checked, callable without signing in (like the bot API)
  REVOKE ALL ON FUNCTION public.fc_jarvis_alert(text,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.fc_jarvis_alert(text,text) TO anon, authenticated;
END $$;
