-- One-tap buttons on more Jarvis messages (patches the live functions; safe to re-run):
--   task starting soon  -> "Mark done"
--   dinner not planned  -> Jarvis suggests a recipe from the cookbook, "Plan it" puts it on tomorrow's dinner
--   meeting finished    -> "Show my tasks", and ✏️ Something else to paste the notes
DO $patch$
DECLARE d text; d2 text;
BEGIN
  d := pg_get_functiondef('familychat.jarvis_alerts_for(text,boolean)'::regprocedure);
  IF position('''update_task''' IN d) = 0 THEN
    d2 := replace(d, $q$' steps still open.', ''))::int;$q$,
      $q$' steps still open.', '') || E'\n\nTap “Mark done” when finished, or ✏️ to change it.', 'update_task', jsonb_build_object('id', t.id, 'done', true))::int;$q$);
    IF d2 = d THEN RAISE EXCEPTION 'task_soon text not found'; END IF;
    d := d2;
  END IF;
  IF position('v_rtitle' IN d) = 0 THEN
    d2 := replace(d, $q$E'🍽 Dinner tomorrow\n• Nothing planned yet\n\nSay “pick a dinner for tomorrow” and I''ll choose one, or plan it in Cookbook → This week.')::int;$q$,
      $q$E'🍽 Dinner tomorrow\n• Nothing planned yet\n\n' || CASE WHEN v_rid IS NOT NULL THEN 'How about “' || v_rtitle || E'”? Tap “Plan it” to add it, or ✏️ for something else.' ELSE 'Plan it in Cookbook → This week, or ask me to pick one.' END,
      CASE WHEN v_rid IS NOT NULL THEN 'meal_plan_set' END,
      CASE WHEN v_rid IS NOT NULL THEN jsonb_build_object('day', v_tom, 'slot', 'dinner', 'recipe_id', v_rid) END)::int;$q$);
    IF d2 = d THEN RAISE EXCEPTION 'dinner text not found'; END IF;
    d := replace(d2, 'n := n + familychat.jarvis_alert(p_user, ''no_dinner''',
      E'SELECT r.id, r.title INTO v_rid, v_rtitle FROM "Recipe" r ORDER BY random() LIMIT 1;\n      n := n + familychat.jarvis_alert(p_user, ''no_dinner''');
    d := replace(d, 'DECLARE ', 'DECLARE v_rid text; v_rtitle text; ');
  END IF;
  EXECUTE d;

  d := pg_get_functiondef('familychat.jarvis_meeting_alert(text,text,timestamptz,timestamptz,timestamptz)'::regprocedure);
  IF position('list_tasks' IN d) = 0 THEN
    d2 := replace(d, $q$Type them or paste your notes and I''ll turn them into tasks.')::int;$q$,
      $q$Tap ✏️ Something else, type or paste your notes, and I will turn them into tasks.', 'list_tasks', '{"view":"mine"}'::jsonb)::int;$q$);
    IF d2 = d THEN RAISE EXCEPTION 'meeting_after text not found'; END IF;
    EXECUTE d2;
  END IF;
END $patch$;

CREATE OR REPLACE FUNCTION public.fc_jarvis_action_label(p_action_id text) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
  SELECT CASE a.tool
    WHEN 'clear_overdue' THEN CASE WHEN a.input->>'to' = 'tomorrow' THEN 'Move to tomorrow' ELSE 'Move to today' END
    WHEN 'update_task' THEN CASE WHEN (a.input->>'done')::boolean IS TRUE AND NOT (a.input ? 'title') THEN 'Mark done' END
    WHEN 'meal_plan_set' THEN 'Plan it'
    WHEN 'list_tasks' THEN 'Show my tasks'
  END
  FROM "JarvisAction" a WHERE a.id = p_action_id AND a."userId" = auth.uid()::text
$$;
