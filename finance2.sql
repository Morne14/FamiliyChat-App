-- Finance part 2: recurring bills, savings goals, trends, bulk import. Same rules as finance.sql: tables closed, access only
-- through functions that check budget membership (familychat.fin_need).

CREATE TABLE IF NOT EXISTS familychat."FinRecurring" (
  id           text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "budgetId"   text NOT NULL REFERENCES familychat."FinBudget"(id) ON DELETE CASCADE,
  "categoryId" text REFERENCES familychat."FinCategory"(id) ON DELETE SET NULL,
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  kind         text NOT NULL DEFAULT 'EXPENSE' CHECK (kind IN ('EXPENSE','INCOME')),
  "amountCents" bigint NOT NULL CHECK ("amountCents" > 0 AND "amountCents" <= 100000000000),
  "dayOfMonth" integer NOT NULL CHECK ("dayOfMonth" BETWEEN 1 AND 28),
  "paidMonth"  text CHECK ("paidMonth" IS NULL OR "paidMonth" ~ '^[0-9]{4}-[0-9]{2}$'),
  active       boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS fin_rec_budget_idx ON familychat."FinRecurring" ("budgetId");

CREATE TABLE IF NOT EXISTS familychat."FinGoal" (
  id            text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "budgetId"    text NOT NULL REFERENCES familychat."FinBudget"(id) ON DELETE CASCADE,
  name          text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  emoji         text CHECK (emoji IS NULL OR length(emoji) <= 8),
  "targetCents" bigint NOT NULL CHECK ("targetCents" > 0 AND "targetCents" <= 100000000000),
  "savedCents"  bigint NOT NULL DEFAULT 0 CHECK ("savedCents" >= 0 AND "savedCents" <= 100000000000),
  "targetDate"  date
);
CREATE INDEX IF NOT EXISTS fin_goal_budget_idx ON familychat."FinGoal" ("budgetId");

ALTER TABLE familychat."FinRecurring" ENABLE ROW LEVEL SECURITY;
ALTER TABLE familychat."FinGoal" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON familychat."FinRecurring", familychat."FinGoal" FROM anon, authenticated;

-- recurring bills / income ---------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fc_fin_save_recurring(
  p_budget text, p_id text, p_name text, p_kind text, p_amount_cents bigint, p_day integer, p_category text, p_active boolean DEFAULT true)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_row "FinRecurring";
BEGIN
  PERFORM familychat.fin_need(p_budget, false);
  IF p_category IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "FinCategory" WHERE id = p_category AND "budgetId" = p_budget) THEN RAISE EXCEPTION 'Category not found'; END IF;
  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM "FinRecurring" WHERE "budgetId" = p_budget) >= 100 THEN RAISE EXCEPTION 'Too many recurring items'; END IF;
    INSERT INTO "FinRecurring" ("budgetId", "categoryId", name, kind, "amountCents", "dayOfMonth", active)
    VALUES (p_budget, p_category, btrim(p_name), coalesce(p_kind, 'EXPENSE'), p_amount_cents, p_day, coalesce(p_active, true)) RETURNING * INTO v_row;
  ELSE
    UPDATE "FinRecurring" SET "categoryId" = p_category, name = btrim(p_name), kind = coalesce(p_kind, kind), "amountCents" = p_amount_cents,
           "dayOfMonth" = p_day, active = coalesce(p_active, true)
    WHERE id = p_id AND "budgetId" = p_budget RETURNING * INTO v_row;
    IF NOT FOUND THEN RAISE EXCEPTION 'Recurring item not found'; END IF;
  END IF;
  RETURN to_jsonb(v_row);
END $function$;

CREATE OR REPLACE FUNCTION public.fc_fin_delete_recurring(p_budget text, p_id text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
BEGIN
  PERFORM familychat.fin_need(p_budget, false);
  DELETE FROM "FinRecurring" WHERE id = p_id AND "budgetId" = p_budget;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recurring item not found'; END IF;
END $function$;

-- "Mark paid": records the real transaction for this month and ticks the bill off, in one step (and can't be done twice).
CREATE OR REPLACE FUNCTION public.fc_fin_pay_recurring(p_budget text, p_id text, p_month text, p_on date DEFAULT NULL) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_me text := auth.uid()::text; r "FinRecurring"; v_txn "FinTxn";
BEGIN
  PERFORM familychat.fin_need(p_budget, false);
  IF p_month !~ '^[0-9]{4}-[0-9]{2}$' THEN RAISE EXCEPTION 'Bad month'; END IF;
  SELECT * INTO r FROM "FinRecurring" WHERE id = p_id AND "budgetId" = p_budget FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recurring item not found'; END IF;
  IF r."paidMonth" = p_month THEN RAISE EXCEPTION 'Already marked paid for this month'; END IF;
  INSERT INTO "FinTxn" ("budgetId", "categoryId", "userId", kind, "amountCents", note, "occurredOn")
  VALUES (p_budget, r."categoryId", v_me, r.kind, r."amountCents", r.name,
          coalesce(p_on, make_date(substr(p_month, 1, 4)::int, substr(p_month, 6, 2)::int, r."dayOfMonth")))
  RETURNING * INTO v_txn;
  UPDATE "FinRecurring" SET "paidMonth" = p_month WHERE id = p_id;
  RETURN to_jsonb(v_txn);
END $function$;

-- goals ----------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fc_fin_save_goal(
  p_budget text, p_id text, p_name text, p_emoji text, p_target_cents bigint, p_target_date date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_row "FinGoal";
BEGIN
  PERFORM familychat.fin_need(p_budget, false);
  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM "FinGoal" WHERE "budgetId" = p_budget) >= 30 THEN RAISE EXCEPTION 'Too many goals'; END IF;
    INSERT INTO "FinGoal" ("budgetId", name, emoji, "targetCents", "targetDate")
    VALUES (p_budget, btrim(p_name), nullif(btrim(coalesce(p_emoji, '')), ''), p_target_cents, p_target_date) RETURNING * INTO v_row;
  ELSE
    UPDATE "FinGoal" SET name = btrim(p_name), emoji = nullif(btrim(coalesce(p_emoji, '')), ''), "targetCents" = p_target_cents, "targetDate" = p_target_date
    WHERE id = p_id AND "budgetId" = p_budget RETURNING * INTO v_row;
    IF NOT FOUND THEN RAISE EXCEPTION 'Goal not found'; END IF;
  END IF;
  RETURN to_jsonb(v_row);
END $function$;

-- Add (or, with a negative amount, take out) savings; never below zero.
CREATE OR REPLACE FUNCTION public.fc_fin_goal_contribute(p_budget text, p_id text, p_delta_cents bigint) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_row "FinGoal";
BEGIN
  PERFORM familychat.fin_need(p_budget, false);
  UPDATE "FinGoal" SET "savedCents" = greatest(0, least("savedCents" + p_delta_cents, 100000000000))
  WHERE id = p_id AND "budgetId" = p_budget RETURNING * INTO v_row;
  IF NOT FOUND THEN RAISE EXCEPTION 'Goal not found'; END IF;
  RETURN to_jsonb(v_row);
END $function$;

CREATE OR REPLACE FUNCTION public.fc_fin_delete_goal(p_budget text, p_id text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
BEGIN
  PERFORM familychat.fin_need(p_budget, false);
  DELETE FROM "FinGoal" WHERE id = p_id AND "budgetId" = p_budget;
  IF NOT FOUND THEN RAISE EXCEPTION 'Goal not found'; END IF;
END $function$;

-- Everything the dashboard needs beyond the month screen, in one call: recurring items + goals.
CREATE OR REPLACE FUNCTION public.fc_fin_extras(p_budget text) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
BEGIN
  PERFORM familychat.fin_need(p_budget, false);
  RETURN jsonb_build_object(
    'recurring', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r."dayOfMonth", r.name) FROM "FinRecurring" r WHERE r."budgetId" = p_budget), '[]'::jsonb),
    'goals', coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.name) FROM "FinGoal" g WHERE g."budgetId" = p_budget), '[]'::jsonb));
END $function$;

-- Trend: totals for the p_months months ending at (p_year, p_month), oldest first, plus per-category spend for the same span.
CREATE OR REPLACE FUNCTION public.fc_fin_trend(p_budget text, p_year integer, p_month integer, p_months integer DEFAULT 6) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_end date; v_start date;
BEGIN
  PERFORM familychat.fin_need(p_budget, false);
  IF p_year NOT BETWEEN 2000 AND 2100 OR p_month NOT BETWEEN 1 AND 12 THEN RAISE EXCEPTION 'Bad month'; END IF;
  p_months := least(greatest(coalesce(p_months, 6), 1), 24);
  v_end := (make_date(p_year, p_month, 1) + interval '1 month')::date;
  v_start := (v_end - make_interval(months => p_months))::date;
  RETURN jsonb_build_object(
    'months', coalesce((SELECT jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'),
        'incomeCents', coalesce((SELECT sum("amountCents") FROM "FinTxn" t WHERE t."budgetId" = p_budget AND t.kind = 'INCOME' AND t."occurredOn" >= m AND t."occurredOn" < (m + interval '1 month')), 0),
        'expenseCents', coalesce((SELECT sum("amountCents") FROM "FinTxn" t WHERE t."budgetId" = p_budget AND t.kind = 'EXPENSE' AND t."occurredOn" >= m AND t."occurredOn" < (m + interval '1 month')), 0)
      ) ORDER BY m) FROM generate_series(v_start::timestamp, (v_end - interval '1 month')::timestamp, interval '1 month') m), '[]'::jsonb),
    'categories', coalesce((SELECT jsonb_agg(jsonb_build_object('categoryId', x."categoryId", 'spentCents', x.s) ORDER BY x.s DESC) FROM (
        SELECT "categoryId", sum("amountCents") s FROM "FinTxn" WHERE "budgetId" = p_budget AND kind = 'EXPENSE' AND "occurredOn" >= v_start AND "occurredOn" < v_end GROUP BY "categoryId") x), '[]'::jsonb));
END $function$;

-- Bulk import (bank CSV / old spreadsheet). p_rows: [{date:'YYYY-MM-DD', amountCents, kind:'EXPENSE'|'INCOME', note, category:'name'}]
-- Category is matched by name (case-insensitive); unknown names import uncategorised. Rows that already exist (same date, amount,
-- kind and note) are skipped, so importing the same file twice does nothing. Max 3000 rows per call.
CREATE OR REPLACE FUNCTION public.fc_fin_import(p_budget text, p_rows jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_me text := auth.uid()::text; v_in int := 0; v_skip int := 0; r jsonb; v_cat text; v_amt bigint; v_on date; v_kind text; v_note text; v_seen jsonb := '{}'; v_key text; v_occ int; v_have int;
BEGIN
  PERFORM familychat.fin_need(p_budget, false);
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN RAISE EXCEPTION 'Nothing to import'; END IF;
  IF jsonb_array_length(p_rows) > 3000 THEN RAISE EXCEPTION 'Too many rows at once (max 3000)'; END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    BEGIN
      v_on := (r->>'date')::date; v_amt := (r->>'amountCents')::bigint; v_kind := coalesce(nullif(r->>'kind', ''), 'EXPENSE');
      v_note := nullif(left(btrim(coalesce(r->>'note', '')), 300), '');
      IF v_amt IS NULL OR v_amt <= 0 OR v_kind NOT IN ('EXPENSE','INCOME') OR v_on IS NULL THEN v_skip := v_skip + 1; CONTINUE; END IF;
    EXCEPTION WHEN others THEN v_skip := v_skip + 1; CONTINUE; END;
    SELECT id INTO v_cat FROM "FinCategory" WHERE "budgetId" = p_budget AND lower(name) = lower(btrim(coalesce(r->>'category', ''))) AND kind = v_kind LIMIT 1;
    -- The k-th identical row in this file is skipped only if the budget already holds at least k of them: re-importing the same file
    -- adds nothing, but two genuine identical purchases on one day are both kept.
    v_key := v_on::text || '|' || v_amt::text || '|' || v_kind || '|' || coalesce(v_note, '');
    v_occ := coalesce((v_seen->>v_key)::int, 0) + 1; v_seen := jsonb_set(v_seen, ARRAY[v_key], to_jsonb(v_occ));
    SELECT count(*) INTO v_have FROM "FinTxn" WHERE "budgetId" = p_budget AND "occurredOn" = v_on AND "amountCents" = v_amt AND kind = v_kind AND note IS NOT DISTINCT FROM v_note;
    IF v_have >= v_occ THEN v_skip := v_skip + 1; CONTINUE; END IF;
    INSERT INTO "FinTxn" ("budgetId", "categoryId", "userId", kind, "amountCents", note, "occurredOn") VALUES (p_budget, v_cat, v_me, v_kind, v_amt, v_note, v_on);
    v_in := v_in + 1;
  END LOOP;
  RETURN jsonb_build_object('imported', v_in, 'skipped', v_skip);
END $function$;

REVOKE ALL ON FUNCTION
  public.fc_fin_save_recurring(text, text, text, text, bigint, integer, text, boolean), public.fc_fin_delete_recurring(text, text),
  public.fc_fin_pay_recurring(text, text, text, date), public.fc_fin_save_goal(text, text, text, text, bigint, date),
  public.fc_fin_goal_contribute(text, text, bigint), public.fc_fin_delete_goal(text, text), public.fc_fin_extras(text),
  public.fc_fin_trend(text, integer, integer, integer), public.fc_fin_import(text, jsonb)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.fc_fin_save_recurring(text, text, text, text, bigint, integer, text, boolean), public.fc_fin_delete_recurring(text, text),
  public.fc_fin_pay_recurring(text, text, text, date), public.fc_fin_save_goal(text, text, text, text, bigint, date),
  public.fc_fin_goal_contribute(text, text, bigint), public.fc_fin_delete_goal(text, text), public.fc_fin_extras(text),
  public.fc_fin_trend(text, integer, integer, integer), public.fc_fin_import(text, jsonb)
TO authenticated;
