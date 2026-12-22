-- Buttons instead of "reply to me": the evening wrap-up and the 2pm "still open today" message now carry an Approve button that
-- moves the open tasks to tomorrow. The move action gets include_today so it covers today's tasks, not only the overdue ones.

DROP FUNCTION IF EXISTS public.fc_tasks_clear_overdue(text);
CREATE OR REPLACE FUNCTION public.fc_tasks_clear_overdue(p_to text DEFAULT 'today', p_include_today boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_tz text := familychat.task_tz(auth.uid()::text); v_day date; n int;
BEGIN
  PERFORM familychat.fc_require_active();
  v_day := (now() AT TIME ZONE v_tz)::date + CASE WHEN p_to = 'tomorrow' THEN 1 ELSE 0 END;
  WITH moved AS (
    -- keep the time of day; if that time has already gone by today, it becomes an all-day task for today
    UPDATE "Task" t SET "dueAt" = CASE WHEN t."allDay" OR (v_day + (t."dueAt" AT TIME ZONE v_tz)::time) AT TIME ZONE v_tz <= now()
                                       THEN v_day::timestamp AT TIME ZONE 'UTC'
                                       ELSE (v_day + (t."dueAt" AT TIME ZONE v_tz)::time) AT TIME ZONE v_tz END,
                        "allDay" = t."allDay" OR (v_day + (t."dueAt" AT TIME ZONE v_tz)::time) AT TIME ZONE v_tz <= now(),
                        "updatedAt" = now()
    FROM "TaskList" l
    WHERE l.id = t."listId" AND (l.scope = 'FAMILY' OR l."ownerId" = v_me) AND t."doneAt" IS NULL AND t."dueAt" IS NOT NULL
      AND (t."assigneeId" = v_me OR (t."assigneeId" IS NULL AND (t."createdBy" = v_me OR l."ownerId" = v_me)))
      AND CASE WHEN p_include_today
               THEN (t."dueAt" AT TIME ZONE CASE WHEN t."allDay" THEN 'UTC' ELSE v_tz END)::date <= (now() AT TIME ZONE v_tz)::date
               ELSE CASE WHEN t."allDay" THEN (t."dueAt" AT TIME ZONE 'UTC')::date < (now() AT TIME ZONE v_tz)::date ELSE t."dueAt" < now() END END
    RETURNING 1)
  SELECT count(*) INTO n FROM moved;
  RETURN jsonb_build_object('moved', n, 'to', v_day);
END $$;
REVOKE ALL ON FUNCTION public.fc_tasks_clear_overdue(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fc_tasks_clear_overdue(text, boolean) TO authenticated;

DO $patch$
DECLARE d text; d2 text;
BEGIN
  -- the Jarvis task tool passes include_today through
  d := pg_get_functiondef('familychat.jarvis_task_tool(text,jsonb)'::regprocedure);
  IF position('include_today' IN d) = 0 THEN
    d2 := replace(d, 'public.fc_tasks_clear_overdue(coalesce(p_input->>''to'', ''today''))',
                     'public.fc_tasks_clear_overdue(coalesce(p_input->>''to'', ''today''), coalesce((p_input->>''include_today'')::boolean, false))');
    IF d2 = d THEN RAISE EXCEPTION 'jarvis_task_tool is not the expected version'; END IF;
    EXECUTE d2;
  END IF;
  -- the wrap-up and the "still open today" message get the button
  d := pg_get_functiondef('familychat.jarvis_checkins(text,timestamptz)'::regprocedure);
  IF position('include_today' IN d) = 0 THEN
    d2 := replace(d, E'E''\\n\\nReply “move them to tomorrow” and I will.'' ELSE E''\\n\\nAll clear. Nice work.'' END)::int;',
                     E'E''\\n\\nTap Approve to move them all to tomorrow.'' ELSE E''\\n\\nAll clear. Nice work.'' END,\n        CASE WHEN v_open > 0 THEN ''clear_overdue'' END, CASE WHEN v_open > 0 THEN ''{"to":"tomorrow","include_today":true}''::jsonb END)::int;');
    IF d2 = d THEN RAISE EXCEPTION 'wrap-up text not found'; END IF;
    d := d2;
    d2 := replace(d, E'E''\\n• … and '' || (v_open - 6) || '' more'' ELSE '''' END)::int;',
                     E'E''\\n• … and '' || (v_open - 6) || '' more'' ELSE '''' END || E''\\n\\nApprove moves them all to tomorrow.'',\n        ''clear_overdue'', ''{"to":"tomorrow","include_today":true}''::jsonb)::int;');
    IF d2 = d THEN RAISE EXCEPTION 'still-open text not found'; END IF;
    EXECUTE d2;
  END IF;
END $patch$;

-- the button says what it does: "Move to tomorrow" instead of "Approve" (other actions keep Approve)
CREATE OR REPLACE FUNCTION public.fc_jarvis_action_label(p_action_id text) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
  SELECT CASE WHEN a.tool = 'clear_overdue' THEN CASE WHEN a.input->>'to' = 'tomorrow' THEN 'Move to tomorrow' ELSE 'Move to today' END END
  FROM "JarvisAction" a WHERE a.id = p_action_id AND a."userId" = auth.uid()::text
$$;
REVOKE ALL ON FUNCTION public.fc_jarvis_action_label(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fc_jarvis_action_label(text) TO authenticated;

-- and the messages say so, in every place that used to say "Approve moves them all to tomorrow"
DO $txt$
DECLARE r record; d text; d2 text;
BEGIN
  FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname IN ('familychat', 'public') AND p.prokind = 'f'
              AND (p.prosrc LIKE '%Approve moves them all to tomorrow.%' OR p.prosrc LIKE '%Tap Approve to move them all to tomorrow.%') LOOP
    d := pg_get_functiondef(r.sig);
    d2 := replace(replace(d, 'Approve moves them all to tomorrow.', 'Tap “Move to tomorrow” to move them all, or ✏️ to tell me what else.'),
                              'Tap Approve to move them all to tomorrow.', 'Tap “Move to tomorrow” to move them all, or ✏️ to tell me what else.');
    IF d2 <> d THEN EXECUTE d2; RAISE NOTICE 'updated %', r.sig; END IF;
  END LOOP;
END $txt$;
