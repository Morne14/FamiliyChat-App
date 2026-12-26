-- Family cookbook. One shared book: every active family member can read and add; only the person who added a
-- recipe or an adult can change or delete it. RPC-only (tables closed), like the rest of FamilyChat.
--
-- Recipe shape (checked by familychat.recipe_clean):
--   ingredients: [{ qty: number|null, unit: text|null, item: text, note: text|null, section: text|null }]
--   steps:       [{ text: text, timerSec: int|null, ingredientRefs: [int] }]   (refs = positions in ingredients)

-- search text: title (most weight), tags, ingredient names. Declared IMMUTABLE so it can feed a stored column.
CREATE OR REPLACE FUNCTION familychat.recipe_tsv(p_title text, p_tags text[], p_ing jsonb) RETURNS tsvector LANGUAGE sql IMMUTABLE AS $$
  SELECT setweight(to_tsvector('simple'::regconfig, coalesce(p_title, '')), 'A') ||
         setweight(to_tsvector('simple'::regconfig, coalesce(array_to_string(p_tags, ' '), '')), 'B') ||
         setweight(to_tsvector('simple'::regconfig, coalesce((SELECT string_agg(i->>'item', ' ') FROM jsonb_array_elements(coalesce(p_ing, '[]')) i), '')), 'C')
$$;

CREATE TABLE IF NOT EXISTS familychat."Recipe" (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  description text CHECK (description IS NULL OR length(description) <= 2000),
  "photoUrl" text,
  "originalPhotoUrl" text,                       -- the scanned card / book page, kept as it was
  story text CHECK (story IS NULL OR length(story) <= 4000),
  "voiceNoteUrl" text,
  "sourceUrl" text,
  "sourceKind" text NOT NULL DEFAULT 'manual' CHECK ("sourceKind" IN ('web', 'instagram', 'pinterest', 'photo', 'jarvis', 'manual')),
  servings numeric CHECK (servings IS NULL OR servings BETWEEN 0.25 AND 100),
  "prepMin" int CHECK ("prepMin" IS NULL OR "prepMin" BETWEEN 0 AND 10000),
  "cookMin" int CHECK ("cookMin" IS NULL OR "cookMin" BETWEEN 0 AND 10000),
  ingredients jsonb NOT NULL DEFAULT '[]',
  steps jsonb NOT NULL DEFAULT '[]',
  tags text[] NOT NULL DEFAULT '{}',
  "createdBy" text NOT NULL REFERENCES familychat."User"(id),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  search tsvector GENERATED ALWAYS AS (familychat.recipe_tsv(title, tags, ingredients)) STORED
);
CREATE INDEX IF NOT EXISTS recipe_search ON familychat."Recipe" USING gin (search);
CREATE INDEX IF NOT EXISTS recipe_created ON familychat."Recipe" ("createdAt" DESC);

CREATE TABLE IF NOT EXISTS familychat."RecipeFavorite" (
  "userId" text NOT NULL REFERENCES familychat."User"(id) ON DELETE CASCADE,
  "recipeId" text NOT NULL REFERENCES familychat."Recipe"(id) ON DELETE CASCADE,
  PRIMARY KEY ("userId", "recipeId")
);
-- "I made it": photo, rating, note ("less salt next time")
CREATE TABLE IF NOT EXISTS familychat."RecipeCooked" (
  id bigserial PRIMARY KEY,
  "recipeId" text NOT NULL REFERENCES familychat."Recipe"(id) ON DELETE CASCADE,
  "userId" text NOT NULL REFERENCES familychat."User"(id) ON DELETE CASCADE,
  "photoUrl" text,
  rating int CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
  note text CHECK (note IS NULL OR length(note) <= 1000),
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS recipe_cooked_recipe ON familychat."RecipeCooked" ("recipeId", id DESC);

ALTER TABLE familychat."Recipe" ENABLE ROW LEVEL SECURITY;
ALTER TABLE familychat."RecipeFavorite" ENABLE ROW LEVEL SECURITY;
ALTER TABLE familychat."RecipeCooked" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON familychat."Recipe", familychat."RecipeFavorite", familychat."RecipeCooked" FROM PUBLIC, anon, authenticated;

-- only http(s) links, or our own storage
CREATE OR REPLACE FUNCTION familychat.recipe_url(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN nullif(btrim(p), '') IS NULL THEN NULL
              WHEN btrim(p) ~* '^https?://[^[:space:]]{3,}$' AND length(btrim(p)) <= 2000 THEN btrim(p)
              ELSE NULL END
$$;

-- validate + normalise ingredients/steps coming from the app, the importer or Jarvis
CREATE OR REPLACE FUNCTION familychat.recipe_clean(p_ing jsonb, p_steps jsonb, OUT ingredients jsonb, OUT steps jsonb)
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE v_n int;
BEGIN
  IF jsonb_typeof(coalesce(p_ing, '[]')) <> 'array' OR jsonb_typeof(coalesce(p_steps, '[]')) <> 'array' THEN
    RAISE EXCEPTION 'Ingredients and steps must be lists';
  END IF;
  IF jsonb_array_length(coalesce(p_ing, '[]')) > 150 OR jsonb_array_length(coalesce(p_steps, '[]')) > 100 THEN
    RAISE EXCEPTION 'That recipe is too long (max 150 ingredients, 100 steps)';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'qty', CASE WHEN jsonb_typeof(i->'qty') = 'number' AND (i->>'qty')::numeric > 0 AND (i->>'qty')::numeric < 100000 THEN round((i->>'qty')::numeric, 4) END,
           'unit', left(nullif(btrim(i->>'unit'), ''), 30),
           'item', left(btrim(i->>'item'), 200),
           'note', left(nullif(btrim(i->>'note'), ''), 200),
           'section', left(nullif(btrim(i->>'section'), ''), 60)) ORDER BY o), '[]')
    INTO ingredients
    FROM jsonb_array_elements(coalesce(p_ing, '[]')) WITH ORDINALITY x(i, o)
   WHERE jsonb_typeof(i) = 'object' AND nullif(btrim(i->>'item'), '') IS NOT NULL;
  v_n := jsonb_array_length(ingredients);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'text', left(btrim(s->>'text'), 3000),
           'timerSec', CASE WHEN jsonb_typeof(s->'timerSec') = 'number' AND (s->>'timerSec')::numeric BETWEEN 5 AND 86400 THEN (s->>'timerSec')::numeric::int END,
           'ingredientRefs', (SELECT coalesce(jsonb_agg(DISTINCT r::int), '[]') FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(s->'ingredientRefs') = 'array' THEN s->'ingredientRefs' ELSE '[]' END) r
                              WHERE r ~ '^[0-9]+$' AND r::int < v_n)) ORDER BY o), '[]')
    INTO steps
    FROM jsonb_array_elements(coalesce(p_steps, '[]')) WITH ORDINALITY x(s, o)
   WHERE jsonb_typeof(s) = 'object' AND nullif(btrim(s->>'text'), '') IS NOT NULL;
END $$;

CREATE OR REPLACE FUNCTION familychat.recipe_can_edit(p_user text, p_recipe text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM "Recipe" WHERE id = p_recipe AND "createdBy" = p_user)
      OR coalesce(familychat.jarvis_level(p_user), 'child') IN ('adult', 'owner')
$$;

-- one recipe card (list) / full recipe (get)
CREATE OR REPLACE FUNCTION familychat.recipe_card(r familychat."Recipe", p_me text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
  SELECT jsonb_build_object('id', r.id, 'title', r.title, 'photoUrl', coalesce(r."photoUrl", r."originalPhotoUrl"), 'tags', r.tags,
    'totalMin', nullif(coalesce(r."prepMin", 0) + coalesce(r."cookMin", 0), 0), 'sourceKind', r."sourceKind",
    'by', (SELECT split_part(name, ' ', 1) FROM "User" WHERE id = r."createdBy"),
    'favorite', EXISTS (SELECT 1 FROM "RecipeFavorite" WHERE "userId" = p_me AND "recipeId" = r.id),
    'rating', (SELECT round(avg(rating), 1) FROM "RecipeCooked" WHERE "recipeId" = r.id AND rating IS NOT NULL),
    'cooked', (SELECT count(*) FROM "RecipeCooked" WHERE "recipeId" = r.id),
    'family', r.story IS NOT NULL OR r."originalPhotoUrl" IS NOT NULL)
$$;

CREATE OR REPLACE FUNCTION public.fc_recipe_list(p_search text DEFAULT NULL, p_tag text DEFAULT NULL, p_favorites boolean DEFAULT false,
  p_before timestamptz DEFAULT NULL, p_limit int DEFAULT 40)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_q tsquery; v_n int := greatest(1, least(coalesce(p_limit, 40), 100)); v_rows jsonb;
BEGIN
  PERFORM familychat.fc_require_active();
  IF nullif(btrim(p_search), '') IS NOT NULL THEN
    -- every word must match the start of a word in title / tags / ingredients ("chick" finds chicken)
    SELECT to_tsquery('simple', string_agg(quote_literal(w) || ':*', ' & ')) INTO v_q
      FROM unnest(regexp_split_to_array(lower(regexp_replace(btrim(p_search), '[^[:alnum:][:space:]]', ' ', 'g')), '\s+')) w WHERE w <> '';
  END IF;
  SELECT coalesce(jsonb_agg(familychat.recipe_card(r, v_me) || jsonb_build_object('createdAt', r."createdAt") ORDER BY r."createdAt" DESC), '[]') INTO v_rows
    FROM (SELECT * FROM "Recipe" r
          WHERE (v_q IS NULL OR r.search @@ v_q OR r.title ILIKE '%' || btrim(p_search) || '%')
            AND (nullif(p_tag, '') IS NULL OR lower(p_tag) = ANY (SELECT lower(t) FROM unnest(r.tags) t))
            AND (NOT coalesce(p_favorites, false) OR EXISTS (SELECT 1 FROM "RecipeFavorite" f WHERE f."userId" = v_me AND f."recipeId" = r.id))
            AND (p_before IS NULL OR r."createdAt" < p_before)
          ORDER BY r."createdAt" DESC LIMIT v_n) r;
  RETURN jsonb_build_object('recipes', v_rows,
    'nextBefore', CASE WHEN jsonb_array_length(v_rows) = v_n THEN v_rows->(v_n - 1)->>'createdAt' END,
    'tags', (SELECT coalesce(jsonb_agg(t ORDER BY n DESC, t), '[]') FROM (SELECT lower(t) t, count(*) n FROM "Recipe", unnest(tags) t GROUP BY 1 LIMIT 30) x),
    'total', (SELECT count(*) FROM "Recipe"));
END $$;

CREATE OR REPLACE FUNCTION public.fc_recipe_get(p_id text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; r "Recipe";
BEGIN
  PERFORM familychat.fc_require_active();
  SELECT * INTO r FROM "Recipe" WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recipe not found'; END IF;
  RETURN familychat.recipe_card(r, v_me) || jsonb_build_object(
    'description', r.description, 'originalPhotoUrl', r."originalPhotoUrl", 'story', r.story, 'voiceNoteUrl', r."voiceNoteUrl",
    'sourceUrl', r."sourceUrl", 'servings', r.servings, 'prepMin', r."prepMin", 'cookMin', r."cookMin",
    'ingredients', r.ingredients, 'steps', r.steps, 'createdBy', r."createdBy", 'createdAt', r."createdAt", 'updatedAt', r."updatedAt",
    'canEdit', familychat.recipe_can_edit(v_me, r.id),
    'log', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'by', split_part(u.name, ' ', 1), 'byId', c."userId", 'photoUrl', c."photoUrl",
              'rating', c.rating, 'note', c.note, 'at', c."createdAt") ORDER BY c.id DESC), '[]')
            FROM (SELECT * FROM "RecipeCooked" WHERE "recipeId" = r.id ORDER BY id DESC LIMIT 50) c JOIN "User" u ON u.id = c."userId"));
END $$;

-- create (p_id NULL) or update. Returns the id.
CREATE OR REPLACE FUNCTION public.fc_recipe_save(p_id text, p_recipe jsonb) RETURNS text LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_clean record; v_id text; v_tags text[]; v_kind text;
BEGIN
  PERFORM familychat.fc_require_active();
  IF nullif(btrim(p_recipe->>'title'), '') IS NULL THEN RAISE EXCEPTION 'Give the recipe a name'; END IF;
  SELECT * INTO v_clean FROM familychat.recipe_clean(p_recipe->'ingredients', p_recipe->'steps');
  IF jsonb_array_length(v_clean.ingredients) = 0 AND jsonb_array_length(v_clean.steps) = 0 THEN
    RAISE EXCEPTION 'Add at least one ingredient or step';
  END IF;
  SELECT coalesce(array_agg(DISTINCT lower(left(btrim(t), 30))) FILTER (WHERE btrim(t) <> ''), '{}') INTO v_tags
    FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_recipe->'tags') = 'array' THEN p_recipe->'tags' ELSE '[]' END) t;
  IF cardinality(v_tags) > 15 THEN v_tags := v_tags[1:15]; END IF;
  v_kind := CASE WHEN p_recipe->>'sourceKind' IN ('web', 'instagram', 'pinterest', 'photo', 'jarvis', 'manual') THEN p_recipe->>'sourceKind' ELSE 'manual' END;

  IF p_id IS NULL THEN
    INSERT INTO "Recipe" (title, description, "photoUrl", "originalPhotoUrl", story, "voiceNoteUrl", "sourceUrl", "sourceKind",
                          servings, "prepMin", "cookMin", ingredients, steps, tags, "createdBy")
    VALUES (btrim(p_recipe->>'title'), nullif(btrim(p_recipe->>'description'), ''), familychat.recipe_url(p_recipe->>'photoUrl'),
            familychat.recipe_url(p_recipe->>'originalPhotoUrl'), nullif(btrim(p_recipe->>'story'), ''), familychat.recipe_url(p_recipe->>'voiceNoteUrl'),
            familychat.recipe_url(p_recipe->>'sourceUrl'), v_kind,
            (p_recipe->>'servings')::numeric, (p_recipe->>'prepMin')::numeric::int, (p_recipe->>'cookMin')::numeric::int,
            v_clean.ingredients, v_clean.steps, v_tags, v_me)
    RETURNING id INTO v_id;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM "Recipe" WHERE id = p_id) THEN RAISE EXCEPTION 'Recipe not found'; END IF;
    IF NOT familychat.recipe_can_edit(v_me, p_id) THEN RAISE EXCEPTION 'Only the person who added this recipe, or a parent, can change it'; END IF;
    UPDATE "Recipe" SET title = btrim(p_recipe->>'title'), description = nullif(btrim(p_recipe->>'description'), ''),
      "photoUrl" = familychat.recipe_url(p_recipe->>'photoUrl'), "originalPhotoUrl" = familychat.recipe_url(p_recipe->>'originalPhotoUrl'),
      story = nullif(btrim(p_recipe->>'story'), ''), "voiceNoteUrl" = familychat.recipe_url(p_recipe->>'voiceNoteUrl'),
      "sourceUrl" = familychat.recipe_url(p_recipe->>'sourceUrl'), "sourceKind" = v_kind,
      servings = (p_recipe->>'servings')::numeric, "prepMin" = (p_recipe->>'prepMin')::numeric::int, "cookMin" = (p_recipe->>'cookMin')::numeric::int,
      ingredients = v_clean.ingredients, steps = v_clean.steps, tags = v_tags, "updatedAt" = now()
    WHERE id = p_id RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.fc_recipe_delete(p_id text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text;
BEGIN
  PERFORM familychat.fc_require_active();
  IF NOT EXISTS (SELECT 1 FROM "Recipe" WHERE id = p_id) THEN RAISE EXCEPTION 'Recipe not found'; END IF;
  IF NOT familychat.recipe_can_edit(v_me, p_id) THEN RAISE EXCEPTION 'Only the person who added this recipe, or a parent, can delete it'; END IF;
  DELETE FROM "Recipe" WHERE id = p_id;
END $$;

CREATE OR REPLACE FUNCTION public.fc_recipe_favorite(p_id text, p_on boolean) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text;
BEGIN
  PERFORM familychat.fc_require_active();
  IF NOT EXISTS (SELECT 1 FROM "Recipe" WHERE id = p_id) THEN RAISE EXCEPTION 'Recipe not found'; END IF;
  IF p_on THEN INSERT INTO "RecipeFavorite" VALUES (v_me, p_id) ON CONFLICT DO NOTHING;
  ELSE DELETE FROM "RecipeFavorite" WHERE "userId" = v_me AND "recipeId" = p_id; END IF;
  RETURN p_on;
END $$;

-- "I made it" (add) / delete my own entry
CREATE OR REPLACE FUNCTION public.fc_recipe_cooked(p_id text, p_rating int, p_note text, p_photo text) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_id bigint;
BEGIN
  PERFORM familychat.fc_require_active();
  IF NOT EXISTS (SELECT 1 FROM "Recipe" WHERE id = p_id) THEN RAISE EXCEPTION 'Recipe not found'; END IF;
  IF p_rating IS NOT NULL AND p_rating NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'Rating is 1 to 5 stars'; END IF;
  IF (SELECT count(*) FROM "RecipeCooked" WHERE "userId" = v_me AND "createdAt" > now() - interval '1 hour') >= 20 THEN RAISE EXCEPTION 'Slow down a little'; END IF;
  INSERT INTO "RecipeCooked" ("recipeId", "userId", rating, note, "photoUrl")
  VALUES (p_id, v_me, p_rating, nullif(left(btrim(p_note), 1000), ''), familychat.recipe_url(p_photo)) RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.fc_recipe_cooked_delete(p_entry bigint) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text;
BEGIN
  PERFORM familychat.fc_require_active();
  DELETE FROM "RecipeCooked" WHERE id = p_entry AND ("userId" = v_me OR coalesce(familychat.jarvis_level(v_me), 'child') IN ('adult', 'owner'));
  IF NOT FOUND THEN RAISE EXCEPTION 'Not found'; END IF;
END $$;

-- "what can we make?": rank recipes by how many of their ingredients are in the list we have
CREATE OR REPLACE FUNCTION public.fc_recipe_match(p_have text[], p_limit int DEFAULT 10) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_have text[];
BEGIN
  PERFORM familychat.fc_require_active();
  -- singular-ish words: "eggs" matches "egg", "tomatoes" → "tomato"
  SELECT array_agg(DISTINCT regexp_replace(lower(btrim(h)), '(es|s)$', '')) INTO v_have FROM unnest(coalesce(p_have, '{}')) h WHERE btrim(h) <> '';
  IF v_have IS NULL THEN RAISE EXCEPTION 'Tell me what ingredients you have'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(x ORDER BY (x->>'score')::numeric DESC, x->>'title'), '[]') FROM (
    SELECT jsonb_build_object('id', r.id, 'title', r.title, 'have', m.have, 'total', m.total,
             'missing', m.missing, 'score', round(m.have::numeric / greatest(m.total, 1), 2)) x
      FROM "Recipe" r,
      LATERAL (SELECT count(*) FILTER (WHERE ok) have, count(*) total,
                      coalesce(jsonb_agg(item) FILTER (WHERE NOT ok), '[]') missing
                 FROM (SELECT i->>'item' item,
                              EXISTS (SELECT 1 FROM unnest(v_have) h WHERE lower(i->>'item') LIKE '%' || h || '%') ok
                         FROM jsonb_array_elements(r.ingredients) i
                        -- pantry basics don't count against a recipe
                        WHERE lower(i->>'item') !~ '(^|\s)(salt|pepper|water|oil|olive oil|cooking spray)(\s|$)') z) m
     WHERE m.have > 0
     ORDER BY round(m.have::numeric / greatest(m.total, 1), 2) DESC LIMIT greatest(1, least(coalesce(p_limit, 10), 30))) y);
END $$;

-- add recipes' ingredients to the family "Groceries" task list (Planner), merged ("eggs ×5")
CREATE OR REPLACE FUNCTION public.fc_recipe_to_groceries(p_recipes jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
-- p_recipes: [{ id, servings, batch }]  (both NULL = as written; batch is for recipes with no serving size)
DECLARE v_me text := auth.uid()::text; v_list text; v_added int := 0; v_merged int := 0; g record; v_title text;
BEGIN
  PERFORM familychat.fc_require_active();
  IF jsonb_typeof(p_recipes) <> 'array' OR jsonb_array_length(p_recipes) = 0 THEN RAISE EXCEPTION 'Pick at least one recipe'; END IF;
  SELECT id INTO v_list FROM "TaskList" WHERE scope = 'FAMILY' AND lower(name) = 'groceries' ORDER BY "createdAt" LIMIT 1;
  IF v_list IS NULL THEN INSERT INTO "TaskList" ("ownerId", scope, name) VALUES (v_me, 'FAMILY', 'Groceries') RETURNING id INTO v_list; END IF;
  FOR g IN
    SELECT lower(btrim(i->>'item')) AS item_key, min(btrim(i->>'item')) AS item, lower(coalesce(i->>'unit', '')) AS unit,
           sum(CASE WHEN i ? 'qty' AND jsonb_typeof(i->'qty') = 'number'
                    THEN (i->>'qty')::numeric * coalesce((sel->>'servings')::numeric / nullif(r.servings, 0),
                                                         CASE WHEN sel->>'batch' IS NOT NULL THEN least(greatest((sel->>'batch')::numeric, 0.25), 10) END, 1) END) AS qty,
           string_agg(DISTINCT r.title, ', ') AS recipes
      FROM jsonb_array_elements(p_recipes) sel
      JOIN "Recipe" r ON r.id = sel->>'id'
      CROSS JOIN LATERAL jsonb_array_elements(r.ingredients) i
     WHERE lower(i->>'item') !~ '(^|\s)(salt|water)(\s|$)'
     GROUP BY 1, 3
  LOOP
    v_title := left(g.item || CASE WHEN g.qty IS NOT NULL THEN ' — ' || trim(trailing '.' FROM trim(trailing '0' FROM round(g.qty, 2)::text)) || CASE WHEN g.unit <> '' THEN ' ' || g.unit ELSE '' END ELSE '' END, 300);
    IF EXISTS (SELECT 1 FROM "Task" WHERE "listId" = v_list AND "doneAt" IS NULL AND lower(split_part(title, ' — ', 1)) = g.item_key) THEN
      v_merged := v_merged + 1;                       -- already on the list: leave it, note which recipe wants it
      UPDATE "Task" SET notes = left(coalesce(notes || E'\n', '') || 'Also for: ' || g.recipes, 4000)
       WHERE "listId" = v_list AND "doneAt" IS NULL AND lower(split_part(title, ' — ', 1)) = g.item_key;
    ELSE
      INSERT INTO "Task" ("listId", "createdBy", title, notes) VALUES (v_list, v_me, v_title, 'For: ' || g.recipes);
      v_added := v_added + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('listId', v_list, 'added', v_added, 'alreadyThere', v_merged);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['fc_recipe_list(text,text,boolean,timestamptz,int)', 'fc_recipe_get(text)', 'fc_recipe_save(text,jsonb)',
    'fc_recipe_delete(text)', 'fc_recipe_favorite(text,boolean)', 'fc_recipe_cooked(text,int,text,text)', 'fc_recipe_cooked_delete(bigint)',
    'fc_recipe_match(text[],int)', 'fc_recipe_to_groceries(jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION familychat.recipe_card(familychat."Recipe", text), familychat.recipe_can_edit(text, text) FROM PUBLIC, anon, authenticated;

-- Recipe pictures, card scans and voice notes live in familychat-media under recipes/<uploader id>/…
-- (the existing write rule already allows that path). Any active family member may READ them.
CREATE OR REPLACE FUNCTION familychat.fc_can_read_media(p_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = familychat, public, auth AS $$
  select familychat.fc_is_active_user() and (
    (storage.foldername(p_name))[2] = auth.uid()::text
    or (storage.foldername(p_name))[1] = 'recipes'
    or exists (select 1 from "Message" m where split_part(m."mediaUrl", '/familychat-media/', 2) = p_name and familychat.fc_is_member(m."conversationId"))
    or exists (select 1 from "Conversation" c where split_part(c.icon, '/familychat-media/', 2) = p_name and familychat.fc_is_member(c.id))
  );
$$;

-- Imports use Claude too: they count against Jarvis's monthly budget and hourly limit (logged as JarvisJob kind 'import').
ALTER TABLE familychat."JarvisJob" DROP CONSTRAINT IF EXISTS "JarvisJob_kind_check";
ALTER TABLE familychat."JarvisJob" ADD CONSTRAINT "JarvisJob_kind_check" CHECK (kind IN ('dm', 'mention', 'ask', 'import'));

-- called by the recipe-import function (service role) before using Claude. NULL = go ahead, else the reason.
CREATE OR REPLACE FUNCTION familychat.recipe_import_check(p_user text) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "User" WHERE id = p_user AND "isActive") THEN RETURN 'Your account is not active'; END IF;
  IF (SELECT count(*) FROM "JarvisJob" WHERE "userId" = p_user AND "createdAt" > now() - interval '1 hour' AND status <> 'limited')
     >= coalesce(familychat.jarvis_cfg('rate_per_hour')::int, 30) THEN RETURN 'That''s a lot of imports this hour. Try again a bit later.'; END IF;
  IF (SELECT coalesce(sum("costMicros"), 0) / 1e6 FROM "JarvisJob" WHERE "createdAt" >= date_trunc('month', now()))
     >= coalesce(familychat.jarvis_cfg('monthly_budget_usd')::numeric, 10) THEN RETURN 'This month''s AI budget is used up. You can still type recipes in.'; END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION familychat.recipe_import_log(p_user text, p_what text, p_model text, p_in int, p_out int, p_cost bigint, p_ok boolean, p_error text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
  INSERT INTO "JarvisJob" ("userId", "conversationId", kind, prompt, status, error, provider, model, "inputTokens", "outputTokens", "costMicros", "startedAt", "finishedAt")
  VALUES (p_user, 'cookbook', 'import', left(p_what, 300), CASE WHEN p_ok THEN 'done' ELSE 'failed' END, left(p_error, 500),
          CASE WHEN p_model IS NOT NULL THEN 'anthropic' END, p_model, p_in, p_out, coalesce(p_cost, 0), now(), now());
$$;
REVOKE ALL ON FUNCTION familychat.recipe_import_check(text), familychat.recipe_import_log(text, text, text, int, int, bigint, boolean, text) FROM PUBLIC, anon, authenticated;

-- the import function calls these through the API (public schema), with the service key only
CREATE OR REPLACE FUNCTION public.recipe_import_check(p_user text) RETURNS text LANGUAGE sql SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$ SELECT familychat.recipe_import_check(p_user) $$;
CREATE OR REPLACE FUNCTION public.recipe_import_log(p_user text, p_what text, p_model text, p_in int, p_out int, p_cost bigint, p_ok boolean, p_error text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
  SELECT familychat.recipe_import_log(p_user, p_what, p_model, p_in, p_out, p_cost, p_ok, p_error) $$;
REVOKE ALL ON FUNCTION public.recipe_import_check(text), public.recipe_import_log(text, text, text, int, int, bigint, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recipe_import_check(text), public.recipe_import_log(text, text, text, int, int, bigint, boolean, text) TO service_role;

-- ---------- Jarvis: cookbook tools (run as the asking person; jarvis_tool_exec has set auth.uid()) ----------
INSERT INTO familychat."JarvisPermission" (tool, "minLevel", "requiresConfirm") VALUES
  ('recipe_search', 'child', false), ('recipe_get', 'child', false), ('recipe_save', 'child', false), ('recipe_groceries', 'adult', false)
ON CONFLICT (tool) DO UPDATE SET "minLevel" = EXCLUDED."minLevel", "requiresConfirm" = EXCLUDED."requiresConfirm";

CREATE OR REPLACE FUNCTION familychat.jarvis_recipe_tool(p_tool text, p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_id text; r jsonb; v_have text[];
BEGIN
  IF p_tool = 'recipe_search' THEN
    IF jsonb_typeof(p_input->'have') = 'array' AND jsonb_array_length(p_input->'have') > 0 THEN    -- "what can we make with…"
      SELECT array_agg(x) INTO v_have FROM jsonb_array_elements_text(p_input->'have') x;
      RETURN jsonb_build_object('matches', public.fc_recipe_match(v_have, 8),
        'note', 'have = ingredients they have, missing = what they would still need (salt, pepper, oil, water not counted)');
    END IF;
    r := public.fc_recipe_list(nullif(p_input->>'search', ''), nullif(p_input->>'tag', ''), coalesce((p_input->>'favorites')::boolean, false), NULL, 12);
    RETURN jsonb_build_object('total_in_cookbook', r->'total',
      'recipes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x->'id', 'title', x->'title', 'by', x->'by', 'tags', x->'tags', 'minutes', x->'totalMin', 'rating', x->'rating')), '[]')
                  FROM jsonb_array_elements(r->'recipes') x));
  ELSIF p_tool = 'recipe_get' THEN
    r := public.fc_recipe_get(p_input->>'id');
    RETURN r - 'log' - 'canEdit' - 'createdBy' - 'photoUrl' - 'originalPhotoUrl' - 'voiceNoteUrl';
  ELSIF p_tool = 'recipe_save' THEN
    v_id := public.fc_recipe_save(NULL, p_input || jsonb_build_object('sourceKind', 'jarvis',
      'tags', coalesce(p_input->'tags', '[]') || '["jarvis"]'::jsonb));
    RETURN jsonb_build_object('saved', true, 'id', v_id, 'note', 'Saved to the family cookbook (Cookbook tab).');
  ELSIF p_tool = 'recipe_groceries' THEN
    RETURN public.fc_recipe_to_groceries(p_input->'recipes') || jsonb_build_object('note', 'Added to the family "Groceries" list in the Planner.');
  END IF;
  RAISE EXCEPTION 'Unknown cookbook tool %', p_tool;
END $$;
REVOKE ALL ON FUNCTION familychat.jarvis_recipe_tool(text, jsonb) FROM PUBLIC, anon, authenticated;
