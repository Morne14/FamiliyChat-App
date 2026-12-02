-- Bot accounts (like Telegram bots): an account with a secret token that scripts/servers use to send messages
-- into chats it was added to, and to receive what people write to it. Created by a family admin.
-- Tokens are stored only as a hash. Everything goes through functions (no table access), like the rest of the app.

ALTER TABLE familychat."User" ADD COLUMN IF NOT EXISTS "isBot" boolean NOT NULL DEFAULT false;
ALTER TABLE familychat."Message" ADD COLUMN IF NOT EXISTS format text NOT NULL DEFAULT 'plain';
DO $$ BEGIN
  ALTER TABLE familychat."Message" ADD CONSTRAINT message_format_check CHECK (format IN ('plain','html'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS familychat."Bot" (
  id            text PRIMARY KEY REFERENCES familychat."User"(id) ON DELETE CASCADE,
  "ownerId"     text NOT NULL,
  username      text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9_]{3,32}$'),
  "tokenHash"   text NOT NULL,
  "tokenHint"   text,
  description   text,
  commands      jsonb NOT NULL DEFAULT '[]'::jsonb,
  "createdAt"   timestamptz NOT NULL DEFAULT now(),
  "revokedAt"   timestamptz,
  "lastUsedAt"  timestamptz
);
CREATE INDEX IF NOT EXISTS bot_owner_idx ON familychat."Bot" ("ownerId");

CREATE TABLE IF NOT EXISTS familychat."BotUpdate" (
  id               bigserial PRIMARY KEY,
  "botId"          text NOT NULL,
  "conversationId" text NOT NULL,
  "messageId"      text NOT NULL,
  "createdAt"      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bot_update_bot_idx ON familychat."BotUpdate" ("botId", id);

ALTER TABLE familychat."Bot" ENABLE ROW LEVEL SECURITY;
ALTER TABLE familychat."BotUpdate" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON familychat."Bot", familychat."BotUpdate" FROM anon, authenticated;

-- text without tags (for chat-list previews and push notifications of formatted bot messages)
CREATE OR REPLACE FUNCTION familychat.fc_strip_html(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT replace(replace(replace(replace(regexp_replace(coalesce(t, ''), '<[^>]*>', '', 'g'), '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&amp;', '&')
$$;

-- every new message from a person is queued for each bot that is in that chat
CREATE OR REPLACE FUNCTION familychat.fc_bot_enqueue_update() RETURNS trigger LANGUAGE plpgsql
  SET search_path TO 'familychat', 'public' AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM "User" WHERE id = NEW."senderId" AND "isBot") THEN RETURN NEW; END IF;
  INSERT INTO "BotUpdate" ("botId", "conversationId", "messageId")
  SELECT b.id, NEW."conversationId", NEW.id
  FROM "Bot" b
  JOIN "ConversationParticipant" cp ON cp."userId" = b.id AND cp."conversationId" = NEW."conversationId" AND cp."leftAt" IS NULL
  WHERE b."revokedAt" IS NULL AND b.id <> NEW."senderId";
  RETURN NEW;
END;
$function$;
DROP TRIGGER IF EXISTS fc_bot_enqueue_update ON familychat."Message";
CREATE TRIGGER fc_bot_enqueue_update AFTER INSERT ON familychat."Message" FOR EACH ROW EXECUTE FUNCTION familychat.fc_bot_enqueue_update();

-- token check: "<botId>:<secret>"
CREATE OR REPLACE FUNCTION familychat.fc_bot_auth(p_token text) RETURNS familychat."Bot" LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'extensions' AS $function$
DECLARE v_id text; v_secret text; v_bot "Bot";
BEGIN
  IF p_token IS NULL OR position(':' IN p_token) = 0 THEN RAISE EXCEPTION 'Invalid bot token'; END IF;
  v_id := split_part(p_token, ':', 1);
  v_secret := substr(p_token, length(v_id) + 2);
  SELECT * INTO v_bot FROM "Bot" WHERE id = v_id AND "revokedAt" IS NULL;
  IF NOT FOUND OR v_bot."tokenHash" <> encode(digest(v_secret, 'sha256'), 'hex') THEN RAISE EXCEPTION 'Invalid bot token'; END IF;
  UPDATE "Bot" SET "lastUsedAt" = now() WHERE id = v_bot.id AND ("lastUsedAt" IS NULL OR "lastUsedAt" < now() - interval '30 seconds');
  RETURN v_bot;
END;
$function$;

-- ============ owner (admin) functions: used by the app ============

CREATE OR REPLACE FUNCTION public.fc_create_bot(p_name text, p_username text, p_description text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth', 'extensions' AS $function$
DECLARE v_me text := auth.uid()::text; v_id text := gen_random_uuid()::text; v_secret text; v_user text := lower(btrim(coalesce(p_username, '')));
BEGIN
  PERFORM familychat.fc_require_active();
  IF NOT EXISTS (SELECT 1 FROM "User" WHERE id = v_me AND role = 'ADMIN') THEN RAISE EXCEPTION 'Only family admins can create bots'; END IF;
  IF btrim(coalesce(p_name, '')) = '' THEN RAISE EXCEPTION 'Give the bot a name'; END IF;
  IF v_user !~ '^[a-z0-9_]{3,32}$' THEN RAISE EXCEPTION 'Username must be 3-32 letters, numbers or underscores'; END IF;
  IF EXISTS (SELECT 1 FROM "Bot" WHERE username = v_user) THEN RAISE EXCEPTION 'That username is taken'; END IF;
  IF (SELECT count(*) FROM "Bot" WHERE "ownerId" = v_me AND "revokedAt" IS NULL) >= 20 THEN RAISE EXCEPTION 'You already have 20 bots'; END IF;
  v_secret := encode(gen_random_bytes(24), 'hex');
  INSERT INTO "User" (id, name, email, role, "isChild", "isActive", "isBot", about, "privacyLastSeen", "privacyAvatar", "privacyStatus",
                      "notifyMessages", "notifyCalls", "notifyGroups", "createdAt", "updatedAt")
  VALUES (v_id, btrim(p_name), 'bot-' || v_id || '@bots.invalid', 'MEMBER', false, true, true, p_description, 'everyone', 'everyone', 'everyone',
          false, false, false, NOW(), NOW());
  INSERT INTO "Bot" (id, "ownerId", username, "tokenHash", "tokenHint", description)
  VALUES (v_id, v_me, v_user, encode(digest(v_secret, 'sha256'), 'hex'), right(v_secret, 4), p_description);
  RETURN jsonb_build_object('id', v_id, 'username', v_user, 'name', btrim(p_name), 'token', v_id || ':' || v_secret);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_list_bots() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
BEGIN
  PERFORM familychat.fc_require_active();
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', b.id, 'name', u.name, 'username', b.username, 'description', b.description, 'tokenHint', b."tokenHint",
      'createdAt', b."createdAt", 'revokedAt', b."revokedAt", 'lastUsedAt', b."lastUsedAt",
      'chats', (SELECT count(*) FROM "ConversationParticipant" cp WHERE cp."userId" = b.id AND cp."leftAt" IS NULL)
    ) ORDER BY b."createdAt")
    FROM "Bot" b JOIN "User" u ON u.id = b.id WHERE b."ownerId" = auth.uid()::text), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_regenerate_bot_token(p_bot_id text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth', 'extensions' AS $function$
DECLARE v_secret text := encode(gen_random_bytes(24), 'hex');
BEGIN
  PERFORM familychat.fc_require_active();
  UPDATE "Bot" SET "tokenHash" = encode(digest(v_secret, 'sha256'), 'hex'), "tokenHint" = right(v_secret, 4)
  WHERE id = p_bot_id AND "ownerId" = auth.uid()::text AND "revokedAt" IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bot not found'; END IF;
  RETURN jsonb_build_object('id', p_bot_id, 'token', p_bot_id || ':' || v_secret);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_revoke_bot(p_bot_id text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
BEGIN
  PERFORM familychat.fc_require_active();
  UPDATE "Bot" SET "revokedAt" = now() WHERE id = p_bot_id AND "ownerId" = auth.uid()::text AND "revokedAt" IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bot not found'; END IF;
  UPDATE "User" SET "isActive" = false WHERE id = p_bot_id;
  UPDATE "ConversationParticipant" SET "leftAt" = NOW() WHERE "userId" = p_bot_id AND "leftAt" IS NULL;
  DELETE FROM "BotUpdate" WHERE "botId" = p_bot_id;
END;
$function$;

-- a private chat between you and your bot (reuses an existing one)
CREATE OR REPLACE FUNCTION public.fc_start_bot_chat(p_bot_id text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_me text := auth.uid()::text; v_conv text;
BEGIN
  PERFORM familychat.fc_require_active();
  IF NOT EXISTS (SELECT 1 FROM "Bot" WHERE id = p_bot_id AND "ownerId" = v_me AND "revokedAt" IS NULL) THEN RAISE EXCEPTION 'Bot not found'; END IF;
  SELECT cp1."conversationId" INTO v_conv
  FROM "ConversationParticipant" cp1
  JOIN "ConversationParticipant" cp2 ON cp2."conversationId" = cp1."conversationId" AND cp2."userId" = p_bot_id
  JOIN "Conversation" c ON c.id = cp1."conversationId"
  WHERE cp1."userId" = v_me AND c."isGroup" = false AND cp1."leftAt" IS NULL AND cp2."leftAt" IS NULL LIMIT 1;
  IF v_conv IS NULL THEN
    INSERT INTO "Conversation" (id, "isGroup", "createdAt", "updatedAt") VALUES (gen_random_uuid()::text, false, NOW(), NOW()) RETURNING id INTO v_conv;
    INSERT INTO "ConversationParticipant" (id, "conversationId", "userId", role, "joinedAt")
    VALUES (gen_random_uuid()::text, v_conv, v_me, 'MEMBER', NOW()), (gen_random_uuid()::text, v_conv, p_bot_id, 'MEMBER', NOW());
  END IF;
  RETURN jsonb_build_object('id', v_conv);
END;
$function$;

-- put your bot into a group you admin (or any chat you're in, for a 1:1)
CREATE OR REPLACE FUNCTION public.fc_add_bot_to_chat(p_bot_id text, p_conv_id text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $function$
DECLARE v_me text := auth.uid()::text; v_group boolean;
BEGIN
  PERFORM familychat.fc_require_active();
  IF NOT EXISTS (SELECT 1 FROM "Bot" WHERE id = p_bot_id AND "ownerId" = v_me AND "revokedAt" IS NULL) THEN RAISE EXCEPTION 'Bot not found'; END IF;
  SELECT "isGroup" INTO v_group FROM "Conversation" WHERE id = p_conv_id;
  IF v_group IS NULL THEN RAISE EXCEPTION 'Chat not found'; END IF;
  IF NOT v_group THEN RAISE EXCEPTION 'Bots can only be added to groups (use "Chat with bot" for a private chat)'; END IF;
  IF NOT EXISTS (SELECT 1 FROM "ConversationParticipant" cp WHERE cp."conversationId" = p_conv_id AND cp."userId" = v_me AND cp."leftAt" IS NULL AND cp.role = 'ADMIN')
  THEN RAISE EXCEPTION 'Only a group admin can add a bot'; END IF;
  INSERT INTO "ConversationParticipant" (id, "conversationId", "userId", role, "joinedAt")
  VALUES (gen_random_uuid()::text, p_conv_id, p_bot_id, 'MEMBER', NOW())
  ON CONFLICT ("conversationId", "userId") DO UPDATE SET "leftAt" = NULL;
END;
$function$;

-- ============ bot API: called by the bot's own code with its token (no login) ============

CREATE OR REPLACE FUNCTION public.fc_bot_get_me(p_token text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'extensions' AS $function$
DECLARE b "Bot";
BEGIN
  b := familychat.fc_bot_auth(p_token);
  RETURN (SELECT jsonb_build_object('id', b.id, 'username', b.username, 'name', u.name, 'is_bot', true, 'commands', b.commands) FROM "User" u WHERE u.id = b.id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_bot_send_message(p_token text, p_conv_id text, p_text text, p_format text DEFAULT 'html', p_reply_to_id text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'extensions' AS $function$
DECLARE b "Bot"; v_msg text; v_reply text; v_fmt text := CASE WHEN p_format = 'plain' THEN 'plain' ELSE 'html' END;
BEGIN
  b := familychat.fc_bot_auth(p_token);
  IF p_text IS NULL OR btrim(p_text) = '' THEN RAISE EXCEPTION 'Message text is empty'; END IF;
  IF length(p_text) > 4000 THEN RAISE EXCEPTION 'Message is too long (4000 characters max)'; END IF;
  IF NOT EXISTS (SELECT 1 FROM "ConversationParticipant" cp WHERE cp."conversationId" = p_conv_id AND cp."userId" = b.id AND cp."leftAt" IS NULL)
  THEN RAISE EXCEPTION 'This bot is not in that chat'; END IF;
  IF (SELECT count(*) FROM "Message" WHERE "senderId" = b.id AND "createdAt" > NOW() - interval '1 minute') >= 60
  THEN RAISE EXCEPTION 'Rate limit: a bot can send 60 messages per minute'; END IF;
  SELECT m.id INTO v_reply FROM "Message" m WHERE m.id = p_reply_to_id AND m."conversationId" = p_conv_id;
  INSERT INTO "Message" (id, "conversationId", "senderId", type, content, "replyToId", "isForwarded", "deletedForEveryone", "deletedFor", format, "createdAt", "updatedAt")
  VALUES (gen_random_uuid()::text, p_conv_id, b.id, 'TEXT', p_text, v_reply, false, false, '{}', v_fmt, NOW(), NOW())
  RETURNING id INTO v_msg;
  UPDATE "Conversation" SET "lastMessage" = left(CASE WHEN v_fmt = 'html' THEN familychat.fc_strip_html(p_text) ELSE p_text END, 200), "lastMessageAt" = NOW(), "updatedAt" = NOW() WHERE id = p_conv_id;
  UPDATE "ConversationParticipant" SET "archivedAt" = NULL WHERE "conversationId" = p_conv_id;
  RETURN jsonb_build_object('message_id', v_msg, 'chat', jsonb_build_object('id', p_conv_id), 'date', extract(epoch FROM now())::bigint, 'text', p_text);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_bot_get_updates(p_token text, p_offset bigint DEFAULT 0, p_limit integer DEFAULT 100)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'extensions' AS $function$
DECLARE b "Bot";
BEGIN
  b := familychat.fc_bot_auth(p_token);
  DELETE FROM "BotUpdate" WHERE "botId" = b.id AND id < p_offset;   -- everything before the offset is acknowledged
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'update_id', x.id,
      'message', jsonb_build_object(
        'message_id', m.id, 'date', extract(epoch FROM m."createdAt")::bigint, 'type', m.type, 'text', m.content,
        'reply_to_message_id', m."replyToId",
        'chat', jsonb_build_object('id', m."conversationId", 'type', CASE WHEN c."isGroup" THEN 'group' ELSE 'private' END, 'title', c.name),
        'from', jsonb_build_object('id', m."senderId", 'name', u.name, 'first_name', u.name, 'is_bot', false)
      )) ORDER BY x.id)
    FROM (SELECT * FROM "BotUpdate" WHERE "botId" = b.id AND id >= p_offset ORDER BY id LIMIT least(greatest(p_limit, 1), 200)) x
    JOIN "Message" m ON m.id = x."messageId"
    JOIN "Conversation" c ON c.id = x."conversationId"
    JOIN "User" u ON u.id = m."senderId"
    WHERE m."deletedForEveryone" = false
  ), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_bot_get_chats(p_token text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'extensions' AS $function$
DECLARE b "Bot";
BEGIN
  b := familychat.fc_bot_auth(p_token);
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'type', CASE WHEN c."isGroup" THEN 'group' ELSE 'private' END, 'title', c.name,
      'members', (SELECT jsonb_agg(u2.name ORDER BY u2.name) FROM "ConversationParticipant" cp2 JOIN "User" u2 ON u2.id = cp2."userId"
                  WHERE cp2."conversationId" = c.id AND cp2."leftAt" IS NULL AND u2.id <> b.id)))
    FROM "ConversationParticipant" cp JOIN "Conversation" c ON c.id = cp."conversationId"
    WHERE cp."userId" = b.id AND cp."leftAt" IS NULL), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_bot_set_commands(p_token text, p_commands jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public', 'extensions' AS $function$
DECLARE b "Bot";
BEGIN
  b := familychat.fc_bot_auth(p_token);
  IF jsonb_typeof(p_commands) <> 'array' OR jsonb_array_length(p_commands) > 50 THEN RAISE EXCEPTION 'Commands must be a list of up to 50'; END IF;
  UPDATE "Bot" SET commands = p_commands WHERE id = b.id;
END;
$function$;

REVOKE ALL ON FUNCTION public.fc_create_bot(text, text, text), public.fc_list_bots(), public.fc_regenerate_bot_token(text), public.fc_revoke_bot(text),
  public.fc_start_bot_chat(text), public.fc_add_bot_to_chat(text, text),
  public.fc_bot_get_me(text), public.fc_bot_send_message(text, text, text, text, text), public.fc_bot_get_updates(text, bigint, integer),
  public.fc_bot_get_chats(text), public.fc_bot_set_commands(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fc_create_bot(text, text, text), public.fc_list_bots(), public.fc_regenerate_bot_token(text), public.fc_revoke_bot(text),
  public.fc_start_bot_chat(text), public.fc_add_bot_to_chat(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fc_bot_get_me(text), public.fc_bot_send_message(text, text, text, text, text), public.fc_bot_get_updates(text, bigint, integer),
  public.fc_bot_get_chats(text), public.fc_bot_set_commands(text, jsonb) TO anon, authenticated;

-- keep the queue small: updates a bot never collected are dropped after 3 days
DO $$ BEGIN PERFORM cron.unschedule('fc-purge-bot-updates'); EXCEPTION WHEN OTHERS THEN NULL; END $$;
SELECT cron.schedule('fc-purge-bot-updates', '23 3 * * *', $$delete from familychat."BotUpdate" where "createdAt" < now() - interval '3 days'$$);
