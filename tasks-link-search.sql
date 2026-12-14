-- Tasks 2.0 follow-ups: (1) a task Jarvis makes from a chat mention is linked back to that message,
-- (2) a search_tasks tool ("find my task about the dentist"). Safe to re-run. Patches the live functions in place.

-- (1) jarvis_run_tool: for create_task from a group chat (mention/ask), stamp the triggering message id. The model can't
--     choose the id: any '_source_message' it sends is dropped first. DMs aren't linked (the message is in the Jarvis chat).
DO $do$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef('public.jarvis_run_tool(bigint,text,jsonb)'::regprocedure) INTO d;
  IF position('_source_message' IN d) = 0 THEN
    d := replace(d, $a$  v_level := familychat.jarvis_level(j."userId");$a$,
$b$  p_input := coalesce(p_input, '{}'::jsonb) - '_source_message';
  IF p_tool = 'create_task' AND j.kind IN ('mention', 'ask') AND j."messageId" IS NOT NULL THEN
    p_input := p_input || jsonb_build_object('_source_message', j."messageId");
  END IF;
  v_level := familychat.jarvis_level(j."userId");$b$);
    IF position('_source_message' IN d) = 0 THEN RAISE EXCEPTION 'jarvis_run_tool patch did not apply'; END IF;
    EXECUTE d;
  END IF;
END $do$;

-- (2) jarvis_task_tool: create_task reads _source_message; new search_tasks.
DO $do$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef('familychat.jarvis_task_tool(text,jsonb)'::regprocedure) INTO d;
  IF position('_source_message' IN d) = 0 THEN
    d := replace(d, $a$    IF p_tool = 'create_task' THEN
      r := public.fc_task_upsert(NULL, v);$a$,
$b$    IF p_tool = 'create_task' THEN
      IF nullif(p_input->>'_source_message', '') IS NOT NULL THEN v := v || jsonb_build_object('sourceMessageId', p_input->>'_source_message'); END IF;
      r := public.fc_task_upsert(NULL, v);$b$);
    IF position('_source_message' IN d) = 0 THEN RAISE EXCEPTION 'jarvis_task_tool link patch did not apply'; END IF;
  END IF;
  IF position('''search_tasks''' IN d) = 0 THEN
    d := replace(d, $a$  ELSIF p_tool = 'clear_overdue' THEN$a$,
$b$  ELSIF p_tool = 'search_tasks' THEN
    IF length(btrim(coalesce(p_input->>'query', ''))) < 2 THEN RAISE EXCEPTION 'What should I search for?'; END IF;
    r := public.fc_tasks_view('all', NULL, NULL);
    RETURN jsonb_build_object('timezone', v_tz, 'matches', (SELECT coalesce(jsonb_agg(m), '[]') FROM (
      SELECT jsonb_strip_nulls(jsonb_build_object('id', t->>'id', 'title', t->>'title',
               'status', CASE WHEN t->>'doneAt' IS NOT NULL THEN 'done' ELSE 'open' END,
               'due', CASE WHEN t->>'dueAt' IS NULL THEN NULL WHEN (t->>'allDay')::boolean THEN to_char((t->>'dueAt')::timestamptz AT TIME ZONE 'UTC', 'Dy DD Mon YYYY')
                           ELSE to_char((t->>'dueAt')::timestamptz AT TIME ZONE v_tz, 'Dy DD Mon YYYY HH24:MI') END,
               'who', t->'assigneeName', 'list', t->'listName')) AS m
      FROM (SELECT x AS t FROM jsonb_array_elements(
              coalesce(r->'sections'->'overdue', '[]') || coalesce(r->'sections'->'today', '[]') || coalesce(r->'sections'->'tomorrow', '[]')
              || coalesce(r->'sections'->'week', '[]') || coalesce(r->'sections'->'later', '[]') || coalesce(r->'sections'->'someday', '[]')
              || CASE WHEN coalesce((p_input->>'include_done')::boolean, false)
                      THEN coalesce(public.fc_tasks_view('done', NULL, NULL)->'sections'->'done', '[]') ELSE '[]'::jsonb END) x) s
      WHERE lower(coalesce(t->>'title', '') || ' ' || coalesce(t->>'notes', '') || ' ' || coalesce(t->>'checklist', '')) LIKE '%' || lower(btrim(p_input->>'query')) || '%'
      LIMIT 15) q));
  ELSIF p_tool = 'clear_overdue' THEN$b$);
    IF position('''search_tasks''' IN d) = 0 THEN RAISE EXCEPTION 'jarvis_task_tool search patch did not apply'; END IF;
  END IF;
  EXECUTE d;
END $do$;

-- dispatcher: route search_tasks to the task tool, and give adults the permission (same level as list_tasks)
DO $do$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef('familychat.jarvis_tool_exec(text,text,text,jsonb)'::regprocedure) INTO d;
  IF position('''search_tasks''' IN d) = 0 THEN
    d := replace(d, $a$'list_tasks', 'create_task', 'update_task', 'clear_overdue', 'nudge_task' THEN$a$,
                    $b$'list_tasks', 'create_task', 'update_task', 'clear_overdue', 'nudge_task', 'search_tasks' THEN$b$);
    IF position('''search_tasks''' IN d) = 0 THEN RAISE EXCEPTION 'dispatcher patch did not apply'; END IF;
    EXECUTE d;
  END IF;
END $do$;

INSERT INTO familychat."JarvisPermission" (tool, "minLevel", "requiresConfirm")
SELECT 'search_tasks', "minLevel", false FROM familychat."JarvisPermission" WHERE tool = 'list_tasks'
ON CONFLICT (tool) DO NOTHING;
