-- Finance / budgeting. Same rules as the rest of the app: no direct table access, everything goes through fc_fin_* functions.
--
-- A BUDGET is a workspace ("Home", later "Homestead"). Only its members can see anything in it; there is no family-wide
-- visibility, a budget the caller isn't a member of behaves as if it does not exist. Money is stored as integer CENTS.
-- Roles: OWNER (manage members/categories/delete the budget) and MEMBER (add and edit transactions).

CREATE TABLE IF NOT EXISTS familychat."FinBudget" (
  id          text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  currency    text NOT NULL DEFAULT 'CAD' CHECK (currency ~ '^[A-Z]{3}$'),
  "createdBy" text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS familychat."FinMember" (
  "budgetId"  text NOT NULL REFERENCES familychat."FinBudget"(id) ON DELETE CASCADE,
  "userId"    text NOT NULL,
  role        text NOT NULL DEFAULT 'MEMBER' CHECK (role IN ('OWNER','MEMBER')),
  "addedAt"   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("budgetId", "userId")
);
CREATE INDEX IF NOT EXISTS fin_member_user_idx ON familychat."FinMember" ("userId");

CREATE TABLE IF NOT EXISTS familychat."FinCategory" (
  id                text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "budgetId"        text NOT NULL REFERENCES familychat."FinBudget"(id) ON DELETE CASCADE,
  name              text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 40),
  emoji             text CHECK (emoji IS NULL OR length(emoji) <= 8),
  kind              text NOT NULL DEFAULT 'EXPENSE' CHECK (kind IN ('EXPENSE','INCOME')),
  "limitCents"      bigint CHECK ("limitCents" IS NULL OR "limitCents" BETWEEN 0 AND 100000000000),
  "sortOrder"       integer NOT NULL DEFAULT 0,
  archived          boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS fin_cat_budget_idx ON familychat."FinCategory" ("budgetId");

CREATE TABLE IF NOT EXISTS familychat."FinTxn" (
  id            text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "budgetId"    text NOT NULL REFERENCES familychat."FinBudget"(id) ON DELETE CASCADE,
  "categoryId"  text REFERENCES familychat."FinCategory"(id) ON DELETE SET NULL,
  "userId"      text NOT NULL,
  kind          text NOT NULL DEFAULT 'EXPENSE' CHECK (kind IN ('EXPENSE','INCOME')),
  "amountCents" bigint NOT NULL CHECK ("amountCents" > 0 AND "amountCents" <= 100000000000),
  note          text CHECK (note IS NULL OR length(note) <= 300),
  "occurredOn"  date NOT NULL,
  "createdAt"   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fin_txn_budget_date_idx ON familychat."FinTxn" ("budgetId", "occurredOn" DESC);

ALTER TABLE familychat."FinBudget"   ENABLE ROW LEVEL SECURITY;
ALTER TABLE familychat."FinMember"   ENABLE ROW LEVEL SECURITY;
ALTER TABLE familychat."FinCategory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE familychat."FinTxn"      ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON familychat."FinBudget", familychat."FinMember", familychat."FinCategory", familychat."FinTxn" FROM anon, authenticated;

-- helpers (not callable from outside) ---------------------------------------------------------------------------
-- Role of p_uid in p_budget, or NULL when not a member.
CREATE OR REPLACE FUNCTION familychat.fin_role(p_budget text, p_uid text) RETURNS text
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'familychat' AS $$
  SELECT role FROM "FinMember" WHERE "budgetId" = p_budget AND "userId" = p_uid
$$;
REVOKE ALL ON FUNCTION familychat.fin_role(text, text) FROM PUBLIC, anon, authenticated;

-- Raises the same "not found" error for a missing budget and for one the caller isn't in, so ids can't be probed.
CREATE OR REPLACE FUNCTION familychat.fin_need(p_budget text, p_owner boolean DEFAULT false) RETURNS text
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_role text;
BEGIN
  PERFORM familychat.fc_require_active();
  v_role := familychat.fin_role(p_budget, auth.uid()::text);
  IF v_role IS NULL THEN RAISE EXCEPTION 'Budget not found'; END IF;
  IF p_owner AND v_role <> 'OWNER' THEN RAISE EXCEPTION 'Only the budget owner can do that'; END IF;
  RETURN v_role;
END $$;
REVOKE ALL ON FUNCTION familychat.fin_need(text, boolean) FROM PUBLIC, anon, authenticated;

-- budgets --------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fc_fin_create_budget(p_name text, p_currency text DEFAULT 'CAD')
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_me text := auth.uid()::text; v_b "FinBudget";
BEGIN
  PERFORM familychat.fc_require_active();
  IF (SELECT count(*) FROM "FinMember" WHERE "userId" = v_me AND role = 'OWNER') >= 10 THEN RAISE EXCEPTION 'Too many budgets'; END IF;
  INSERT INTO "FinBudget" (name, currency, "createdBy") VALUES (btrim(p_name), upper(coalesce(p_currency, 'CAD')), v_me) RETURNING * INTO v_b;
  INSERT INTO "FinMember" ("budgetId", "userId", role) VALUES (v_b.id, v_me, 'OWNER');
  INSERT INTO "FinCategory" ("budgetId", name, emoji, kind, "sortOrder") VALUES
    (v_b.id, 'Salary',        '💼', 'INCOME', 0),
    (v_b.id, 'Other income',  '💵', 'INCOME', 1);
  INSERT INTO "FinCategory" ("budgetId", name, emoji, kind, "sortOrder") VALUES
    (v_b.id, 'Mortgage / Rent', '🏠', 'EXPENSE', 10),
    (v_b.id, 'Groceries',       '🛒', 'EXPENSE', 11),
    (v_b.id, 'Utilities',       '💡', 'EXPENSE', 12),
    (v_b.id, 'Transport',       '🚗', 'EXPENSE', 13),
    (v_b.id, 'Eating out',      '🍽️', 'EXPENSE', 14),
    (v_b.id, 'Health',          '🩺', 'EXPENSE', 15),
    (v_b.id, 'Kids',            '🧸', 'EXPENSE', 16),
    (v_b.id, 'Fun',             '🎉', 'EXPENSE', 17),
    (v_b.id, 'Subscriptions',   '📺', 'EXPENSE', 18),
    (v_b.id, 'Savings',         '🐖', 'EXPENSE', 19),
    (v_b.id, 'Other',           '📦', 'EXPENSE', 20);
  RETURN to_jsonb(v_b);
END $function$;

CREATE OR REPLACE FUNCTION public.fc_fin_list_budgets() RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_me text := auth.uid()::text;
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', b.id, 'name', b.name, 'currency', b.currency, 'role', m.role,
      'members', (SELECT jsonb_agg(jsonb_build_object('userId', fm."userId", 'name', u.name, 'role', fm.role) ORDER BY fm."addedAt")
                  FROM "FinMember" fm JOIN "User" u ON u.id = fm."userId" WHERE fm."budgetId" = b.id)
    ) ORDER BY b."createdAt")
    FROM "FinBudget" b JOIN "FinMember" m ON m."budgetId" = b.id AND m."userId" = v_me
  ), '[]'::jsonb);
END $function$;

CREATE OR REPLACE FUNCTION public.fc_fin_rename_budget(p_budget text, p_name text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
BEGIN
  PERFORM familychat.fin_need(p_budget, true);
  UPDATE "FinBudget" SET name = btrim(p_name) WHERE id = p_budget;
END $function$;

CREATE OR REPLACE FUNCTION public.fc_fin_delete_budget(p_budget text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
BEGIN
  PERFORM familychat.fin_need(p_budget, true);
  DELETE FROM "FinBudget" WHERE id = p_budget;
END $function$;

-- members: the owner adds another ACTIVE family member (a real person, not a bot) -----------------------------------
CREATE OR REPLACE FUNCTION public.fc_fin_add_member(p_budget text, p_user_id text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
BEGIN
  PERFORM familychat.fin_need(p_budget, true);
  IF NOT EXISTS (SELECT 1 FROM "User" WHERE id = p_user_id AND "isActive" = true AND "isBot" = false) THEN
    RAISE EXCEPTION 'That person can''t be added';
  END IF;
  IF (SELECT count(*) FROM "FinMember" WHERE "budgetId" = p_budget) >= 8 THEN RAISE EXCEPTION 'A budget can have at most 8 people'; END IF;
  INSERT INTO "FinMember" ("budgetId", "userId", role) VALUES (p_budget, p_user_id, 'MEMBER') ON CONFLICT DO NOTHING;
END $function$;

-- The owner can remove anyone but themselves; anyone can leave (unless they are the last owner).
CREATE OR REPLACE FUNCTION public.fc_fin_remove_member(p_budget text, p_user_id text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_me text := auth.uid()::text; v_role text;
BEGIN
  v_role := familychat.fin_need(p_budget, false);
  IF p_user_id <> v_me AND v_role <> 'OWNER' THEN RAISE EXCEPTION 'Only the budget owner can remove people'; END IF;
  IF familychat.fin_role(p_budget, p_user_id) = 'OWNER'
     AND (SELECT count(*) FROM "FinMember" WHERE "budgetId" = p_budget AND role = 'OWNER') <= 1 THEN
    RAISE EXCEPTION 'A budget needs an owner: delete it instead';
  END IF;
  DELETE FROM "FinMember" WHERE "budgetId" = p_budget AND "userId" = p_user_id;
END $function$;

-- categories -----------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fc_fin_save_category(
  p_budget text, p_id text, p_name text, p_emoji text, p_kind text, p_limit_cents bigint DEFAULT NULL, p_archived boolean DEFAULT false)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_row "FinCategory";
BEGIN
  PERFORM familychat.fin_need(p_budget, true);
  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM "FinCategory" WHERE "budgetId" = p_budget) >= 60 THEN RAISE EXCEPTION 'Too many categories'; END IF;
    INSERT INTO "FinCategory" ("budgetId", name, emoji, kind, "limitCents", "sortOrder")
    VALUES (p_budget, btrim(p_name), nullif(btrim(coalesce(p_emoji, '')), ''), coalesce(p_kind, 'EXPENSE'), p_limit_cents,
            coalesce((SELECT max("sortOrder") + 1 FROM "FinCategory" WHERE "budgetId" = p_budget), 0))
    RETURNING * INTO v_row;
  ELSE
    UPDATE "FinCategory" SET name = btrim(p_name), emoji = nullif(btrim(coalesce(p_emoji, '')), ''), kind = coalesce(p_kind, kind),
           "limitCents" = p_limit_cents, archived = coalesce(p_archived, false)
    WHERE id = p_id AND "budgetId" = p_budget RETURNING * INTO v_row;
    IF NOT FOUND THEN RAISE EXCEPTION 'Category not found'; END IF;
  END IF;
  RETURN to_jsonb(v_row);
END $function$;

-- transactions ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fc_fin_save_txn(
  p_budget text, p_id text, p_category text, p_kind text, p_amount_cents bigint, p_note text, p_on date)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_me text := auth.uid()::text; v_row "FinTxn";
BEGIN
  PERFORM familychat.fin_need(p_budget, false);
  IF p_category IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "FinCategory" WHERE id = p_category AND "budgetId" = p_budget) THEN
    RAISE EXCEPTION 'Category not found';
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO "FinTxn" ("budgetId", "categoryId", "userId", kind, "amountCents", note, "occurredOn")
    VALUES (p_budget, p_category, v_me, coalesce(p_kind, 'EXPENSE'), p_amount_cents, nullif(btrim(coalesce(p_note, '')), ''), coalesce(p_on, current_date))
    RETURNING * INTO v_row;
  ELSE
    UPDATE "FinTxn" SET "categoryId" = p_category, kind = coalesce(p_kind, kind), "amountCents" = p_amount_cents,
           note = nullif(btrim(coalesce(p_note, '')), ''), "occurredOn" = coalesce(p_on, "occurredOn")
    WHERE id = p_id AND "budgetId" = p_budget RETURNING * INTO v_row;
    IF NOT FOUND THEN RAISE EXCEPTION 'Transaction not found'; END IF;
  END IF;
  RETURN to_jsonb(v_row);
END $function$;

CREATE OR REPLACE FUNCTION public.fc_fin_delete_txn(p_budget text, p_id text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
BEGIN
  PERFORM familychat.fin_need(p_budget, false);
  DELETE FROM "FinTxn" WHERE id = p_id AND "budgetId" = p_budget;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transaction not found'; END IF;
END $function$;

-- One call fills the month screen: categories (with spent), totals, and the month's transactions (newest first, max 500).
CREATE OR REPLACE FUNCTION public.fc_fin_month(p_budget text, p_year integer, p_month integer) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_from date; v_to date; v_cats jsonb; v_txns jsonb; v_inc bigint; v_exp bigint;
BEGIN
  PERFORM familychat.fin_need(p_budget, false);
  IF p_year NOT BETWEEN 2000 AND 2100 OR p_month NOT BETWEEN 1 AND 12 THEN RAISE EXCEPTION 'Bad month'; END IF;
  v_from := make_date(p_year, p_month, 1); v_to := (v_from + interval '1 month')::date;
  SELECT coalesce(sum("amountCents") FILTER (WHERE kind = 'INCOME'), 0), coalesce(sum("amountCents") FILTER (WHERE kind = 'EXPENSE'), 0)
    INTO v_inc, v_exp FROM "FinTxn" WHERE "budgetId" = p_budget AND "occurredOn" >= v_from AND "occurredOn" < v_to;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'emoji', c.emoji, 'kind', c.kind, 'limitCents', c."limitCents", 'archived', c.archived,
      'spentCents', coalesce((SELECT sum(t."amountCents") FROM "FinTxn" t WHERE t."categoryId" = c.id AND t."occurredOn" >= v_from AND t."occurredOn" < v_to), 0)
    ) ORDER BY c."sortOrder", c.name), '[]'::jsonb)
    INTO v_cats FROM "FinCategory" c WHERE c."budgetId" = p_budget;
  SELECT coalesce(jsonb_agg(x ORDER BY x."occurredOn" DESC, x."createdAt" DESC), '[]'::jsonb) INTO v_txns FROM (
    SELECT t.id, t."categoryId", t.kind, t."amountCents", t.note, t."occurredOn", t."createdAt", t."userId", u.name AS "userName"
    FROM "FinTxn" t JOIN "User" u ON u.id = t."userId"
    WHERE t."budgetId" = p_budget AND t."occurredOn" >= v_from AND t."occurredOn" < v_to
    ORDER BY t."occurredOn" DESC, t."createdAt" DESC LIMIT 500) x;
  RETURN jsonb_build_object('incomeCents', v_inc, 'expenseCents', v_exp, 'categories', v_cats, 'transactions', v_txns);
END $function$;

-- permissions: signed-in family members only ---------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  public.fc_fin_create_budget(text, text), public.fc_fin_list_budgets(), public.fc_fin_rename_budget(text, text),
  public.fc_fin_delete_budget(text), public.fc_fin_add_member(text, text), public.fc_fin_remove_member(text, text),
  public.fc_fin_save_category(text, text, text, text, text, bigint, boolean),
  public.fc_fin_save_txn(text, text, text, text, bigint, text, date), public.fc_fin_delete_txn(text, text),
  public.fc_fin_month(text, integer, integer)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.fc_fin_create_budget(text, text), public.fc_fin_list_budgets(), public.fc_fin_rename_budget(text, text),
  public.fc_fin_delete_budget(text), public.fc_fin_add_member(text, text), public.fc_fin_remove_member(text, text),
  public.fc_fin_save_category(text, text, text, text, text, bigint, boolean),
  public.fc_fin_save_txn(text, text, text, text, bigint, text, date), public.fc_fin_delete_txn(text, text),
  public.fc_fin_month(text, integer, integer)
TO authenticated;
