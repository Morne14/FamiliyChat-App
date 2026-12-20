-- Jarvis follow-through:
--  1. Chase drafts: when someone hasn't replied, Jarvis drafts the nudge email and waits for Approve (instead of only asking).
--  2. Reply options: a drafted email can carry 2-3 alternative wordings; the Approve card shows them as one-tap chips.
--  3. Recap -> tasks: when an approved recap email is sent, the actions that are the person's own become tasks.
-- Nothing is sent or created without the person's own Approve.

-- ---------- 3. recap actions that belong to this person ----------
CREATE OR REPLACE FUNCTION familychat.recap_mine(p_user text, p_recap jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'familychat', 'public' AS $$
DECLARE v_name text; v_first text; x jsonb; o text; out jsonb := '[]';
BEGIN
  SELECT lower(btrim(name)) INTO v_name FROM "User" WHERE id = p_user;
  v_first := split_part(coalesce(v_name, ''), ' ', 1);
  IF jsonb_typeof(p_recap->'actions') <> 'array' THEN RETURN out; END IF;
  FOR x IN SELECT * FROM jsonb_array_elements(p_recap->'actions') LOOP
    IF btrim(coalesce(x->>'text', '')) = '' THEN CONTINUE; END IF;
    o := lower(btrim(coalesce(x->>'owner', '')));
    IF o IN ('', 'unassigned', 'me', 'you', 'myself', 'i') OR o = v_name OR (v_first <> '' AND o ~ ('(^|[^a-z])' || regexp_replace(v_first, '[^a-z0-9]', '', 'g') || '([^a-z]|$)')) THEN
      out := out || jsonb_build_array(x);
    END IF;
  END LOOP;
  RETURN out;
END $$;

-- called by the google function right after the recap email was sent
CREATE OR REPLACE FUNCTION public.google_recap_tasks(p_user text, p_action text) RETURNS int LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE a "JarvisAction"; v_mine jsonb; x jsonb; n int := 0; v_title text; v_lines text := ''; v_in jsonb;
BEGIN
  SELECT * INTO a FROM "JarvisAction" WHERE id = p_action AND "userId" = p_user AND tool = 'gmail_send';
  IF NOT FOUND OR NOT (a.input ? 'recap') OR coalesce((a.input->>'makeTasks')::boolean, true) = false THEN RETURN 0; END IF;
  IF familychat.jarvis_level(p_user) = 'child' THEN RETURN 0; END IF;
  IF EXISTS (SELECT 1 FROM "JarvisAlertLog" WHERE "userId" = p_user AND key = 'recaptasks:' || p_action) THEN RETURN 0; END IF;
  INSERT INTO "JarvisAlertLog" ("userId", key, kind, sent) VALUES (p_user, 'recaptasks:' || p_action, 'mail', true);
  v_mine := familychat.recap_mine(p_user, a.input->'recap');
  v_title := left(coalesce(nullif(a.input->'recap'->>'title', ''), 'meeting'), 80);
  PERFORM set_config('request.jwt.claim.sub', p_user, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  FOR x IN SELECT * FROM jsonb_array_elements(v_mine) LOOP
    EXIT WHEN n >= 15;
    v_in := jsonb_build_object('title', left(btrim(x->>'text'), 200), 'notes', 'From the meeting: ' || v_title, 'assignee', 'me');
    IF coalesce(x->>'due', '') ~ '^\d{4}-\d{2}-\d{2}$' THEN v_in := v_in || jsonb_build_object('due_at', x->>'due'); END IF;
    BEGIN
      PERFORM familychat.jarvis_task_tool('create_task', v_in);
      n := n + 1; v_lines := v_lines || E'\n• ' || left(btrim(x->>'text'), 120) || CASE WHEN v_in ? 'due_at' THEN ' · due ' || (x->>'due') ELSE '' END;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END LOOP;
  IF n > 0 THEN
    PERFORM familychat.jarvis_post(familychat.jarvis_dm(p_user), '➕ Added ' || n || CASE WHEN n = 1 THEN ' action' ELSE ' of your actions' END || ' from “' || v_title || '” to your tasks' || v_lines);
  END IF;
  RETURN n;
END $$;

-- the card's "also add my actions to my tasks" switch
CREATE OR REPLACE FUNCTION public.fc_jarvis_recap_tasks_set(p_action_id text, p_on boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth' AS $$
BEGIN
  PERFORM familychat.fc_require_active();
  UPDATE "JarvisAction" SET input = input || jsonb_build_object('makeTasks', p_on)
   WHERE id = p_action_id AND "userId" = auth.uid()::text AND tool = 'gmail_send' AND status = 'pending' AND input ? 'recap';
END $$;

-- ---------- 2. pick another wording ----------
CREATE OR REPLACE FUNCTION public.fc_jarvis_email_pick(p_action_id text, p_idx int) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE a "JarvisAction"; o jsonb;
BEGIN
  PERFORM familychat.fc_require_active();
  SELECT * INTO a FROM "JarvisAction" WHERE id = p_action_id AND "userId" = auth.uid()::text AND tool = 'gmail_send' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Action not found'; END IF;
  IF a.status <> 'pending' OR now() > coalesce(a."expiresAt", a."createdAt" + interval '10 minutes') THEN RAISE EXCEPTION 'This email can no longer be changed'; END IF;
  IF jsonb_typeof(a.input->'options') <> 'array' OR p_idx < 0 OR p_idx >= jsonb_array_length(a.input->'options') THEN RAISE EXCEPTION 'No such wording'; END IF;
  o := a.input->'options'->p_idx;
  UPDATE "JarvisAction" SET input = (input - 'html') || jsonb_build_object('body', o->>'body', 'pick', p_idx) WHERE id = a.id;
  RETURN jsonb_build_object('ok', true, 'body', o->>'body');
END $$;

-- the card: recap slots, or the plain draft with its alternative wordings
CREATE OR REPLACE FUNCTION public.fc_jarvis_email_preview(p_action_id text) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'familychat', 'public', 'auth' AS $$
  SELECT jsonb_build_object('status', a.status, 'to', a.input->>'to', 'cc', a.input->>'cc', 'subject', a.input->>'subject',
                            'recap', a.input->'recap', 'body', CASE WHEN a.input ? 'recap' THEN NULL ELSE left(a.input->>'body', 4000) END,
                            'options', CASE WHEN jsonb_typeof(a.input->'options') = 'array' THEN (SELECT jsonb_agg(jsonb_build_object('label', e->>'label')) FROM jsonb_array_elements(a.input->'options') e) END,
                            'pick', a.input->'pick',
                            'makeTasks', CASE WHEN a.input ? 'recap' THEN coalesce((a.input->>'makeTasks')::boolean, true) END,
                            'mineCount', CASE WHEN a.input ? 'recap' THEN jsonb_array_length(familychat.recap_mine(auth.uid()::text, a.input->'recap')) END)
  FROM "JarvisAction" a WHERE a.id = p_action_id AND a."userId" = auth.uid()::text AND a.tool = 'gmail_send'
$$;

-- ---------- 1. chase draft ----------
-- like waiting_result's "no reply" branch, but the message carries a ready-to-approve email
CREATE OR REPLACE FUNCTION public.waiting_chase(p_id text, p_account text, p_subject text, p_body text,
  p_model text DEFAULT NULL, p_in int DEFAULT 0, p_out int DEFAULT 0, p_cost bigint DEFAULT 0) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE w "JarvisWaiting"; v_n int; v_tz text; v_input jsonb;
BEGIN
  SELECT * INTO w FROM "JarvisWaiting" WHERE id = p_id AND status = 'open' FOR UPDATE;
  IF NOT FOUND OR w."whoEmail" IS NULL OR btrim(coalesce(p_body, '')) = '' THEN RETURN false; END IF;
  IF p_model IS NOT NULL THEN
    INSERT INTO "JarvisJob" ("userId", "conversationId", kind, status, provider, model, "inputTokens", "outputTokens", "costMicros", "startedAt", "finishedAt")
    VALUES (w."userId", familychat.jarvis_dm(w."userId"), 'mail', 'done', 'anthropic', p_model, p_in, p_out, p_cost, now(), now());
  END IF;
  v_n := w.nudges + 1;
  v_tz := familychat.task_tz(w."userId");
  v_input := jsonb_strip_nulls(jsonb_build_object('account', nullif(p_account, ''), 'to', w."whoEmail",
    'subject', left(regexp_replace(coalesce(nullif(p_subject, ''), 'Following up: ' || w.topic), '[\r\n]+', ' ', 'g'), 200), 'body', left(p_body, 3000)));
  IF NOT familychat.jarvis_alert(w."userId", 'mail', 'chase:' || w.id || ':' || v_n,
      format('📬 Still no reply from %s about “%s” (you asked on %s). I''ve drafted a nudge. Tap Approve to send it, or ✏️ to change it.%s',
             w.who, w.topic, to_char(w."sinceAt" AT TIME ZONE v_tz, 'Mon FMDD'), CASE WHEN v_n >= 3 THEN ' That was my last nudge on this one.' ELSE '' END),
      'gmail_send', v_input) THEN RETURN false; END IF;
  UPDATE "JarvisWaiting" SET nudges = v_n, "lastCheckedAt" = now(), "checkAfter" = now() + interval '3 days',
         status = CASE WHEN v_n >= 3 THEN 'closed' ELSE 'open' END, note = CASE WHEN v_n >= 3 THEN 'Stopped after 3 nudges' ELSE note END
   WHERE id = p_id;
  RETURN true;
END $$;

DO $g$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['familychat.recap_mine(text,jsonb)', 'public.google_recap_tasks(text,text)', 'public.waiting_chase(text,text,text,text,text,int,int,bigint)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  GRANT EXECUTE ON FUNCTION public.google_recap_tasks(text,text) TO service_role;
  GRANT EXECUTE ON FUNCTION public.waiting_chase(text,text,text,text,text,int,int,bigint) TO service_role;
  FOREACH f IN ARRAY ARRAY['public.fc_jarvis_recap_tasks_set(text,boolean)', 'public.fc_jarvis_email_pick(text,int)', 'public.fc_jarvis_email_preview(text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $g$;
