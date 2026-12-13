-- Budget tab 2.0: category groups (Needs / Wants / Savings / Other). Run in the Supabase SQL editor or via node pg.
ALTER TABLE familychat."FinCategory" ADD COLUMN IF NOT EXISTS grp text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FinCategory_grp_check') THEN
    ALTER TABLE familychat."FinCategory" ADD CONSTRAINT "FinCategory_grp_check" CHECK (grp IS NULL OR grp IN ('NEEDS','WANTS','SAVINGS','OTHER'));
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.fc_fin_save_category(text, text, text, text, text, bigint, boolean);
CREATE OR REPLACE FUNCTION public.fc_fin_save_category(
  p_budget text, p_id text, p_name text, p_emoji text, p_kind text, p_limit_cents bigint DEFAULT NULL, p_archived boolean DEFAULT false,
  p_group text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_row "FinCategory"; v_grp text := nullif(upper(btrim(coalesce(p_group, ''))), '');
BEGIN
  PERFORM familychat.fin_need(p_budget, true);
  IF v_grp IS NOT NULL AND v_grp NOT IN ('NEEDS','WANTS','SAVINGS','OTHER') THEN RAISE EXCEPTION 'Unknown group'; END IF;
  IF coalesce(btrim(p_name), '') = '' THEN RAISE EXCEPTION 'Give the category a name'; END IF;
  IF p_limit_cents IS NOT NULL AND p_limit_cents < 0 THEN RAISE EXCEPTION 'A plan can''t be negative'; END IF;
  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM "FinCategory" WHERE "budgetId" = p_budget) >= 60 THEN RAISE EXCEPTION 'Too many categories'; END IF;
    INSERT INTO "FinCategory" ("budgetId", name, emoji, kind, "limitCents", "sortOrder", grp)
    VALUES (p_budget, btrim(p_name), nullif(btrim(coalesce(p_emoji, '')), ''), coalesce(p_kind, 'EXPENSE'), p_limit_cents,
            coalesce((SELECT max("sortOrder") + 1 FROM "FinCategory" WHERE "budgetId" = p_budget), 0), v_grp)
    RETURNING * INTO v_row;
  ELSE
    UPDATE "FinCategory" SET name = btrim(p_name), emoji = nullif(btrim(coalesce(p_emoji, '')), ''), kind = coalesce(p_kind, kind),
           "limitCents" = p_limit_cents, archived = coalesce(p_archived, false), grp = v_grp
    WHERE id = p_id AND "budgetId" = p_budget RETURNING * INTO v_row;
    IF NOT FOUND THEN RAISE EXCEPTION 'Category not found'; END IF;
  END IF;
  RETURN to_jsonb(v_row);
END $function$;

-- fc_fin_month: categories now carry their group and order
CREATE OR REPLACE FUNCTION public.fc_fin_month(p_budget text, p_year integer, p_month integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_from date; v_to date; v_cats jsonb; v_txns jsonb; v_inc bigint; v_exp bigint;
BEGIN
  PERFORM familychat.fin_need(p_budget, false);
  IF p_year NOT BETWEEN 2000 AND 2100 OR p_month NOT BETWEEN 1 AND 12 THEN RAISE EXCEPTION 'Bad month'; END IF;
  v_from := make_date(p_year, p_month, 1); v_to := (v_from + interval '1 month')::date;
  SELECT coalesce(sum("amountCents") FILTER (WHERE kind = 'INCOME'), 0), coalesce(sum("amountCents") FILTER (WHERE kind = 'EXPENSE'), 0)
    INTO v_inc, v_exp FROM "FinTxn" WHERE "budgetId" = p_budget AND "occurredOn" >= v_from AND "occurredOn" < v_to;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'emoji', c.emoji, 'kind', c.kind, 'limitCents', c."limitCents", 'archived', c.archived, 'group', c.grp,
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

REVOKE ALL ON FUNCTION public.fc_fin_save_category(text, text, text, text, text, bigint, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fc_fin_save_category(text, text, text, text, text, bigint, boolean, text) TO authenticated;
