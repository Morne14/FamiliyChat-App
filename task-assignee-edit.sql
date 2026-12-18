-- The person a task is assigned to can edit its date, reminders, notes and steps, even when it sits in someone
-- else's private list (they could already see and tick it). Title, list, assignee, repeat and priority stay the owner's.
DO $patch$
DECLARE d text := pg_get_functiondef('public.fc_task_upsert(text,jsonb)'::regprocedure); a int; b int;
BEGIN
  IF position('v_assigned' IN d) > 0 THEN RETURN; END IF;   -- already patched
  a := position('  IF NOT EXISTS (SELECT 1 FROM "TaskList" WHERE id = v_list' IN d);
  b := position('  IF p_task ? ''assigneeId'' AND' IN d);
  IF a = 0 OR b <= a OR position('v_rem int[];' IN d) = 0 THEN RAISE EXCEPTION 'fc_task_upsert is not the expected version'; END IF;
  d := left(d, a - 1) || $new$  v_assigned := p_id IS NOT NULL AND EXISTS (SELECT 1 FROM "Task" t JOIN "TaskList" l ON l.id = t."listId"
    WHERE t.id = p_id AND t."assigneeId" = v_me AND l.scope <> 'FAMILY' AND l."ownerId" IS DISTINCT FROM v_me);
  IF v_assigned THEN
    IF EXISTS (SELECT 1 FROM "Task" t WHERE t.id = p_id AND (
         v_list <> t."listId"
      OR (p_task ? 'title' AND btrim(coalesce(p_task->>'title', '')) <> btrim(t.title))
      OR (p_task ? 'assigneeId' AND p_task->>'assigneeId' IS DISTINCT FROM t."assigneeId")
      OR (p_task ? 'repeat' AND coalesce(p_task->>'repeat', 'NONE') <> t.repeat)
      OR (p_task ? 'repeatEvery' AND coalesce((p_task->>'repeatEvery')::int, 1) <> t."repeatEvery")
      OR (p_task ? 'repeatFromDone' AND coalesce((p_task->>'repeatFromDone')::boolean, false) <> t."repeatFromDone")
      OR (p_task ? 'priority' AND coalesce((p_task->>'priority')::int, 0) <> t.priority))) THEN
      RAISE EXCEPTION 'This task was assigned to you. You can change the date, reminders, notes and steps.';
    END IF;
  ELSE
$new$ || substr(d, a, b - a) || E'  END IF;\n' || substr(d, b);
  d := replace(d, 'v_rem int[];', 'v_rem int[]; v_assigned boolean;');
  EXECUTE d;
END $patch$;
