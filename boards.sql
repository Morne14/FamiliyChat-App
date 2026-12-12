-- Boards: vision boards now, whiteboards next (same tables). RPC-only like the rest of FamilyChat, plus read-only
-- RLS so Supabase Realtime can push saved changes to everyone looking at a board.
--
-- Who can do what (familychat.board_role):
--   owner        : everything, incl. sharing and deleting the board
--   edit         : add / move / change / remove items, change the background
--   view         : look only
--   family board : every active family member is an editor (the "Family dreams" board)
-- Items are one row each (last write wins per item). Deleting an item is a soft delete so realtime can tell
-- everyone (a hard delete event can't be filtered by board).
-- Photos live in familychat-media under boards/<uploader>/…; anyone who can see an item can see its photo.

CREATE TABLE IF NOT EXISTS familychat."Board" (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "ownerId" text NOT NULL REFERENCES familychat."User"(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'vision' CHECK (kind IN ('vision', 'whiteboard')),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 80),
  template text,
  background jsonb NOT NULL DEFAULT '{"type":"color","value":"#14161c"}',
  "bgPath" text,                                   -- storage path when the background is a photo
  "familyBoard" boolean NOT NULL DEFAULT false,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS board_owner ON familychat."Board" ("ownerId");

CREATE TABLE IF NOT EXISTS familychat."BoardMember" (
  "boardId" text NOT NULL REFERENCES familychat."Board"(id) ON DELETE CASCADE,
  "userId" text NOT NULL REFERENCES familychat."User"(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'edit' CHECK (role IN ('edit', 'view')),
  "addedAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("boardId", "userId")
);
CREATE INDEX IF NOT EXISTS board_member_user ON familychat."BoardMember" ("userId");

CREATE TABLE IF NOT EXISTS familychat."BoardItem" (
  id text PRIMARY KEY CHECK (length(id) BETWEEN 8 AND 40),
  "boardId" text NOT NULL REFERENCES familychat."Board"(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('photo', 'text', 'sticker', 'goal', 'stroke', 'shape', 'arrow', 'note')),
  x real NOT NULL DEFAULT 0, y real NOT NULL DEFAULT 0, w real NOT NULL DEFAULT 200, h real NOT NULL DEFAULT 200,
  rot real NOT NULL DEFAULT 0, z int NOT NULL DEFAULT 0,
  data jsonb NOT NULL DEFAULT '{}',
  "mediaPath" text,                                -- familychat-media path of the item's photo (for read access)
  "achievedAt" timestamptz,                        -- goals
  "createdBy" text NOT NULL REFERENCES familychat."User"(id),
  "updatedBy" text NOT NULL REFERENCES familychat."User"(id),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  "deletedAt" timestamptz
);
CREATE INDEX IF NOT EXISTS board_item_board ON familychat."BoardItem" ("boardId") WHERE "deletedAt" IS NULL;
CREATE INDEX IF NOT EXISTS board_item_media ON familychat."BoardItem" ("mediaPath") WHERE "mediaPath" IS NOT NULL;
CREATE INDEX IF NOT EXISTS board_item_achieved ON familychat."BoardItem" ("achievedAt") WHERE "achievedAt" IS NOT NULL;

-- goal steps that became real tasks
ALTER TABLE familychat."Task" ADD COLUMN IF NOT EXISTS "boardItemId" text REFERENCES familychat."BoardItem"(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS task_board_item ON familychat."Task" ("boardItemId") WHERE "boardItemId" IS NOT NULL;

ALTER TABLE familychat."Board" ENABLE ROW LEVEL SECURITY;
ALTER TABLE familychat."BoardMember" ENABLE ROW LEVEL SECURITY;
ALTER TABLE familychat."BoardItem" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON familychat."Board", familychat."BoardMember", familychat."BoardItem" FROM PUBLIC, anon, authenticated;

-- ---------- access ----------
CREATE OR REPLACE FUNCTION familychat.board_role(p_user text, p_board text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
  SELECT CASE WHEN b."ownerId" = p_user THEN 'owner'
              WHEN b."familyBoard" THEN 'edit'
              ELSE (SELECT m.role FROM "BoardMember" m WHERE m."boardId" = b.id AND m."userId" = p_user) END
  FROM "Board" b JOIN "User" u ON u.id = p_user AND u."isActive" AND NOT u."isBot"
  WHERE b.id = p_board
$$;
-- for RLS (realtime): can the signed-in user see this board?
CREATE OR REPLACE FUNCTION familychat.board_can_read(p_board text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
  SELECT familychat.board_role(auth.uid()::text, p_board) IS NOT NULL
$$;
REVOKE ALL ON FUNCTION familychat.board_role(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION familychat.board_can_read(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION familychat.board_can_read(text) TO authenticated;

DROP POLICY IF EXISTS board_select ON familychat."Board";
CREATE POLICY board_select ON familychat."Board" FOR SELECT TO authenticated USING (familychat.board_can_read(id));
DROP POLICY IF EXISTS board_item_select ON familychat."BoardItem";
CREATE POLICY board_item_select ON familychat."BoardItem" FOR SELECT TO authenticated USING (familychat.board_can_read("boardId"));
GRANT SELECT ON familychat."Board", familychat."BoardItem" TO authenticated;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'familychat' AND tablename = 'BoardItem') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE familychat."BoardItem";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'familychat' AND tablename = 'Board') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE familychat."Board";
  END IF;
END $$;

-- photos: "familychat-media/boards/…" stored values → bare path inside the bucket; NULL when not a board-style media value
CREATE OR REPLACE FUNCTION familychat.board_media_path(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p IS NULL THEN NULL
              WHEN position('/familychat-media/' in p) > 0 THEN split_part(p, '/familychat-media/', 2)
              WHEN p LIKE 'familychat-media/%' THEN substr(p, length('familychat-media/') + 1)
              ELSE NULL END
$$;

-- anyone who can see a board can see its photos
CREATE OR REPLACE FUNCTION familychat.fc_can_read_media(p_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = familychat, public, auth AS $$
  select familychat.fc_is_active_user() and (
    (storage.foldername(p_name))[2] = auth.uid()::text
    or (storage.foldername(p_name))[1] = 'recipes'
    or exists (select 1 from "Message" m where split_part(m."mediaUrl", '/familychat-media/', 2) = p_name and familychat.fc_is_member(m."conversationId"))
    or exists (select 1 from "Conversation" c where split_part(c.icon, '/familychat-media/', 2) = p_name and familychat.fc_is_member(c.id))
    or exists (select 1 from "BoardItem" i where i."mediaPath" = p_name and i."deletedAt" is null and familychat.board_can_read(i."boardId"))
    or exists (select 1 from "Board" b where b."bgPath" = p_name and familychat.board_can_read(b.id))
  );
$$;

-- ---------- item shape ----------
-- goal data: { title, emoji?, color?, photo?, due? (date), note?, steps: [{id, text, done, taskId?}],
--              money?: { targetCents, savedCents } | { finGoalId, budgetId } }
-- Progress is worked out here so phone, tablet and desktop agree: steps (a step is done when ticked or when its task is done)
-- and money (saved / target). Viewers who aren't in the linked Money budget see the percentage only.
CREATE OR REPLACE FUNCTION familychat.board_goal_view(i familychat."BoardItem", p_me text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
DECLARE v_steps jsonb; v_done int := 0; v_total int := 0; v_money jsonb := i.data->'money'; g "FinGoal"; v_in boolean;
BEGIN
  SELECT coalesce(jsonb_agg(s || jsonb_build_object('done', coalesce((s->>'done')::boolean, false) OR t."doneAt" IS NOT NULL,
           'taskLinked', t.id IS NOT NULL) ORDER BY n), '[]'),
         count(*) FILTER (WHERE coalesce((s->>'done')::boolean, false) OR t."doneAt" IS NOT NULL), count(*)
    INTO v_steps, v_done, v_total
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(i.data->'steps') = 'array' THEN i.data->'steps' ELSE '[]' END) WITH ORDINALITY x(s, n)
    LEFT JOIN "Task" t ON t.id = s->>'taskId' AND t."boardItemId" = i.id;
  IF v_money ? 'finGoalId' THEN
    SELECT * INTO g FROM "FinGoal" WHERE id = v_money->>'finGoalId';
    IF FOUND THEN
      v_in := EXISTS (SELECT 1 FROM "FinMember" WHERE "budgetId" = g."budgetId" AND "userId" = p_me);
      v_money := jsonb_build_object('finGoalId', g.id, 'budgetId', g."budgetId", 'linked', true, 'canSee', v_in,
        'pct', CASE WHEN g."targetCents" > 0 THEN least(100, round(100.0 * g."savedCents" / g."targetCents")) ELSE 0 END,
        'name', g.name, 'targetDate', g."targetDate")
        || CASE WHEN v_in THEN jsonb_build_object('targetCents', g."targetCents", 'savedCents', g."savedCents") ELSE '{}' END;
    ELSE
      v_money := jsonb_build_object('linked', true, 'missing', true, 'pct', 0);
    END IF;
  ELSIF v_money ? 'targetCents' THEN
    v_money := v_money || jsonb_build_object('pct', CASE WHEN (v_money->>'targetCents')::bigint > 0
      THEN least(100, round(100.0 * coalesce((v_money->>'savedCents')::bigint, 0) / (v_money->>'targetCents')::bigint)) ELSE 0 END);
  END IF;
  RETURN i.data || jsonb_build_object('steps', v_steps, 'stepsDone', v_done, 'stepsTotal', v_total, 'money', v_money,
    'progress', CASE WHEN i."achievedAt" IS NOT NULL THEN 100
                     WHEN v_total > 0 AND v_money IS NOT NULL AND v_money ? 'pct' THEN round((100.0 * v_done / v_total + (v_money->>'pct')::numeric) / 2)
                     WHEN v_total > 0 THEN round(100.0 * v_done / v_total)
                     WHEN v_money IS NOT NULL AND v_money ? 'pct' THEN (v_money->>'pct')::numeric
                     ELSE 0 END);
END $$;

CREATE OR REPLACE FUNCTION familychat.board_item_json(i familychat."BoardItem", p_me text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
  SELECT jsonb_build_object('id', i.id, 'type', i.type, 'x', i.x, 'y', i.y, 'w', i.w, 'h', i.h, 'rot', i.rot, 'z', i.z,
    'data', CASE WHEN i.type = 'goal' THEN familychat.board_goal_view(i, p_me) ELSE i.data END,
    'achievedAt', i."achievedAt", 'updatedAt', i."updatedAt", 'updatedBy', i."updatedBy",
    'by', (SELECT split_part(name, ' ', 1) FROM "User" WHERE id = i."createdBy"))
$$;

-- keep only the fields each type uses; strings and lists are capped
CREATE OR REPLACE FUNCTION familychat.board_clean_data(p_type text, p_data jsonb, p_old jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE
  SET search_path TO 'familychat', 'public' AS $$
DECLARE d jsonb := CASE WHEN jsonb_typeof(p_data) = 'object' THEN p_data ELSE '{}' END; v_steps jsonb; v_money jsonb; v jsonb; v_max int;
BEGIN
  v_max := CASE WHEN p_type = 'stroke' THEN 60000 ELSE 20000 END;
  IF length(d::text) > v_max THEN RAISE EXCEPTION 'That item is too big'; END IF;
  IF p_type = 'goal' THEN
    -- steps keep their task link from the saved copy (the app can't invent one)
    SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'id', left(coalesce(s->>'id', md5(random()::text)), 40), 'text', left(btrim(s->>'text'), 200),
             'done', coalesce((s->>'done')::boolean, false),
             'taskId', (SELECT o->>'taskId' FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_old->'steps') = 'array' THEN p_old->'steps' ELSE '[]' END) o
                        WHERE o->>'id' = s->>'id' LIMIT 1))) ORDER BY n), '[]')
      INTO v_steps
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d->'steps') = 'array' THEN d->'steps' ELSE '[]' END) WITH ORDINALITY x(s, n)
      WHERE btrim(coalesce(s->>'text', '')) <> '' AND n <= 30;
    v := d->'money';
    IF jsonb_typeof(v) = 'object' AND v ? 'finGoalId' THEN
      v_money := jsonb_build_object('finGoalId', left(v->>'finGoalId', 40));
    ELSIF jsonb_typeof(v) = 'object' AND (v->>'targetCents') ~ '^\d{1,12}$' THEN
      v_money := jsonb_build_object('targetCents', (v->>'targetCents')::bigint,
        'savedCents', CASE WHEN (v->>'savedCents') ~ '^\d{1,12}$' THEN (v->>'savedCents')::bigint ELSE 0 END);
    END IF;
    RETURN jsonb_strip_nulls(jsonb_build_object('title', left(btrim(coalesce(d->>'title', 'My goal')), 120), 'emoji', left(d->>'emoji', 8),
      'color', left(d->>'color', 20), 'photo', left(d->>'photo', 600), 'due', CASE WHEN (d->>'due') ~ '^\d{4}-\d{2}-\d{2}$' THEN d->>'due' END,
      'note', left(d->>'note', 1000), 'steps', v_steps, 'money', v_money, 'style', left(d->>'style', 20)));
  END IF;
  RETURN d - 'steps' - 'money' - 'progress' - 'stepsDone' - 'stepsTotal';
END $$;

-- ---------- boards ----------
CREATE OR REPLACE FUNCTION familychat.board_card(b familychat."Board", p_me text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
  SELECT jsonb_build_object('id', b.id, 'kind', b.kind, 'title', b.title, 'template', b.template, 'background', b.background,
    'familyBoard', b."familyBoard", 'role', familychat.board_role(p_me, b.id), 'mine', b."ownerId" = p_me,
    'owner', (SELECT split_part(name, ' ', 1) FROM "User" WHERE id = b."ownerId"),
    'sharedWith', (SELECT count(*) FROM "BoardMember" WHERE "boardId" = b.id),
    'updatedAt', greatest(b."updatedAt", (SELECT max("updatedAt") FROM "BoardItem" WHERE "boardId" = b.id)),
    'photos', (SELECT coalesce(jsonb_agg(p), '[]') FROM (SELECT coalesce(i.data->>'url', i.data->>'photo') p FROM "BoardItem" i
                WHERE i."boardId" = b.id AND i."deletedAt" IS NULL AND coalesce(i.data->>'url', i.data->>'photo') IS NOT NULL
                ORDER BY i.z DESC LIMIT 4) x),
    'goals', (SELECT count(*) FROM "BoardItem" WHERE "boardId" = b.id AND type = 'goal' AND "deletedAt" IS NULL),
    'achieved', (SELECT count(*) FROM "BoardItem" WHERE "boardId" = b.id AND type = 'goal' AND "deletedAt" IS NULL AND "achievedAt" IS NOT NULL),
    'items', (SELECT count(*) FROM "BoardItem" WHERE "boardId" = b.id AND "deletedAt" IS NULL))
$$;

CREATE OR REPLACE FUNCTION public.fc_boards(p_kind text DEFAULT 'vision') RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text;
BEGIN
  PERFORM familychat.fc_require_active();
  -- the shared "Family dreams" board: made the first time a parent opens Boards; every active member can add to it
  IF coalesce(p_kind, 'vision') = 'vision' AND NOT EXISTS (SELECT 1 FROM "Board" WHERE "familyBoard")
     AND coalesce(familychat.jarvis_level(v_me), 'child') IN ('adult', 'owner') THEN
    INSERT INTO "Board" ("ownerId", kind, title, template, background, "familyBoard")
    VALUES (v_me, 'vision', 'Family dreams', 'family', '{"type":"gradient","value":["#2a1f3d","#14161c"]}', true);
  END IF;
  RETURN jsonb_build_object('boards', (SELECT coalesce(jsonb_agg(c ORDER BY (c->>'familyBoard')::boolean DESC, c->>'updatedAt' DESC), '[]')
      FROM (SELECT familychat.board_card(b, v_me) c FROM "Board" b
            WHERE b.kind = coalesce(p_kind, 'vision') AND familychat.board_role(v_me, b.id) IS NOT NULL) x),
    'achieved', (SELECT count(*) FROM "BoardItem" i WHERE i.type = 'goal' AND i."achievedAt" IS NOT NULL AND i."deletedAt" IS NULL
                   AND familychat.board_role(v_me, i."boardId") IS NOT NULL));
END $$;

CREATE OR REPLACE FUNCTION public.fc_board_get(p_id text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; b "Board";
BEGIN
  PERFORM familychat.fc_require_active();
  SELECT * INTO b FROM "Board" WHERE id = p_id;
  IF NOT FOUND OR familychat.board_role(v_me, p_id) IS NULL THEN RAISE EXCEPTION 'Board not found'; END IF;
  RETURN familychat.board_card(b, v_me) || jsonb_build_object(
    'items', (SELECT coalesce(jsonb_agg(familychat.board_item_json(i, v_me) ORDER BY i.z, i."createdAt"), '[]')
              FROM "BoardItem" i WHERE i."boardId" = p_id AND i."deletedAt" IS NULL),
    'members', (SELECT coalesce(jsonb_agg(jsonb_build_object('userId', u.id, 'name', u.name, 'avatar', u.avatar, 'role', m.role) ORDER BY u.name), '[]')
                FROM "BoardMember" m JOIN "User" u ON u.id = m."userId" WHERE m."boardId" = p_id),
    'ownerId', b."ownerId");
END $$;

-- create (p_id NULL: { kind, title, template, background, familyBoard, items: [...] }) or rename / restyle
CREATE OR REPLACE FUNCTION public.fc_board_save(p_id text, p_board jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_id text; v_role text; v_bg jsonb; v_bgpath text;
BEGIN
  PERFORM familychat.fc_require_active();
  IF jsonb_typeof(p_board) <> 'object' THEN RAISE EXCEPTION 'Bad board'; END IF;
  IF p_board ? 'background' THEN
    v_bg := CASE WHEN jsonb_typeof(p_board->'background') = 'object' AND length((p_board->'background')::text) < 2000 THEN p_board->'background' END;
    v_bgpath := familychat.board_media_path(v_bg->>'url');
    IF v_bgpath IS NOT NULL AND NOT familychat.fc_can_read_media(v_bgpath) THEN RAISE EXCEPTION 'That picture can''t be used'; END IF;
  END IF;
  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM "Board" WHERE "ownerId" = v_me) >= 100 THEN RAISE EXCEPTION 'You have 100 boards already'; END IF;
    INSERT INTO "Board" ("ownerId", kind, title, template, background, "bgPath", "familyBoard")
    VALUES (v_me, CASE WHEN p_board->>'kind' = 'whiteboard' THEN 'whiteboard' ELSE 'vision' END,
            left(coalesce(nullif(btrim(p_board->>'title'), ''), 'My board'), 80), left(p_board->>'template', 30),
            coalesce(v_bg, '{"type":"color","value":"#14161c"}'), v_bgpath, false)
    RETURNING id INTO v_id;
    IF jsonb_typeof(p_board->'items') = 'array' THEN PERFORM public.fc_board_put(v_id, p_board->'items'); END IF;
  ELSE
    v_role := familychat.board_role(v_me, p_id);
    IF v_role IS NULL THEN RAISE EXCEPTION 'Board not found'; END IF;
    IF v_role NOT IN ('owner', 'edit') THEN RAISE EXCEPTION 'You can only look at this board'; END IF;
    -- (familyBoard can't be changed from the app)
    UPDATE "Board" SET title = CASE WHEN p_board ? 'title' THEN left(coalesce(nullif(btrim(p_board->>'title'), ''), title), 80) ELSE title END,
      background = CASE WHEN p_board ? 'background' THEN coalesce(v_bg, background) ELSE background END,
      "bgPath" = CASE WHEN p_board ? 'background' AND v_bg IS NOT NULL THEN v_bgpath ELSE "bgPath" END,
      "updatedAt" = now()
    WHERE id = p_id RETURNING id INTO v_id;
  END IF;
  RETURN public.fc_board_get(v_id);
END $$;

CREATE OR REPLACE FUNCTION public.fc_board_delete(p_id text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
BEGIN
  PERFORM familychat.fc_require_active();
  IF familychat.board_role(auth.uid()::text, p_id) IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'Only the board''s owner can delete it'; END IF;
  IF (SELECT "familyBoard" FROM "Board" WHERE id = p_id) THEN RAISE EXCEPTION 'The Family dreams board can''t be deleted'; END IF;
  DELETE FROM "Board" WHERE id = p_id;     -- items go with it; their tasks stay (link cleared)
END $$;

-- add or change items. Each: { id, type, x, y, w, h, rot, z, data, achieved? }. Returns the saved items.
CREATE OR REPLACE FUNCTION public.fc_board_put(p_board text, p_items jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_role text := familychat.board_role(v_me, p_board); it jsonb; v_old "BoardItem";
        v_type text; v_data jsonb; v_path text; v_ids text[] := '{}'; v_num numeric;
BEGIN
  PERFORM familychat.fc_require_active();
  IF v_role IS NULL THEN RAISE EXCEPTION 'Board not found'; END IF;
  IF v_role NOT IN ('owner', 'edit') THEN RAISE EXCEPTION 'You can only look at this board'; END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) > 200 THEN RAISE EXCEPTION 'Bad items'; END IF;
  FOR it IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF coalesce(it->>'id', '') !~ '^[A-Za-z0-9_-]{8,40}$' THEN RAISE EXCEPTION 'Bad item id'; END IF;
    SELECT * INTO v_old FROM "BoardItem" WHERE id = it->>'id' FOR UPDATE;
    IF FOUND AND v_old."boardId" <> p_board THEN RAISE EXCEPTION 'Bad item id'; END IF;
    v_type := coalesce(it->>'type', v_old.type);
    IF v_type NOT IN ('photo', 'text', 'sticker', 'goal', 'stroke', 'shape', 'arrow', 'note') THEN RAISE EXCEPTION 'Bad item type'; END IF;
    IF v_old.id IS NOT NULL AND v_type <> v_old.type THEN RAISE EXCEPTION 'An item can''t change type'; END IF;
    v_data := CASE WHEN it ? 'data' THEN familychat.board_clean_data(v_type, it->'data', v_old.data) ELSE v_old.data END;
    v_path := familychat.board_media_path(coalesce(v_data->>'url', v_data->>'photo'));
    IF v_path IS NOT NULL AND v_path IS DISTINCT FROM v_old."mediaPath" AND NOT familychat.fc_can_read_media(v_path) THEN
      RAISE EXCEPTION 'That picture can''t be used';
    END IF;
    IF v_old.id IS NULL AND (SELECT count(*) FROM "BoardItem" WHERE "boardId" = p_board AND "deletedAt" IS NULL) >= 1500 THEN
      RAISE EXCEPTION 'This board is full (1,500 things)';
    END IF;
    INSERT INTO "BoardItem" (id, "boardId", type, x, y, w, h, rot, z, data, "mediaPath", "achievedAt", "createdBy", "updatedBy")
    VALUES (it->>'id', p_board, v_type,
      greatest(-20000, least(20000, coalesce((it->>'x')::real, 0))), greatest(-20000, least(20000, coalesce((it->>'y')::real, 0))),
      greatest(4, least(20000, coalesce((it->>'w')::real, 200))), greatest(4, least(20000, coalesce((it->>'h')::real, 200))),
      coalesce((it->>'rot')::real, 0)::numeric % 360, greatest(-100000, least(100000, coalesce((it->>'z')::int, 0))),
      coalesce(v_data, '{}'), v_path, CASE WHEN v_type = 'goal' AND (it->>'achieved')::boolean THEN now() END, v_me, v_me)
    ON CONFLICT (id) DO UPDATE SET
      x = CASE WHEN it ? 'x' THEN EXCLUDED.x ELSE "BoardItem".x END, y = CASE WHEN it ? 'y' THEN EXCLUDED.y ELSE "BoardItem".y END,
      w = CASE WHEN it ? 'w' THEN EXCLUDED.w ELSE "BoardItem".w END, h = CASE WHEN it ? 'h' THEN EXCLUDED.h ELSE "BoardItem".h END,
      rot = CASE WHEN it ? 'rot' THEN EXCLUDED.rot ELSE "BoardItem".rot END, z = CASE WHEN it ? 'z' THEN EXCLUDED.z ELSE "BoardItem".z END,
      data = EXCLUDED.data, "mediaPath" = EXCLUDED."mediaPath",
      "achievedAt" = CASE WHEN NOT (it ? 'achieved') OR "BoardItem".type <> 'goal' THEN "BoardItem"."achievedAt"
                          WHEN (it->>'achieved')::boolean THEN coalesce("BoardItem"."achievedAt", now()) END,
      "updatedBy" = v_me, "updatedAt" = now(), "deletedAt" = NULL;
    v_ids := v_ids || (it->>'id');
  END LOOP;
  RETURN (SELECT coalesce(jsonb_agg(familychat.board_item_json(i, v_me)), '[]') FROM "BoardItem" i WHERE i.id = ANY (v_ids));
END $$;

CREATE OR REPLACE FUNCTION public.fc_board_remove(p_board text, p_ids text[]) RETURNS int LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_n int;
BEGIN
  PERFORM familychat.fc_require_active();
  IF familychat.board_role(v_me, p_board) NOT IN ('owner', 'edit') OR familychat.board_role(v_me, p_board) IS NULL THEN
    RAISE EXCEPTION 'You can''t change this board';
  END IF;
  UPDATE "BoardItem" SET "deletedAt" = now(), "updatedBy" = v_me, "updatedAt" = now()
   WHERE "boardId" = p_board AND id = ANY (p_ids) AND "deletedAt" IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  -- removed things are kept 7 days (undo / other phones catching up), then cleared
  DELETE FROM "BoardItem" WHERE "boardId" = p_board AND "deletedAt" < now() - interval '7 days';
  RETURN v_n;
END $$;

-- undo a remove
CREATE OR REPLACE FUNCTION public.fc_board_restore(p_board text, p_ids text[]) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text;
BEGIN
  PERFORM familychat.fc_require_active();
  IF coalesce(familychat.board_role(v_me, p_board), 'view') NOT IN ('owner', 'edit') THEN RAISE EXCEPTION 'You can''t change this board'; END IF;
  UPDATE "BoardItem" SET "deletedAt" = NULL, "updatedBy" = v_me, "updatedAt" = now() WHERE "boardId" = p_board AND id = ANY (p_ids);
  RETURN (SELECT coalesce(jsonb_agg(familychat.board_item_json(i, v_me)), '[]') FROM "BoardItem" i WHERE i."boardId" = p_board AND i.id = ANY (p_ids));
END $$;

-- share with a family member (p_role 'edit' | 'view'), or stop sharing (NULL). Owner only.
CREATE OR REPLACE FUNCTION public.fc_board_share(p_board text, p_user text, p_role text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text;
BEGIN
  PERFORM familychat.fc_require_active();
  IF familychat.board_role(v_me, p_board) IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'Only the board''s owner can share it'; END IF;
  IF p_user = v_me THEN RAISE EXCEPTION 'That''s you'; END IF;
  IF p_role IS NULL THEN
    DELETE FROM "BoardMember" WHERE "boardId" = p_board AND "userId" = p_user;
  ELSE
    IF p_role NOT IN ('edit', 'view') THEN RAISE EXCEPTION 'Bad role'; END IF;
    IF NOT EXISTS (SELECT 1 FROM "User" WHERE id = p_user AND "isActive" AND NOT "isBot") THEN RAISE EXCEPTION 'That person can''t be added'; END IF;
    INSERT INTO "BoardMember" ("boardId", "userId", role) VALUES (p_board, p_user, p_role)
    ON CONFLICT ("boardId", "userId") DO UPDATE SET role = EXCLUDED.role;
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('userId', u.id, 'name', u.name, 'avatar', u.avatar, 'role', m.role) ORDER BY u.name), '[]')
          FROM "BoardMember" m JOIN "User" u ON u.id = m."userId" WHERE m."boardId" = p_board);
END $$;

CREATE OR REPLACE FUNCTION public.fc_board_leave(p_board text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
BEGIN
  PERFORM familychat.fc_require_active();
  DELETE FROM "BoardMember" WHERE "boardId" = p_board AND "userId" = auth.uid()::text;
END $$;

-- ---------- goals ----------
CREATE OR REPLACE FUNCTION familychat.board_goal_need(p_me text, p_item text) RETURNS familychat."BoardItem" LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
DECLARE i "BoardItem";
BEGIN
  SELECT * INTO i FROM "BoardItem" WHERE id = p_item AND type = 'goal' AND "deletedAt" IS NULL FOR UPDATE;
  IF NOT FOUND OR familychat.board_role(p_me, i."boardId") IS NULL THEN RAISE EXCEPTION 'Goal not found'; END IF;
  IF familychat.board_role(p_me, i."boardId") NOT IN ('owner', 'edit') THEN RAISE EXCEPTION 'You can only look at this board'; END IF;
  RETURN i;
END $$;

-- turn the goal's open steps into tasks on my list (p_steps: step ids, NULL = all open steps without a task)
CREATE OR REPLACE FUNCTION public.fc_board_goal_tasks(p_item text, p_steps text[] DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; i "BoardItem"; s jsonb; v_steps jsonb := '[]'; v_task jsonb; v_n int := 0;
BEGIN
  PERFORM familychat.fc_require_active();
  i := familychat.board_goal_need(v_me, p_item);
  FOR s IN SELECT * FROM jsonb_array_elements(coalesce(i.data->'steps', '[]')) LOOP
    IF s->>'taskId' IS NULL AND NOT coalesce((s->>'done')::boolean, false) AND (p_steps IS NULL OR s->>'id' = ANY (p_steps)) THEN
      v_task := public.fc_task_upsert(NULL, jsonb_build_object('title', s->>'text',
        'notes', '🎯 Goal: ' || coalesce(i.data->>'title', '') || ' (vision board)',
        'dueAt', CASE WHEN i.data->>'due' IS NOT NULL THEN ((i.data->>'due')::date + time '09:00') AT TIME ZONE familychat.task_tz(v_me) END,
        'allDay', true));
      UPDATE "Task" SET "boardItemId" = i.id WHERE id = v_task->>'id';
      s := s || jsonb_build_object('taskId', v_task->>'id');
      v_n := v_n + 1;
    END IF;
    v_steps := v_steps || jsonb_build_array(s);
  END LOOP;
  UPDATE "BoardItem" SET data = data || jsonb_build_object('steps', v_steps), "updatedBy" = v_me, "updatedAt" = now() WHERE id = i.id RETURNING * INTO i;
  RETURN jsonb_build_object('created', v_n, 'item', familychat.board_item_json(i, v_me));
END $$;

-- tick a step (also ticks its task when I can see that task)
CREATE OR REPLACE FUNCTION public.fc_board_goal_step(p_item text, p_step text, p_done boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; i "BoardItem"; v_task text;
BEGIN
  PERFORM familychat.fc_require_active();
  i := familychat.board_goal_need(v_me, p_item);
  SELECT s->>'taskId' INTO v_task FROM jsonb_array_elements(coalesce(i.data->'steps', '[]')) s WHERE s->>'id' = p_step;
  IF NOT FOUND THEN RAISE EXCEPTION 'Step not found'; END IF;
  UPDATE "BoardItem" SET data = jsonb_set(data, '{steps}', (SELECT jsonb_agg(CASE WHEN s->>'id' = p_step THEN s || jsonb_build_object('done', p_done) ELSE s END ORDER BY n)
      FROM jsonb_array_elements(data->'steps') WITH ORDINALITY x(s, n))), "updatedBy" = v_me, "updatedAt" = now()
  WHERE id = i.id RETURNING * INTO i;
  IF v_task IS NOT NULL AND EXISTS (SELECT 1 FROM "Task" t JOIN "TaskList" l ON l.id = t."listId" WHERE t.id = v_task AND (l.scope = 'FAMILY' OR l."ownerId" = v_me))
     AND ((SELECT "doneAt" FROM "Task" WHERE id = v_task) IS NOT NULL) IS DISTINCT FROM p_done THEN
    PERFORM public.fc_task_set_done(v_task, p_done);
  ELSIF v_task IS NOT NULL AND NOT p_done THEN
    NULL;  -- a task I can't see stays as it is
  END IF;
  RETURN familychat.board_item_json(i, v_me);
END $$;

-- money: add to (or take from) what's saved. Linked Money goals go through the Money tab's own rules.
CREATE OR REPLACE FUNCTION public.fc_board_goal_money(p_item text, p_delta_cents bigint) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; i "BoardItem"; g "FinGoal";
BEGIN
  PERFORM familychat.fc_require_active();
  i := familychat.board_goal_need(v_me, p_item);
  IF abs(p_delta_cents) > 100000000000 THEN RAISE EXCEPTION 'That amount is too big'; END IF;
  IF i.data->'money' ? 'finGoalId' THEN
    SELECT * INTO g FROM "FinGoal" WHERE id = i.data->'money'->>'finGoalId';
    IF NOT FOUND THEN RAISE EXCEPTION 'The Money goal was deleted'; END IF;
    PERFORM public.fc_fin_goal_contribute(g."budgetId", g.id, p_delta_cents);
    UPDATE "BoardItem" SET "updatedBy" = v_me, "updatedAt" = now() WHERE id = i.id RETURNING * INTO i;
  ELSIF i.data->'money' ? 'targetCents' THEN
    UPDATE "BoardItem" SET data = jsonb_set(data, '{money,savedCents}',
        to_jsonb(greatest(0, least(coalesce((data->'money'->>'savedCents')::bigint, 0) + p_delta_cents, 100000000000)))),
      "updatedBy" = v_me, "updatedAt" = now()
    WHERE id = i.id RETURNING * INTO i;
  ELSE
    RAISE EXCEPTION 'This goal has no money target';
  END IF;
  RETURN familychat.board_item_json(i, v_me);
END $$;

-- Money goals I can link to (from budgets I'm in)
CREATE OR REPLACE FUNCTION public.fc_board_money_goals() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'budgetId', g."budgetId", 'budget', b.name, 'name', g.name, 'emoji', g.emoji,
            'targetCents', g."targetCents", 'savedCents', g."savedCents", 'targetDate', g."targetDate") ORDER BY b.name, g.name), '[]')
          FROM "FinGoal" g JOIN "FinBudget" b ON b.id = g."budgetId"
          JOIN "FinMember" m ON m."budgetId" = g."budgetId" AND m."userId" = auth.uid()::text);
END $$;

-- the Achieved wall: every achieved goal on boards I can see, newest first
CREATE OR REPLACE FUNCTION public.fc_board_achieved() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text;
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN (SELECT coalesce(jsonb_agg(familychat.board_item_json(i, v_me) || jsonb_build_object('boardId', b.id, 'board', b.title)
            ORDER BY i."achievedAt" DESC), '[]')
          FROM "BoardItem" i JOIN "Board" b ON b.id = i."boardId"
          WHERE i.type = 'goal' AND i."achievedAt" IS NOT NULL AND i."deletedAt" IS NULL AND familychat.board_role(v_me, b.id) IS NOT NULL);
END $$;

-- family members I can share with
CREATE OR REPLACE FUNCTION public.fc_board_people() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('userId', id, 'name', name, 'avatar', avatar) ORDER BY name), '[]')
          FROM "User" WHERE "isActive" AND NOT "isBot" AND id <> auth.uid()::text);
END $$;

-- ---------- grants ----------
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['fc_boards(text)', 'fc_board_get(text)', 'fc_board_save(text,jsonb)', 'fc_board_delete(text)',
    'fc_board_put(text,jsonb)', 'fc_board_remove(text,text[])', 'fc_board_restore(text,text[])', 'fc_board_share(text,text,text)',
    'fc_board_leave(text)', 'fc_board_goal_tasks(text,text[])', 'fc_board_goal_step(text,text,boolean)', 'fc_board_goal_money(text,bigint)',
    'fc_board_money_goals()', 'fc_board_achieved()', 'fc_board_people()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION familychat.board_goal_view(familychat."BoardItem", text), familychat.board_item_json(familychat."BoardItem", text),
  familychat.board_clean_data(text, jsonb, jsonb), familychat.board_card(familychat."Board", text), familychat.board_goal_need(text, text),
  familychat.board_media_path(text) FROM PUBLIC, anon, authenticated;

-- ---------- board-photos function (service role): who may search for pictures ----------
-- NULL = go ahead, else the reason. Searching is for parents (it's Jarvis's "find me a picture").
CREATE OR REPLACE FUNCTION public.board_photo_check(p_user text, p_search boolean) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path TO 'familychat', 'public' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "User" WHERE id = p_user AND "isActive" AND NOT "isBot") THEN RETURN 'Your account is not active'; END IF;
  IF p_search AND coalesce(familychat.jarvis_level(p_user), 'child') = 'child' THEN RETURN 'Picture search is for parents. You can still add your own photos or a link.'; END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.board_photo_check(text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.board_photo_check(text, boolean) TO service_role;
