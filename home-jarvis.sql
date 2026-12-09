-- Jarvis home control (apply after home.sql, home-automation.sql and jarvis.sql).
--   home_status     adults, no approval: what the house is doing (alarm, open doors, temps, lights, scenes)
--   home_control    adults, no approval: lights / plugs on-off-brightness, thermostat, LOCK a door
--   home_arm        adults, needs Approve: arm stay / arm away
--   home_run_scene  adults, needs Approve: run a scene
-- Never: disarm or unlock (those need the person's PIN in the Home tab). Only in the person's PRIVATE chat with
-- Jarvis, so the state of the house never shows up in a group chat (children read those).

INSERT INTO familychat."JarvisPermission" (tool, "minLevel", "requiresConfirm") VALUES
  ('home_status', 'adult', false), ('home_control', 'adult', false), ('home_arm', 'adult', true), ('home_run_scene', 'adult', true),
  ('home_history', 'adult', false), ('home_alerts', 'adult', false)
ON CONFLICT (tool) DO UPDATE SET "minLevel" = EXCLUDED."minLevel", "requiresConfirm" = EXCLUDED."requiresConfirm";

-- find a device by what the person called it ("porch", "the tree", "thermostat")
CREATE OR REPLACE FUNCTION familychat.jarvis_home_find(p_name text, p_kinds text[]) RETURNS familychat."HomeDevice" LANGUAGE plpgsql STABLE
  SET search_path TO 'familychat', 'public' AS $$
DECLARE d "HomeDevice"; v_n int; v_q text := lower(btrim(coalesce(p_name, ''))); v_names text;
BEGIN
  v_q := regexp_replace(v_q, '^(the|my|our) ', '');
  -- exact name, then id, then "contains", then every word present
  SELECT * INTO d FROM "HomeDevice" WHERE NOT hidden AND kind = ANY (p_kinds) AND (lower(name) = v_q OR id = p_name) LIMIT 1;
  IF FOUND THEN RETURN d; END IF;
  SELECT count(*) INTO v_n FROM "HomeDevice" WHERE NOT hidden AND kind = ANY (p_kinds) AND v_q <> '' AND (lower(name) LIKE '%' || v_q || '%' OR lower(coalesce(room, '') || ' ' || name) LIKE '%' || v_q || '%');
  IF v_n = 0 AND v_q <> '' THEN
    SELECT count(*) INTO v_n FROM "HomeDevice" WHERE NOT hidden AND kind = ANY (p_kinds)
      AND NOT EXISTS (SELECT 1 FROM unnest(string_to_array(v_q, ' ')) w WHERE w <> '' AND lower(coalesce(room, '') || ' ' || name) NOT LIKE '%' || w || '%' AND lower(coalesce(room, '') || ' ' || name) NOT LIKE '%' || regexp_replace(w, '(e?s)$', '') || '%');
    IF v_n = 1 THEN
      SELECT * INTO d FROM "HomeDevice" WHERE NOT hidden AND kind = ANY (p_kinds)
        AND NOT EXISTS (SELECT 1 FROM unnest(string_to_array(v_q, ' ')) w WHERE w <> '' AND lower(coalesce(room, '') || ' ' || name) NOT LIKE '%' || w || '%' AND lower(coalesce(room, '') || ' ' || name) NOT LIKE '%' || regexp_replace(w, '(e?s)$', '') || '%');
      RETURN d;
    END IF;
  ELSIF v_n = 1 THEN
    SELECT * INTO d FROM "HomeDevice" WHERE NOT hidden AND kind = ANY (p_kinds) AND (lower(name) LIKE '%' || v_q || '%' OR lower(coalesce(room, '') || ' ' || name) LIKE '%' || v_q || '%');
    RETURN d;
  END IF;
  SELECT string_agg(name, ', ' ORDER BY name) INTO v_names FROM "HomeDevice" WHERE NOT hidden AND kind = ANY (p_kinds)
    AND (v_n = 0 OR lower(coalesce(room, '') || ' ' || name) LIKE '%' || v_q || '%');
  IF v_n > 1 THEN RAISE EXCEPTION 'Which one? "%" matches: %', p_name, v_names; END IF;
  RAISE EXCEPTION 'No device called "%". Devices I can use: %', p_name, coalesce(v_names, 'none yet');
END $$;

-- runs one home tool as the asking person (jarvis_tool_exec has already set auth.uid() to them)
CREATE OR REPLACE FUNCTION familychat.jarvis_home_tool(p_conv text, p_tool text, p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth', 'extensions' AS $$
DECLARE d "HomeDevice"; v_act text := lower(coalesce(p_input->>'action', '')); v_params jsonb := '{}'; r jsonb; sc "HomeScene";
BEGIN
  IF coalesce((SELECT "isGroup" FROM "Conversation" WHERE id = p_conv), true) THEN
    RAISE EXCEPTION 'For privacy I only talk about the house in your private chat with me. Ask me there.';
  END IF;
  PERFORM familychat.home_require_adult();

  IF p_tool = 'home_status' THEN
    RETURN familychat.jarvis_home_status() || jsonb_build_object('scenes', (SELECT coalesce(jsonb_agg(name ORDER BY "sortOrder"), '[]') FROM "HomeScene"));
  END IF;

  IF p_tool = 'home_history' THEN          -- "who disarmed last?", "what happened yesterday?"
    RETURN (SELECT jsonb_build_object('events', coalesce(jsonb_agg(jsonb_build_object(
                'at', to_char((e->>'at')::timestamptz AT TIME ZONE coalesce((SELECT "timeZone" FROM "User" WHERE id = auth.uid()::text), 'America/Toronto'), 'Dy DD Mon HH24:MI'),
                'what', e->>'message', 'by', e->>'by')), '[]'))
            FROM jsonb_array_elements((public.fc_home_history(NULL, nullif(p_input->>'group', ''), NULL, NULL,
              CASE lower(coalesce(p_input->>'day', '')) WHEN '' THEN NULL WHEN 'today' THEN (now() AT TIME ZONE coalesce((SELECT "timeZone" FROM "User" WHERE id = auth.uid()::text), 'America/Toronto'))::date
                WHEN 'yesterday' THEN (now() AT TIME ZONE coalesce((SELECT "timeZone" FROM "User" WHERE id = auth.uid()::text), 'America/Toronto'))::date - 1 ELSE (p_input->>'day')::date END,
              nullif(p_input->>'search', ''), 15))->'events') e);
  END IF;

  IF p_tool = 'home_alerts' THEN           -- the asker's own alert choices; alarm/intrusion/PIN alerts can't be switched off
    DECLARE cur jsonb := public.fc_home_alert_prefs(); v_q text := lower(btrim(coalesce(p_input->>'quiet', ''))); v_s text; v_e text;
    BEGIN
      v_s := cur->>'quietStart'; v_e := cur->>'quietEnd';
      IF v_q IN ('off', 'none') THEN v_s := NULL; v_e := NULL;
      ELSIF v_q <> '' THEN
        IF v_q !~ '^[0-9]{1,2}:[0-9]{2} *- *[0-9]{1,2}:[0-9]{2}$' THEN RAISE EXCEPTION 'Give quiet hours as 23:00-07:00, or off'; END IF;
        v_s := btrim(split_part(v_q, '-', 1)); v_e := btrim(split_part(v_q, '-', 2));
      END IF;
      PERFORM public.fc_home_set_alert_prefs(coalesce((p_input->>'photo')::boolean, (cur->>'photo')::boolean), coalesce((p_input->>'hub')::boolean, (cur->>'hub')::boolean),
        coalesce((p_input->>'reminder')::boolean, (cur->>'reminder')::boolean), v_s, v_e);
      RETURN public.fc_home_alert_prefs() || jsonb_build_object('note', 'Saved for you only. Alarm, door-opened-while-armed and PIN alerts always come through.');
    END;
  END IF;

  IF p_tool = 'home_arm' THEN
    IF v_act IN ('disarm', 'off') THEN RAISE EXCEPTION 'I can''t disarm. That needs your security PIN in the Home tab.'; END IF;
    IF v_act NOT IN ('arm_home', 'arm_away') THEN RAISE EXCEPTION 'Say arm_home (stay) or arm_away'; END IF;
    SELECT * INTO d FROM "HomeDevice" WHERE kind = 'alarm' AND NOT hidden LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'There is no alarm connected yet'; END IF;
    IF jsonb_typeof(p_input->'bypass') = 'array' AND jsonb_array_length(p_input->'bypass') > 0 THEN   -- zone names, e.g. ["garage"]
      SELECT jsonb_build_object('bypass', jsonb_agg((familychat.jarvis_home_find(z, ARRAY['zone'])).id)) INTO v_params
        FROM jsonb_array_elements_text(p_input->'bypass') z;
    END IF;
  ELSIF p_tool = 'home_run_scene' THEN
    SELECT * INTO sc FROM "HomeScene" WHERE lower(name) = lower(btrim(coalesce(p_input->>'scene', ''))) OR id = p_input->>'scene' LIMIT 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'No scene called "%". Scenes: %', p_input->>'scene', coalesce((SELECT string_agg(name, ', ' ORDER BY name) FROM "HomeScene"), 'none yet');
    END IF;
    r := public.fc_home_run_scene(sc.id);
    RETURN r || jsonb_build_object('scene', sc.name, 'note', 'Sent to the house; it takes a few seconds.');
  ELSIF p_tool = 'home_control' THEN
    IF v_act IN ('disarm', 'unlock') THEN RAISE EXCEPTION 'I can''t %. That needs your security PIN in the Home tab.', v_act; END IF;
    IF v_act IN ('arm_home', 'arm_away') THEN RAISE EXCEPTION 'Use home_arm for the alarm (it needs Approve)'; END IF;
    IF v_act IN ('set_temperature', 'set_mode') THEN
      d := familychat.jarvis_home_find(coalesce(p_input->>'device', 'thermostat'), ARRAY['climate']);
      v_params := CASE v_act WHEN 'set_temperature' THEN jsonb_build_object('target', p_input->'target') ELSE jsonb_build_object('mode', p_input->>'mode') END;
    ELSIF v_act = 'lock' THEN
      d := familychat.jarvis_home_find(p_input->>'device', ARRAY['lock']);
    ELSIF v_act IN ('turn_on', 'turn_off') THEN
      d := familychat.jarvis_home_find(p_input->>'device', ARRAY['light', 'switch']);
      IF v_act = 'turn_on' AND p_input ? 'brightness' THEN v_params := jsonb_build_object('brightness', p_input->'brightness'); END IF;
    ELSE
      RAISE EXCEPTION 'Unknown action "%": use turn_on, turn_off, set_temperature, set_mode or lock', v_act;
    END IF;
  ELSE
    RAISE EXCEPTION 'Unknown home tool %', p_tool;
  END IF;

  r := public.fc_home_command(d.id, v_act, v_params, NULL);       -- same checks as the app (ranges, hub online…)
  IF r ? 'error' THEN RAISE EXCEPTION '%', r->>'error'; END IF;
  RETURN jsonb_build_object('device', d.name, 'action', v_act, 'params', v_params, 'status', 'sent',
    'note', 'Sent to the house; it takes a few seconds. If the house refuses (e.g. a door is open when arming), the Home tab says why.');
END $$;

REVOKE ALL ON FUNCTION familychat.jarvis_home_find(text, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION familychat.jarvis_home_tool(text, text, jsonb) FROM PUBLIC, anon, authenticated;
