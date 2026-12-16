-- Jarvis can tick/untick a task step (update_task tick_steps / untick_steps), and rewriting a task's steps
-- no longer wipes the ticks of steps whose wording is unchanged. Safe to re-run. Patches jarvis_task_tool in place.
DO $do$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(oid) INTO d FROM pg_proc WHERE pronamespace = 'familychat'::regnamespace AND proname = 'jarvis_task_tool';
  IF position('tick_steps' IN d) > 0 THEN RETURN; END IF;

  -- 1. keep the tick on steps that are still there
  IF position($a$jsonb_build_object('text', x #>> '{}', 'done', false)$a$ IN d) = 0 THEN RAISE EXCEPTION 'checklist anchor missing'; END IF;
  d := replace(d, $a$jsonb_build_object('text', x #>> '{}', 'done', false)$a$,
    $b$jsonb_build_object('text', x #>> '{}', 'done', coalesce((SELECT bool_or((o->>'done')::boolean) FROM "Task" ot, jsonb_array_elements(ot.checklist) o
          WHERE ot.id = p_input->>'id' AND lower(btrim(o->>'text')) = lower(btrim(x #>> '{}'))), false))$b$);

  -- 2. tick / untick by wording (exact first, then "contains"); goes through fc_task_check, which checks permission
  IF position($a$IF p_input ? 'done' THEN PERFORM public.fc_task_set_done$a$ IN d) = 0 THEN RAISE EXCEPTION 'done anchor missing'; END IF;
  d := replace(d, $a$IF p_input ? 'done' THEN PERFORM public.fc_task_set_done$a$,
    $b$IF p_input ? 'tick_steps' OR p_input ? 'untick_steps' THEN
        DECLARE s record; v_idx int[];
        BEGIN
          FOR s IN SELECT value AS txt, true AS tick FROM jsonb_array_elements_text(coalesce(p_input->'tick_steps', '[]'))
                   UNION ALL SELECT value, false FROM jsonb_array_elements_text(coalesce(p_input->'untick_steps', '[]')) LOOP
            SELECT array_agg((o.n - 1)::int) INTO v_idx FROM "Task" t, jsonb_array_elements(t.checklist) WITH ORDINALITY o(item, n)
              WHERE t.id = p_input->>'id' AND lower(btrim(o.item->>'text')) = lower(btrim(s.txt));
            IF v_idx IS NULL AND length(btrim(s.txt)) >= 3 THEN
              SELECT array_agg((o.n - 1)::int) INTO v_idx FROM "Task" t, jsonb_array_elements(t.checklist) WITH ORDINALITY o(item, n)
                WHERE t.id = p_input->>'id' AND position(lower(btrim(s.txt)) IN lower(o.item->>'text')) > 0;
            END IF;
            IF v_idx IS NULL THEN RAISE EXCEPTION 'No step on that task matches "%"', s.txt; END IF;
            IF array_length(v_idx, 1) > 1 THEN RAISE EXCEPTION 'More than one step matches "%": use the exact wording', s.txt; END IF;
            PERFORM public.fc_task_check(p_input->>'id', v_idx[1], s.tick);
            r := NULL;
          END LOOP;
        END;
      END IF;
      IF p_input ? 'done' THEN PERFORM public.fc_task_set_done$b$);
  EXECUTE d;
END $do$;
