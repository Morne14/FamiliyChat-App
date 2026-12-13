-- Jarvis board tools: look at the person's boards, draw a mind map on a new whiteboard, turn a board into Planner tasks.
-- Adults only. Everything runs as the asking person (jarvis_tool_exec has set auth.uid()), so board sharing rules still apply.
INSERT INTO familychat."JarvisPermission" (tool, "minLevel", "requiresConfirm") VALUES
  ('board_list', 'adult', false), ('board_read', 'adult', false), ('board_map', 'adult', false), ('board_to_tasks', 'adult', false)
ON CONFLICT (tool) DO UPDATE SET "minLevel" = EXCLUDED."minLevel", "requiresConfirm" = EXCLUDED."requiresConfirm";

CREATE OR REPLACE FUNCTION familychat.jarvis_board_tool(p_tool text, p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE
  v_me text := auth.uid()::text; v_out jsonb; v_b jsonb; v_items jsonb := '[]'; v_id text; v_br jsonb; v_ch jsonb; v_n int := 0; v_k int; v_j int; v_cnt int;
  v_ang numeric; v_x numeric; v_y numeric; v_cols text[] := ARRAY['#fde68a','#bfdbfe','#bbf7d0','#fbcfe8','#ddd6fe','#fed7aa'];
  v_made int := 0; v_goal int := 0; it jsonb; v_text text; v_title text; v_res jsonb;
BEGIN
  IF p_tool = 'board_list' THEN
    RETURN jsonb_build_object('boards', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', b->>'id', 'title', b->>'title', 'kind', k, 'role', b->>'role'))
      FROM (SELECT jsonb_array_elements(public.fc_boards(kk)->'boards') b, kk k FROM unnest(ARRAY['vision','whiteboard']) kk) x), '[]'));

  ELSIF p_tool = 'board_read' THEN
    v_b := public.fc_board_get(p_input->>'board_id');
    RETURN jsonb_build_object('title', v_b->>'title', 'kind', v_b->>'kind', 'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', i->>'id', 'type', i->>'type',
        'text', coalesce(nullif(i->'data'->>'text', ''), i->'data'->>'title', i->'data'->>'caption'),
        'steps', CASE WHEN i->>'type' = 'goal' THEN (SELECT jsonb_agg(s->>'text') FROM jsonb_array_elements(coalesce(i->'data'->'steps', '[]')) s) END))
      FROM jsonb_array_elements(v_b->'items') i WHERE i->>'type' IN ('note','text','shape','goal','photo')), '[]'));

  ELSIF p_tool = 'board_map' THEN
    v_title := left(btrim(coalesce(p_input->>'center', p_input->>'title', '')), 80);
    IF v_title = '' THEN RAISE EXCEPTION 'What is the middle idea?'; END IF;
    v_br := coalesce(p_input->'branches', '[]');
    IF jsonb_typeof(v_br) <> 'array' OR jsonb_array_length(v_br) = 0 THEN RAISE EXCEPTION 'Give me at least one branch'; END IF;
    v_cnt := least(jsonb_array_length(v_br), 12);
    v_b := public.fc_board_save(NULL, jsonb_build_object('title', left(coalesce(nullif(btrim(p_input->>'title'), ''), v_title), 80), 'kind', 'whiteboard', 'background', jsonb_build_object('type', 'grid')));
    v_items := jsonb_build_array(jsonb_build_object('id', 'm' || substr(md5(random()::text), 1, 9), 'type', 'shape', 'x', -150, 'y', -80, 'w', 300, 'h', 160, 'z', 1,
      'data', jsonb_build_object('kind', 'ellipse', 'stroke', '#111827', 'fill', '#fde68a', 'sw', 4, 'text', v_title)));
    FOR v_k IN 0 .. v_cnt - 1 LOOP
      v_ang := 2 * pi() * v_k / v_cnt - pi() / 2;
      v_x := round(cos(v_ang) * 520); v_y := round(sin(v_ang) * 400);
      v_text := left(btrim(CASE WHEN jsonb_typeof(v_br->v_k) = 'string' THEN v_br->>v_k ELSE v_br->v_k->>'text' END), 200);
      CONTINUE WHEN coalesce(v_text, '') = '';
      v_items := v_items || jsonb_build_array(jsonb_build_object('id', 'm' || substr(md5(random()::text), 1, 9), 'type', 'note', 'x', v_x - 100, 'y', v_y - 70, 'w', 200, 'h', 140, 'z', 2,
        'data', jsonb_build_object('text', v_text, 'color', v_cols[1 + v_k % 6])));
      IF jsonb_typeof(v_br->v_k) = 'object' AND jsonb_typeof(v_br->v_k->'children') = 'array' THEN
        FOR v_j IN 0 .. least(jsonb_array_length(v_br->v_k->'children'), 4) - 1 LOOP
          v_text := left(btrim(v_br->v_k->'children'->>v_j), 120);
          CONTINUE WHEN coalesce(v_text, '') = '';
          v_items := v_items || jsonb_build_array(jsonb_build_object('id', 'm' || substr(md5(random()::text), 1, 9), 'type', 'note',
            'x', round(cos(v_ang) * 900) - 80 + (v_j % 2) * 20, 'y', round(sin(v_ang) * 700) - 55 + (v_j - 1) * 120, 'w', 160, 'h', 110, 'z', 2,
            'data', jsonb_build_object('text', v_text, 'color', v_cols[1 + v_k % 6])));
        END LOOP;
      END IF;
    END LOOP;
    PERFORM public.fc_board_put(v_b->>'id', v_items);
    RETURN jsonb_build_object('board_id', v_b->>'id', 'title', v_b->>'title', 'items', jsonb_array_length(v_items), 'note', 'It is on the Boards tab under Whiteboards.');

  ELSIF p_tool = 'board_to_tasks' THEN
    v_b := public.fc_board_get(p_input->>'board_id');
    IF v_b->>'role' NOT IN ('owner', 'edit') THEN RAISE EXCEPTION 'You can only look at that board, so I can''t change it'; END IF;
    FOR it IN SELECT * FROM jsonb_array_elements(v_b->'items') LOOP
      EXIT WHEN v_made + v_goal >= 25;
      IF it->>'type' = 'goal' THEN
        v_res := public.fc_board_goal_tasks(it->>'id', NULL);
        v_goal := v_goal + coalesce((v_res->>'created')::int, 0);
      ELSIF it->>'type' = 'note' AND coalesce((it->'data'->>'tasked')::boolean, false) = false AND btrim(coalesce(it->'data'->>'text', '')) <> '' THEN
        v_text := btrim(it->'data'->>'text');
        PERFORM familychat.jarvis_task_tool('create_task', jsonb_build_object('title', left(split_part(v_text, E'\n', 1), 120),
          'notes', nullif(btrim(substr(v_text, length(split_part(v_text, E'\n', 1)) + 1)), '') ));
        PERFORM public.fc_board_put(v_b->>'id', jsonb_build_array(jsonb_build_object('id', it->>'id', 'data', (it->'data') || '{"tasked": true}'::jsonb)));
        v_made := v_made + 1;
      END IF;
    END LOOP;
    RETURN jsonb_build_object('tasks_from_notes', v_made, 'tasks_from_goal_steps', v_goal, 'note', 'They are in Planner → Tasks.');
  END IF;
  RAISE EXCEPTION 'Unknown board tool %', p_tool;
END $$;
REVOKE ALL ON FUNCTION familychat.jarvis_board_tool(text, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION familychat.jarvis_tool_exec(p_user text, p_conv text, p_tool text, p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'familychat', 'public', 'extensions'
AS $fn$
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
  WHEN 'board_list', 'board_read', 'board_map', 'board_to_tasks' THEN
    v_out := familychat.jarvis_board_tool(p_tool, p_input);                  -- jarvis-boards.sql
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
END $fn$
;
