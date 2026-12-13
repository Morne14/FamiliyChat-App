-- Weekly shopping agent, phase 1 (no store logins, nothing is ever ordered here). Needs cookbook.sql, meal-plan.sql, tasks2.sql, jarvis*.sql. Safe to re-run.
--   * fc_shop_build   : this week's list = planned recipes (scaled) + staples + open "Groceries" tasks + things added by hand, minus what's in the pantry
--   * price book      : prices typed in (or learned later) per item and store; basket totals per store and a budget bar
--   * approval        : only a person can approve (never Jarvis); going over budget needs a second, explicit confirm
--   * after the shop  : "Done" records what was spent and ticks the Groceries tasks

CREATE TABLE IF NOT EXISTS familychat."ShopConfig" (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  "weeklyBudgetCents" int NOT NULL DEFAULT 20000 CHECK ("weeklyBudgetCents" BETWEEN 0 AND 10000000),
  stores text[] NOT NULL DEFAULT ARRAY['Walmart', 'Costco', 'FreshCo'],
  "pickupDay" int CHECK ("pickupDay" IS NULL OR "pickupDay" BETWEEN 1 AND 7),
  "autoStaples" boolean NOT NULL DEFAULT true
);
INSERT INTO familychat."ShopConfig" (id) VALUES (1) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS familychat."ShopStaple" (
  key text PRIMARY KEY, name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  amount text CHECK (amount IS NULL OR length(amount) <= 40), store text CHECK (store IS NULL OR length(store) <= 30),
  "createdBy" text NOT NULL REFERENCES familychat."User"(id), "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS familychat."ShopPantry" (
  key text PRIMARY KEY, name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  "createdBy" text NOT NULL REFERENCES familychat."User"(id), "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS familychat."ShopPrice" (
  key text NOT NULL, store text NOT NULL CHECK (length(store) BETWEEN 1 AND 30),
  "priceCents" int NOT NULL CHECK ("priceCents" BETWEEN 0 AND 1000000), "seenAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (key, store)
);
CREATE TABLE IF NOT EXISTS familychat."ShopRun" (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "weekStart" date NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'ordered', 'skipped')),
  items jsonb NOT NULL DEFAULT '[]',
  "actualCents" int CHECK ("actualCents" IS NULL OR "actualCents" BETWEEN 0 AND 10000000),
  store text, "createdBy" text NOT NULL REFERENCES familychat."User"(id), "approvedBy" text REFERENCES familychat."User"(id),
  "approvedAt" timestamptz, "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now()
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['ShopConfig', 'ShopStaple', 'ShopPantry', 'ShopPrice', 'ShopRun'] LOOP
    EXECUTE format('ALTER TABLE familychat.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON familychat.%I FROM anon, authenticated', t);
  END LOOP;
END $$;

-- ---------- helpers ----------
CREATE OR REPLACE FUNCTION familychat.shop_can(p_user text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$ SELECT coalesce(familychat.jarvis_level(p_user), 'child') IN ('adult', 'owner') $$;

CREATE OR REPLACE FUNCTION familychat.shop_key(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT lower(regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g')) $$;

CREATE OR REPLACE FUNCTION familychat.shop_aisle(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN lower(p) ~ '(apple|banana|orange|lemon|lime|berr|grape|melon|tomato|onion|garlic|potato|carrot|lettuce|spinach|kale|pepper|cucumber|celery|broccoli|cauliflower|mushroom|avocado|zucchini|ginger|cilantro|parsley|basil|mint|herb|squash|corn|cabbage|salad|fruit|veg)' THEN 'Produce'
    WHEN lower(p) ~ '(chicken|beef|pork|turkey|lamb|bacon|sausage|ham|steak|mince|ground|fish|salmon|tuna|shrimp|prawn|meat)' THEN 'Meat & fish'
    WHEN lower(p) ~ '(milk|cheese|butter|yogurt|yoghurt|cream|egg|margarine)' THEN 'Dairy & eggs'
    WHEN lower(p) ~ '(bread|bun|roll|bagel|tortilla|wrap|pita|bakery)' THEN 'Bakery'
    WHEN lower(p) ~ '(frozen|ice cream)' THEN 'Frozen'
    WHEN lower(p) ~ '(rice|pasta|noodle|flour|sugar|oil|vinegar|sauce|stock|broth|bean|lentil|chickpea|oat|cereal|spice|salt|pepper|cumin|paprika|can |canned|soup|nut|honey|syrup|ketchup|mustard|mayo)' THEN 'Dry goods & cans'
    WHEN lower(p) ~ '(juice|soda|water|coffee|tea|wine|beer)' THEN 'Drinks'
    WHEN lower(p) ~ '(soap|shampoo|toilet|paper|towel|detergent|clean|diaper|toothpaste|foil|wrap|bag)' THEN 'Household'
    ELSE 'Other' END $$;

-- best known price for an item, or the price at the item's chosen store
CREATE OR REPLACE FUNCTION familychat.shop_reprice(p_items jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
DECLARE r jsonb := '[]'; it jsonb; pr record;
BEGIN
  FOR it IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    it := it - 'priceCents' - 'priceStore';
    SELECT store, "priceCents" INTO pr FROM "ShopPrice" WHERE key = it->>'key'
      AND (nullif(it->>'store', '') IS NULL OR store = it->>'store') ORDER BY "priceCents" LIMIT 1;
    IF FOUND THEN it := it || jsonb_build_object('priceCents', pr."priceCents", 'priceStore', pr.store); END IF;
    r := r || jsonb_build_array(it);
  END LOOP;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION familychat.shop_run_json(p_run familychat."ShopRun") RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
DECLARE c "ShopConfig"; v_est int; v_unp int; v_stores jsonb; v_spent int;
BEGIN
  SELECT * INTO c FROM "ShopConfig" WHERE id = 1;
  SELECT coalesce(sum((i->>'priceCents')::int), 0), count(*) FILTER (WHERE i->>'priceCents' IS NULL) INTO v_est, v_unp
    FROM jsonb_array_elements(p_run.items) i WHERE coalesce((i->>'skip')::boolean, false) = false;
  SELECT coalesce(jsonb_agg(jsonb_build_object('store', s,
      'totalCents', (SELECT sum(sp."priceCents") FROM jsonb_array_elements(p_run.items) i JOIN "ShopPrice" sp ON sp.key = i->>'key' AND sp.store = s
                      WHERE coalesce((i->>'skip')::boolean, false) = false),
      'missing', (SELECT count(*) FROM jsonb_array_elements(p_run.items) i WHERE coalesce((i->>'skip')::boolean, false) = false
                   AND NOT EXISTS (SELECT 1 FROM "ShopPrice" sp WHERE sp.key = i->>'key' AND sp.store = s)))), '[]')
    INTO v_stores FROM unnest(c.stores) s;
  SELECT coalesce(sum("actualCents"), 0) INTO v_spent FROM "ShopRun" WHERE "weekStart" = p_run."weekStart" AND status = 'ordered';
  RETURN jsonb_build_object('id', p_run.id, 'weekStart', p_run."weekStart", 'status', p_run.status, 'items', p_run.items,
    'estCents', v_est, 'unpriced', v_unp, 'stores', v_stores, 'budgetCents', c."weeklyBudgetCents", 'over', v_est > c."weeklyBudgetCents",
    'actualCents', p_run."actualCents", 'spentCents', v_spent, 'store', p_run.store, 'approvedAt', p_run."approvedAt",
    'approvedBy', (SELECT split_part(name, ' ', 1) FROM "User" WHERE id = p_run."approvedBy"),
    'count', (SELECT count(*) FROM jsonb_array_elements(p_run.items) i WHERE coalesce((i->>'skip')::boolean, false) = false));
END $$;

-- ---------- RPCs ----------
-- everything the Shop screen needs in one call
CREATE OR REPLACE FUNCTION public.fc_shop_state(p_week date DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_today date := (now() AT TIME ZONE familychat.task_tz(auth.uid()::text))::date; v_week date; v_run "ShopRun"; c "ShopConfig";
BEGIN
  PERFORM familychat.fc_require_active();
  IF NOT familychat.shop_can(v_me) THEN RAISE EXCEPTION 'Shopping is for parents'; END IF;
  v_week := coalesce(p_week, v_today - (extract(isodow FROM v_today)::int - 1));
  SELECT * INTO c FROM "ShopConfig" WHERE id = 1;
  SELECT * INTO v_run FROM "ShopRun" WHERE "weekStart" = v_week;
  RETURN jsonb_build_object('week', v_week, 'today', v_today,
    'config', jsonb_build_object('budgetCents', c."weeklyBudgetCents", 'stores', c.stores, 'pickupDay', c."pickupDay", 'autoStaples', c."autoStaples"),
    'run', CASE WHEN v_run.id IS NULL THEN NULL ELSE familychat.shop_run_json(v_run) END,
    'staples', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', name, 'amount', amount, 'store', store) ORDER BY name), '[]') FROM "ShopStaple"),
    'pantry', (SELECT coalesce(jsonb_agg(name ORDER BY name), '[]') FROM "ShopPantry"),
    'history', (SELECT coalesce(jsonb_agg(jsonb_build_object('weekStart', "weekStart", 'actualCents', "actualCents", 'store', store) ORDER BY "weekStart" DESC), '[]')
                  FROM (SELECT * FROM "ShopRun" WHERE status = 'ordered' ORDER BY "weekStart" DESC LIMIT 8) h));
END $$;

-- build (or rebuild, if still a draft) the list for p_days days from p_from (default: today)
CREATE OR REPLACE FUNCTION public.fc_shop_build(p_from date DEFAULT NULL, p_days int DEFAULT 7) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_today date := (now() AT TIME ZONE familychat.task_tz(auth.uid()::text))::date; v_from date; v_to date; v_week date;
  v_run "ShopRun"; c "ShopConfig"; v_items jsonb := '[]'; v_old jsonb := '[]'; g record; it jsonb; o jsonb; v_list text; v_pantry int := 0; v_amt text;
BEGIN
  PERFORM familychat.fc_require_active();
  IF NOT familychat.shop_can(v_me) THEN RAISE EXCEPTION 'Ask a parent to build the shopping list'; END IF;
  v_from := coalesce(p_from, v_today); v_to := v_from + least(greatest(coalesce(p_days, 7), 1), 14) - 1;
  v_week := v_from - (extract(isodow FROM v_from)::int - 1);
  SELECT * INTO c FROM "ShopConfig" WHERE id = 1;
  SELECT * INTO v_run FROM "ShopRun" WHERE "weekStart" = v_week;
  IF v_run.id IS NOT NULL AND v_run.status <> 'draft' THEN RAISE EXCEPTION 'This week''s shop is already % — reopen it first', v_run.status; END IF;
  IF v_run.id IS NOT NULL THEN v_old := v_run.items; END IF;

  -- 1. planned recipes, scaled to the servings planned
  FOR g IN
    SELECT familychat.shop_key(i->>'item') AS key, min(btrim(i->>'item')) AS name, lower(coalesce(i->>'unit', '')) AS unit,
           sum(CASE WHEN jsonb_typeof(i->'qty') = 'number' THEN (i->>'qty')::numeric * coalesce(m.servings / nullif(r.servings, 0), 1) END) AS qty,
           string_agg(DISTINCT r.title, ', ') AS recipes
      FROM "MealPlan" m JOIN "Recipe" r ON r.id = m."recipeId" CROSS JOIN LATERAL jsonb_array_elements(r.ingredients) i
     WHERE m.day BETWEEN v_from AND v_to AND btrim(coalesce(i->>'item', '')) <> '' AND lower(i->>'item') !~ '(^|\s)(salt|water)(\s|$)'
     GROUP BY 1, 3
  LOOP
    v_amt := CASE WHEN g.qty IS NOT NULL THEN trim(trailing '.' FROM trim(trailing '0' FROM round(g.qty, 2)::text)) || CASE WHEN g.unit <> '' THEN ' ' || g.unit ELSE '' END ELSE NULL END;
    v_items := v_items || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id', g.key || '|' || g.unit, 'key', g.key, 'name', g.name, 'amount', v_amt,
      'source', 'meal', 'recipes', g.recipes, 'aisle', familychat.shop_aisle(g.name))));
  END LOOP;

  -- 2. staples
  IF c."autoStaples" THEN
    FOR g IN SELECT * FROM "ShopStaple" LOOP
      IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_items) x WHERE x->>'key' = g.key) THEN
        v_items := v_items || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id', g.key || '|', 'key', g.key, 'name', g.name, 'amount', g.amount,
          'source', 'staple', 'store', g.store, 'aisle', familychat.shop_aisle(g.name))));
      END IF;
    END LOOP;
  END IF;

  -- 3. what's been added by hand: open tasks on the family Groceries list, and manual items from the last draft
  SELECT id INTO v_list FROM "TaskList" WHERE scope = 'FAMILY' AND lower(name) = 'groceries' ORDER BY "createdAt" LIMIT 1;
  IF v_list IS NOT NULL THEN
    FOR g IN SELECT familychat.shop_key(split_part(title, ' — ', 1)) AS key, btrim(split_part(title, ' — ', 1)) AS name,
                    nullif(btrim(substr(title, strpos(title, ' — ') + 3)), '') AS amount, strpos(title, ' — ') AS pos
               FROM "Task" WHERE "listId" = v_list AND "doneAt" IS NULL AND btrim(title) <> ''
    LOOP
      IF g.key <> '' AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_items) x WHERE x->>'key' = g.key) THEN
        v_items := v_items || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id', g.key || '|', 'key', g.key, 'name', g.name,
          'amount', CASE WHEN g.pos > 0 THEN g.amount END, 'source', 'list', 'aisle', familychat.shop_aisle(g.name))));
      END IF;
    END LOOP;
  END IF;
  FOR o IN SELECT * FROM jsonb_array_elements(v_old) LOOP
    IF o->>'source' = 'manual' AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_items) x WHERE x->>'key' = o->>'key') THEN v_items := v_items || jsonb_build_array(o); END IF;
  END LOOP;

  -- 4. pantry: leave out meal/staple items the family already has (hand-added things always stay)
  SELECT count(*) INTO v_pantry FROM jsonb_array_elements(v_items) x
   WHERE x->>'source' IN ('meal', 'staple') AND EXISTS (SELECT 1 FROM "ShopPantry" p WHERE p.key = x->>'key');
  SELECT coalesce(jsonb_agg(x), '[]') INTO v_items FROM jsonb_array_elements(v_items) x
   WHERE NOT (x->>'source' IN ('meal', 'staple') AND EXISTS (SELECT 1 FROM "ShopPantry" p WHERE p.key = x->>'key'));

  -- keep the person's earlier choices on items that are still there (skip, store, amount they typed)
  SELECT coalesce(jsonb_agg(CASE WHEN old.j IS NULL THEN x ELSE x || jsonb_strip_nulls(jsonb_build_object('skip', old.j->'skip', 'store', old.j->'store',
      'amount', CASE WHEN (old.j->>'fixed')::boolean THEN old.j->'amount' END, 'fixed', old.j->'fixed')) END), '[]') INTO v_items
    FROM jsonb_array_elements(v_items) x
    LEFT JOIN LATERAL (SELECT o2 AS j FROM jsonb_array_elements(v_old) o2 WHERE o2->>'id' = x->>'id' LIMIT 1) old ON true;
  v_items := familychat.shop_reprice(v_items);

  IF v_run.id IS NULL THEN
    INSERT INTO "ShopRun" ("weekStart", items, "createdBy") VALUES (v_week, v_items, v_me) RETURNING * INTO v_run;
  ELSE
    UPDATE "ShopRun" SET items = v_items, "updatedAt" = now() WHERE id = v_run.id RETURNING * INTO v_run;
  END IF;
  RETURN jsonb_build_object('run', familychat.shop_run_json(v_run), 'inPantry', v_pantry, 'from', v_from, 'to', v_to,
    'meals', (SELECT count(*) FROM "MealPlan" WHERE day BETWEEN v_from AND v_to AND "recipeId" IS NOT NULL));
END $$;

-- change one item of a draft: { skip, amount, store, priceCents (needs a store), remove }; unknown id + name = add by hand
CREATE OR REPLACE FUNCTION public.fc_shop_item(p_run text, p_id text, p_patch jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_run "ShopRun"; v_items jsonb := '[]'; it jsonb; v_found boolean := false; v_name text; v_key text; v_store text;
BEGIN
  PERFORM familychat.fc_require_active();
  IF NOT familychat.shop_can(v_me) THEN RAISE EXCEPTION 'Ask a parent to change the shopping list'; END IF;
  IF jsonb_typeof(p_patch) <> 'object' THEN RAISE EXCEPTION 'Bad change'; END IF;
  SELECT * INTO v_run FROM "ShopRun" WHERE id = p_run FOR UPDATE;
  IF v_run.id IS NULL THEN RAISE EXCEPTION 'No such shopping list'; END IF;
  IF v_run.status <> 'draft' THEN RAISE EXCEPTION 'This list is % — reopen it to change it', v_run.status; END IF;
  IF jsonb_array_length(v_run.items) >= 200 AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_run.items) x WHERE x->>'id' = p_id) THEN RAISE EXCEPTION 'That is a very long list'; END IF;
  FOR it IN SELECT * FROM jsonb_array_elements(v_run.items) LOOP
    IF it->>'id' = p_id THEN
      v_found := true;
      IF coalesce((p_patch->>'remove')::boolean, false) THEN
        IF it->>'source' = 'manual' THEN CONTINUE; END IF;
        it := it || '{"skip": true}';
      END IF;
      IF p_patch ? 'skip' THEN it := it || jsonb_build_object('skip', coalesce((p_patch->>'skip')::boolean, false)); END IF;
      IF p_patch ? 'amount' THEN it := it || jsonb_build_object('amount', left(nullif(btrim(p_patch->>'amount'), ''), 40), 'fixed', true); END IF;
      IF p_patch ? 'store' THEN it := it || jsonb_build_object('store', left(nullif(btrim(p_patch->>'store'), ''), 30)); END IF;
      IF p_patch ? 'priceCents' AND p_patch->>'priceCents' IS NOT NULL THEN
        v_store := coalesce(nullif(btrim(p_patch->>'store'), ''), it->>'store', it->>'priceStore');
        IF v_store IS NULL THEN RAISE EXCEPTION 'Pick a store for that price'; END IF;
        INSERT INTO "ShopPrice" (key, store, "priceCents") VALUES (it->>'key', left(v_store, 30), (p_patch->>'priceCents')::int)
          ON CONFLICT (key, store) DO UPDATE SET "priceCents" = EXCLUDED."priceCents", "seenAt" = now();
      END IF;
    END IF;
    v_items := v_items || jsonb_build_array(it);
  END LOOP;
  IF NOT v_found THEN
    v_name := left(btrim(coalesce(p_patch->>'name', '')), 80); v_key := familychat.shop_key(v_name);
    IF v_key = '' THEN RAISE EXCEPTION 'What should I add?'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_items) x WHERE x->>'key' = v_key) THEN
      v_items := (SELECT jsonb_agg(CASE WHEN x->>'key' = v_key THEN x - 'skip' ELSE x END) FROM jsonb_array_elements(v_items) x);   -- already there: just make sure it's on
    ELSE
      v_items := v_items || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id', v_key || '|', 'key', v_key, 'name', v_name,
        'amount', left(nullif(btrim(p_patch->>'amount'), ''), 40), 'source', 'manual', 'aisle', familychat.shop_aisle(v_name), 'store', nullif(btrim(p_patch->>'store'), ''))));
    END IF;
  END IF;
  UPDATE "ShopRun" SET items = familychat.shop_reprice(v_items), "updatedAt" = now() WHERE id = p_run RETURNING * INTO v_run;
  RETURN familychat.shop_run_json(v_run);
END $$;

-- a person approves the list. Over budget needs p_confirm_over = true. Approving does not order anything.
CREATE OR REPLACE FUNCTION public.fc_shop_approve(p_run text, p_confirm_over boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_run "ShopRun"; j jsonb;
BEGIN
  PERFORM familychat.fc_require_active();
  IF NOT familychat.shop_can(v_me) THEN RAISE EXCEPTION 'Ask a parent to approve the shopping list'; END IF;
  SELECT * INTO v_run FROM "ShopRun" WHERE id = p_run FOR UPDATE;
  IF v_run.id IS NULL THEN RAISE EXCEPTION 'No such shopping list'; END IF;
  IF v_run.status <> 'draft' THEN RAISE EXCEPTION 'This list is already %', v_run.status; END IF;
  j := familychat.shop_run_json(v_run);
  IF (j->>'count')::int = 0 THEN RAISE EXCEPTION 'The list is empty'; END IF;
  IF (j->>'over')::boolean AND NOT coalesce(p_confirm_over, false) THEN RAISE EXCEPTION 'OVER_BUDGET: this is over the weekly budget — confirm to approve anyway'; END IF;
  UPDATE "ShopRun" SET status = 'approved', "approvedBy" = v_me, "approvedAt" = now(), "updatedAt" = now() WHERE id = p_run RETURNING * INTO v_run;
  RETURN familychat.shop_run_json(v_run);
END $$;

-- reopen an approved list, or skip the week
CREATE OR REPLACE FUNCTION public.fc_shop_status(p_run text, p_status text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_run "ShopRun";
BEGIN
  PERFORM familychat.fc_require_active();
  IF NOT familychat.shop_can(v_me) THEN RAISE EXCEPTION 'Ask a parent'; END IF;
  IF p_status NOT IN ('draft', 'skipped') THEN RAISE EXCEPTION 'Bad status'; END IF;
  SELECT * INTO v_run FROM "ShopRun" WHERE id = p_run FOR UPDATE;
  IF v_run.id IS NULL THEN RAISE EXCEPTION 'No such shopping list'; END IF;
  IF v_run.status = 'ordered' THEN RAISE EXCEPTION 'That shop is already done'; END IF;
  UPDATE "ShopRun" SET status = p_status, "approvedBy" = NULL, "approvedAt" = NULL, "updatedAt" = now() WHERE id = p_run RETURNING * INTO v_run;
  RETURN familychat.shop_run_json(v_run);
END $$;

-- the shop happened: record the real total (and where), tick the matching Groceries tasks
CREATE OR REPLACE FUNCTION public.fc_shop_done(p_run text, p_actual_cents int, p_store text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_run "ShopRun"; v_list text;
BEGIN
  PERFORM familychat.fc_require_active();
  IF NOT familychat.shop_can(v_me) THEN RAISE EXCEPTION 'Ask a parent'; END IF;
  IF p_actual_cents IS NULL OR p_actual_cents < 0 OR p_actual_cents > 10000000 THEN RAISE EXCEPTION 'Enter what you spent'; END IF;
  SELECT * INTO v_run FROM "ShopRun" WHERE id = p_run FOR UPDATE;
  IF v_run.id IS NULL THEN RAISE EXCEPTION 'No such shopping list'; END IF;
  IF v_run.status <> 'approved' THEN RAISE EXCEPTION 'Approve the list first'; END IF;
  UPDATE "ShopRun" SET status = 'ordered', "actualCents" = p_actual_cents, store = left(nullif(btrim(p_store), ''), 30), "updatedAt" = now() WHERE id = p_run RETURNING * INTO v_run;
  SELECT id INTO v_list FROM "TaskList" WHERE scope = 'FAMILY' AND lower(name) = 'groceries' ORDER BY "createdAt" LIMIT 1;
  IF v_list IS NOT NULL THEN
    UPDATE "Task" SET "doneAt" = now() WHERE "listId" = v_list AND "doneAt" IS NULL
      AND familychat.shop_key(split_part(title, ' — ', 1)) IN (SELECT x->>'key' FROM jsonb_array_elements(v_run.items) x WHERE coalesce((x->>'skip')::boolean, false) = false);
  END IF;
  RETURN familychat.shop_run_json(v_run);
END $$;

CREATE OR REPLACE FUNCTION public.fc_shop_config_set(p_cfg jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_stores text[];
BEGIN
  PERFORM familychat.fc_require_active();
  IF NOT familychat.shop_can(v_me) THEN RAISE EXCEPTION 'Ask a parent'; END IF;
  IF p_cfg ? 'stores' THEN
    SELECT array_agg(DISTINCT left(btrim(s), 30)) INTO v_stores FROM jsonb_array_elements_text(p_cfg->'stores') s WHERE btrim(s) <> '';
    IF v_stores IS NULL OR array_length(v_stores, 1) > 8 THEN RAISE EXCEPTION 'Pick 1 to 8 stores'; END IF;
  END IF;
  UPDATE "ShopConfig" SET
    "weeklyBudgetCents" = coalesce(CASE WHEN p_cfg ? 'budgetCents' THEN (p_cfg->>'budgetCents')::int END, "weeklyBudgetCents"),
    stores = coalesce(v_stores, stores),
    "pickupDay" = CASE WHEN p_cfg ? 'pickupDay' THEN nullif(p_cfg->>'pickupDay', '')::int ELSE "pickupDay" END,
    "autoStaples" = coalesce(CASE WHEN p_cfg ? 'autoStaples' THEN (p_cfg->>'autoStaples')::boolean END, "autoStaples")
   WHERE id = 1;
  RETURN public.fc_shop_state();
END $$;

CREATE OR REPLACE FUNCTION public.fc_shop_staple_set(p_name text, p_amount text DEFAULT NULL, p_store text DEFAULT NULL, p_remove boolean DEFAULT false) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_key text := familychat.shop_key(p_name);
BEGIN
  PERFORM familychat.fc_require_active();
  IF NOT familychat.shop_can(v_me) THEN RAISE EXCEPTION 'Ask a parent'; END IF;
  IF v_key = '' OR length(v_key) > 80 THEN RAISE EXCEPTION 'What is the staple?'; END IF;
  IF p_remove THEN DELETE FROM "ShopStaple" WHERE key = v_key;
  ELSE
    IF (SELECT count(*) FROM "ShopStaple") >= 100 AND NOT EXISTS (SELECT 1 FROM "ShopStaple" WHERE key = v_key) THEN RAISE EXCEPTION 'That is a lot of staples'; END IF;
    INSERT INTO "ShopStaple" (key, name, amount, store, "createdBy") VALUES (v_key, btrim(p_name), left(nullif(btrim(p_amount), ''), 40), left(nullif(btrim(p_store), ''), 30), v_me)
      ON CONFLICT (key) DO UPDATE SET amount = EXCLUDED.amount, store = EXCLUDED.store;
  END IF;
  RETURN public.fc_shop_state();
END $$;

CREATE OR REPLACE FUNCTION public.fc_shop_pantry_set(p_name text, p_have boolean DEFAULT true) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_key text := familychat.shop_key(p_name);
BEGIN
  PERFORM familychat.fc_require_active();
  IF NOT familychat.shop_can(v_me) THEN RAISE EXCEPTION 'Ask a parent'; END IF;
  IF v_key = '' OR length(v_key) > 80 THEN RAISE EXCEPTION 'What is it?'; END IF;
  IF p_have THEN
    IF (SELECT count(*) FROM "ShopPantry") >= 300 AND NOT EXISTS (SELECT 1 FROM "ShopPantry" WHERE key = v_key) THEN RAISE EXCEPTION 'The pantry list is full'; END IF;
    INSERT INTO "ShopPantry" (key, name, "createdBy") VALUES (v_key, btrim(p_name), v_me) ON CONFLICT DO NOTHING;
  ELSE DELETE FROM "ShopPantry" WHERE key = v_key; END IF;
  RETURN public.fc_shop_state();
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['fc_shop_state(date)', 'fc_shop_build(date,int)', 'fc_shop_item(text,text,jsonb)', 'fc_shop_approve(text,boolean)', 'fc_shop_status(text,text)',
    'fc_shop_done(text,int,text)', 'fc_shop_config_set(jsonb)', 'fc_shop_staple_set(text,text,text,boolean)', 'fc_shop_pantry_set(text,boolean)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION familychat.shop_can(text), familychat.shop_key(text), familychat.shop_aisle(text), familychat.shop_reprice(jsonb),
  familychat.shop_run_json(familychat."ShopRun") FROM PUBLIC, anon, authenticated;

-- ---------- Jarvis ----------
-- Jarvis can read, build and add to the list, and manage staples/pantry. There is deliberately NO approve tool: a person taps Approve in Cookbook > Shop.
CREATE OR REPLACE FUNCTION familychat.jarvis_shop_tool(p_tool text, p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE r jsonb; run jsonb; x jsonb; n int := 0;
BEGIN
  IF p_tool = 'shop_get' THEN
    r := public.fc_shop_state(); run := r->'run';
    RETURN jsonb_build_object('budget', round((r->'config'->>'budgetCents')::numeric / 100, 2), 'stores', r->'config'->'stores', 'staples', r->'staples', 'pantry', r->'pantry',
      'list', CASE WHEN run IS NULL THEN NULL ELSE jsonb_build_object('status', run->'status', 'estimate', round((run->>'estCents')::numeric / 100, 2), 'unpriced_items', run->'unpriced',
        'over_budget', run->'over', 'spent', round((run->>'spentCents')::numeric / 100, 2),
        'items', (SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('name', i->>'name', 'amount', i->>'amount', 'store', coalesce(i->>'store', i->>'priceStore'),
           'price', CASE WHEN i ? 'priceCents' THEN round((i->>'priceCents')::numeric / 100, 2) END, 'skipped', CASE WHEN (i->>'skip')::boolean THEN true END)))
           FROM jsonb_array_elements(run->'items') i)) END,
      'note', 'A person approves the list in the Cookbook, Shop tab. You cannot approve or order.');
  ELSIF p_tool = 'shop_build' THEN
    r := public.fc_shop_build(nullif(p_input->>'from', '')::date, coalesce((p_input->>'days')::int, 7));
    RETURN jsonb_build_object('items', r->'run'->'count', 'estimate', round((r->'run'->>'estCents')::numeric / 100, 2), 'unpriced_items', r->'run'->'unpriced',
      'budget', round((r->'run'->>'budgetCents')::numeric / 100, 2), 'over_budget', r->'run'->'over', 'left_out_in_pantry', r->'inPantry', 'meals_used', r->'meals',
      'note', 'The list is ready for a person to review and approve in the Cookbook, Shop tab.');
  ELSIF p_tool = 'shop_add' THEN
    r := public.fc_shop_state(); run := r->'run';
    IF run IS NULL THEN run := public.fc_shop_build()->'run'; END IF;
    FOR x IN SELECT * FROM jsonb_array_elements(coalesce(p_input->'items', '[]')) LOOP
      IF n >= 30 THEN EXIT; END IF;
      PERFORM public.fc_shop_item(run->>'id', '', jsonb_build_object('name', x->>'name', 'amount', x->>'amount', 'store', x->>'store')); n := n + 1;
    END LOOP;
    RETURN jsonb_build_object('added', n, 'note', 'On this week''s shopping list (not yet approved).');
  ELSIF p_tool = 'shop_staple' THEN
    PERFORM public.fc_shop_staple_set(p_input->>'name', p_input->>'amount', p_input->>'store', coalesce((p_input->>'remove')::boolean, false));
    RETURN jsonb_build_object('ok', true);
  ELSIF p_tool = 'shop_pantry' THEN
    PERFORM public.fc_shop_pantry_set(p_input->>'name', coalesce((p_input->>'have')::boolean, true));
    RETURN jsonb_build_object('ok', true);
  END IF;
  RAISE EXCEPTION 'Unknown shop tool %', p_tool;
END $$;
REVOKE ALL ON FUNCTION familychat.jarvis_shop_tool(text, jsonb) FROM PUBLIC, anon, authenticated;

INSERT INTO familychat."JarvisPermission" (tool, "minLevel", "requiresConfirm") VALUES
  ('shop_get', 'adult', false), ('shop_build', 'adult', false), ('shop_add', 'adult', false), ('shop_staple', 'adult', false), ('shop_pantry', 'adult', false)
ON CONFLICT (tool) DO UPDATE SET "minLevel" = EXCLUDED."minLevel", "requiresConfirm" = EXCLUDED."requiresConfirm";

-- route the new tools through the dispatcher (patches the live function once; harmless to re-run)
DO $$ DECLARE d text;
BEGIN
  d := pg_get_functiondef('familychat.jarvis_tool_exec(text,text,text,jsonb)'::regprocedure);
  IF position('jarvis_shop_tool' IN d) = 0 THEN
    IF position('  WHEN ''meal_plan_get'', ''meal_plan_set'', ''meal_plan_groceries'' THEN' IN d) = 0 THEN RAISE EXCEPTION 'dispatcher shape changed; patch by hand'; END IF;
    d := replace(d, '  WHEN ''meal_plan_get'', ''meal_plan_set'', ''meal_plan_groceries'' THEN',
      E'  WHEN ''shop_get'', ''shop_build'', ''shop_add'', ''shop_staple'', ''shop_pantry'' THEN\n    v_out := familychat.jarvis_shop_tool(p_tool, p_input);\n  WHEN ''meal_plan_get'', ''meal_plan_set'', ''meal_plan_groceries'' THEN');
    EXECUTE d;
  END IF;
END $$;
