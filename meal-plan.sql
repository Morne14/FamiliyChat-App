-- Weekly meal planner. Needs cookbook.sql, tasks2.sql, tasks-jarvis.sql. Safe to re-run.
--   * one shared family plan: a day + slot (breakfast / lunch / dinner) holds a cookbook recipe or a plain note ("Takeaway")
--   * adults plan; kids can see it
--   * "add the week to Groceries" merges every planned recipe (scaled to its servings) into the Groceries list
--   * tonight's dinner shows in the 7:30 brief; Jarvis can read, fill and change the plan

CREATE TABLE IF NOT EXISTS familychat."MealPlan" (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  day date NOT NULL,
  slot text NOT NULL DEFAULT 'dinner' CHECK (slot IN ('breakfast', 'lunch', 'dinner')),
  "recipeId" text REFERENCES familychat."Recipe"(id) ON DELETE CASCADE,
  note text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 1 AND 200),
  servings numeric CHECK (servings IS NULL OR servings BETWEEN 0.25 AND 100),
  "createdBy" text NOT NULL REFERENCES familychat."User"(id),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  CHECK ("recipeId" IS NOT NULL OR note IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS meal_plan_day ON familychat."MealPlan" (day, slot);
ALTER TABLE familychat."MealPlan" ENABLE ROW LEVEL SECURITY;      -- no policies: only the functions below can read or write it
REVOKE ALL ON familychat."MealPlan" FROM anon, authenticated;

CREATE OR REPLACE FUNCTION familychat.meal_json(m familychat."MealPlan") RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
  SELECT jsonb_build_object('id', m.id, 'day', m.day, 'slot', m.slot, 'note', m.note, 'servings', coalesce(m.servings, r.servings),
    'recipeId', m."recipeId", 'title', coalesce(r.title, m.note), 'photoUrl', coalesce(r."photoUrl", r."originalPhotoUrl"),
    'totalMin', nullif(coalesce(r."prepMin", 0) + coalesce(r."cookMin", 0), 0), 'recipeServings', r.servings,
    'by', (SELECT split_part(name, ' ', 1) FROM "User" WHERE id = m."createdBy"))
  FROM (SELECT 1) x LEFT JOIN "Recipe" r ON r.id = m."recipeId"
$$;

CREATE OR REPLACE FUNCTION familychat.meal_can_plan(p_user text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
  SELECT coalesce(familychat.jarvis_level(p_user), 'child') IN ('adult', 'owner')
$$;

-- the plan for p_days days from p_from (default: this Monday, in my time zone)
CREATE OR REPLACE FUNCTION public.fc_meal_week(p_from date DEFAULT NULL, p_days int DEFAULT 7) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_today date := (now() AT TIME ZONE familychat.task_tz(auth.uid()::text))::date; v_from date; n int := least(greatest(coalesce(p_days, 7), 1), 31);
BEGIN
  PERFORM familychat.fc_require_active();
  v_from := coalesce(p_from, v_today - (extract(isodow FROM v_today)::int - 1));
  RETURN jsonb_build_object('from', v_from, 'today', v_today, 'canPlan', familychat.meal_can_plan(v_me),
    'days', (SELECT jsonb_agg(jsonb_build_object('day', d::date,
               'meals', (SELECT coalesce(jsonb_agg(familychat.meal_json(m) ORDER BY array_position(ARRAY['breakfast','lunch','dinner'], m.slot), m."createdAt"), '[]')
                         FROM "MealPlan" m WHERE m.day = d::date)) ORDER BY d)
             FROM generate_series(v_from, v_from + n - 1, interval '1 day') d));
END $$;

-- add or change one meal. p_meal: { day, slot, recipeId | note, servings }
CREATE OR REPLACE FUNCTION public.fc_meal_set(p_id text, p_meal jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; m "MealPlan";
BEGIN
  PERFORM familychat.fc_require_active();
  IF NOT familychat.meal_can_plan(v_me) THEN RAISE EXCEPTION 'Ask a parent to change the meal plan'; END IF;
  IF jsonb_typeof(p_meal) <> 'object' THEN RAISE EXCEPTION 'Bad meal'; END IF;
  IF p_meal ? 'recipeId' AND p_meal->>'recipeId' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Recipe" WHERE id = p_meal->>'recipeId') THEN
    RAISE EXCEPTION 'That recipe is not in the cookbook'; END IF;
  IF p_id IS NULL THEN
    INSERT INTO "MealPlan" (day, slot, "recipeId", note, servings, "createdBy")
    VALUES ((p_meal->>'day')::date, coalesce(p_meal->>'slot', 'dinner'), p_meal->>'recipeId', nullif(btrim(p_meal->>'note'), ''),
            (p_meal->>'servings')::numeric, v_me)
    RETURNING * INTO m;
  ELSE
    UPDATE "MealPlan" SET
      day = CASE WHEN p_meal ? 'day' THEN (p_meal->>'day')::date ELSE day END,
      slot = CASE WHEN p_meal ? 'slot' THEN p_meal->>'slot' ELSE slot END,
      "recipeId" = CASE WHEN p_meal ? 'recipeId' THEN p_meal->>'recipeId' ELSE "recipeId" END,
      note = CASE WHEN p_meal ? 'note' THEN nullif(btrim(p_meal->>'note'), '') ELSE note END,
      servings = CASE WHEN p_meal ? 'servings' THEN (p_meal->>'servings')::numeric ELSE servings END
    WHERE id = p_id RETURNING * INTO m;
    IF NOT FOUND THEN RAISE EXCEPTION 'Meal not found'; END IF;
  END IF;
  IF m.day IS NULL THEN RAISE EXCEPTION 'Pick a day'; END IF;
  RETURN familychat.meal_json(m);
END $$;

CREATE OR REPLACE FUNCTION public.fc_meal_delete(p_id text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
BEGIN
  PERFORM familychat.fc_require_active();
  IF NOT familychat.meal_can_plan(auth.uid()::text) THEN RAISE EXCEPTION 'Ask a parent to change the meal plan'; END IF;
  DELETE FROM "MealPlan" WHERE id = p_id;
END $$;

-- every planned recipe from p_from to p_to (inclusive) into Groceries, merged and scaled
CREATE OR REPLACE FUNCTION public.fc_meal_to_groceries(p_from date, p_to date) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_sel jsonb; v_n int;
BEGIN
  PERFORM familychat.fc_require_active();
  IF NOT familychat.meal_can_plan(auth.uid()::text) THEN RAISE EXCEPTION 'Ask a parent to add the week to Groceries'; END IF;
  IF p_to < p_from OR p_to - p_from > 31 THEN RAISE EXCEPTION 'Pick up to a month'; END IF;
  SELECT jsonb_agg(jsonb_build_object('id', "recipeId", 'servings', servings)), count(*) INTO v_sel, v_n
    FROM "MealPlan" WHERE day BETWEEN p_from AND p_to AND "recipeId" IS NOT NULL;
  IF v_n IS NULL OR v_n = 0 THEN RAISE EXCEPTION 'No recipes planned for those days'; END IF;
  RETURN public.fc_recipe_to_groceries(v_sel) || jsonb_build_object('meals', v_n);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['fc_meal_week(date,int)', 'fc_meal_set(text,jsonb)', 'fc_meal_delete(text)', 'fc_meal_to_groceries(date,date)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION familychat.meal_json(familychat."MealPlan"), familychat.meal_can_plan(text) FROM PUBLIC, anon, authenticated;

-- ---------- Jarvis ----------
CREATE OR REPLACE FUNCTION familychat.jarvis_meal_tool(p_tool text, p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE r jsonb;
BEGIN
  IF p_tool = 'meal_plan_get' THEN
    r := public.fc_meal_week((p_input->>'from')::date, coalesce((p_input->>'days')::int, 7));
    RETURN jsonb_build_object('today', r->'today', 'days', (SELECT jsonb_agg(jsonb_build_object('day', to_char((d->>'day')::date, 'Dy YYYY-MM-DD'),
      'meals', (SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', m->'id', 'slot', m->'slot', 'title', m->'title', 'recipe_id', m->'recipeId',
                 'servings', m->'servings', 'minutes', m->'totalMin'))), '[]') FROM jsonb_array_elements(d->'meals') m))) FROM jsonb_array_elements(r->'days') d));
  ELSIF p_tool = 'meal_plan_set' THEN
    IF coalesce((p_input->>'remove')::boolean, false) THEN
      PERFORM public.fc_meal_delete(p_input->>'id'); RETURN jsonb_build_object('removed', true);
    END IF;
    r := public.fc_meal_set(nullif(p_input->>'id', ''), jsonb_strip_nulls(jsonb_build_object('day', p_input->'day', 'slot', p_input->'slot',
           'recipeId', p_input->'recipe_id', 'note', p_input->'note', 'servings', p_input->'servings')));
    RETURN jsonb_build_object('meal', jsonb_build_object('id', r->'id', 'day', r->'day', 'slot', r->'slot', 'title', r->'title', 'servings', r->'servings'));
  ELSIF p_tool = 'meal_plan_groceries' THEN
    RETURN public.fc_meal_to_groceries((p_input->>'from')::date, (p_input->>'to')::date) || jsonb_build_object('note', 'Added to the family "Groceries" list.');
  END IF;
  RAISE EXCEPTION 'Unknown meal tool %', p_tool;
END $$;
REVOKE ALL ON FUNCTION familychat.jarvis_meal_tool(text, jsonb) FROM PUBLIC, anon, authenticated;

INSERT INTO familychat."JarvisPermission" (tool, "minLevel", "requiresConfirm") VALUES
  ('meal_plan_get', 'child', false), ('meal_plan_set', 'adult', false), ('meal_plan_groceries', 'adult', false)
ON CONFLICT (tool) DO UPDATE SET "minLevel" = EXCLUDED."minLevel", "requiresConfirm" = EXCLUDED."requiresConfirm";
