-- Sunday weekly review from Jarvis: what got done, what slipped, what's coming. Text layout matches the morning brief
-- so the phone app draws it as a card (utils/brief.js). Sent once on Sunday evening (after eveningTime), adults who have briefs on.
ALTER TABLE familychat."JarvisSettings" ADD COLUMN IF NOT EXISTS "lastReviewOn" date;

CREATE OR REPLACE FUNCTION familychat.jarvis_week_text(p_user text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE v_tz text := familychat.task_tz(p_user); v_name text; v_view jsonb; v_ev jsonb; v_from timestamptz; v_sec text[] := '{}'; v_bits text[] := '{}';
        e jsonb; r record; v_done int; v_nover int; v_nup int := 0; v_nev int; v_up jsonb := '[]';
BEGIN
  SELECT split_part(name, ' ', 1) INTO v_name FROM "User" WHERE id = p_user;
  PERFORM set_config('request.jwt.claim.sub', p_user, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  v_from := (date_trunc('day', now() AT TIME ZONE v_tz) + interval '1 day') AT TIME ZONE v_tz;      -- from tomorrow
  BEGIN v_view := public.fc_tasks_view('mine', NULL, NULL); EXCEPTION WHEN OTHERS THEN v_view := '{}'; END;
  BEGIN v_ev := coalesce(public.fc_cal_list(v_from, v_from + interval '7 days')->'events', '[]'); EXCEPTION WHEN OTHERS THEN v_ev := '[]'; END;

  SELECT count(*) INTO v_done FROM "Task" WHERE "doneBy" = p_user AND "doneAt" >= now() - interval '7 days';
  v_nover := jsonb_array_length(coalesce(v_view->'sections'->'overdue', '[]')) + jsonb_array_length(coalesce(v_view->'sections'->'today', '[]'));
  v_up := coalesce(v_view->'sections'->'tomorrow', '[]') || coalesce(v_view->'sections'->'week', '[]');
  v_nup := jsonb_array_length(v_up);
  v_nev := jsonb_array_length(v_ev);

  IF v_done > 0 THEN
    v_sec := v_sec || (E'\n✅ Done · ' || v_done)::text;
    FOR r IN SELECT title, "doneAt" FROM "Task" WHERE "doneBy" = p_user AND "doneAt" >= now() - interval '7 days' ORDER BY "doneAt" DESC LIMIT 6 LOOP
      v_sec := v_sec || ('• ' || to_char(r."doneAt" AT TIME ZONE v_tz, 'Dy') || ' · ' || r.title)::text;
    END LOOP;
    IF v_done > 6 THEN v_sec := v_sec || ('+ ' || (v_done - 6) || ' more')::text; END IF;
  END IF;

  IF v_nover > 0 THEN
    v_sec := v_sec || (E'\n⚠️ Slipped · ' || v_nover)::text;
    FOR e IN SELECT x FROM (SELECT x FROM jsonb_array_elements(coalesce(v_view->'sections'->'overdue', '[]') || coalesce(v_view->'sections'->'today', '[]')) x LIMIT 5) q LOOP
      v_sec := v_sec || ('• ' || coalesce(to_char(CASE WHEN (e->>'allDay')::boolean THEN (e->>'dueAt')::timestamptz AT TIME ZONE 'UTC' ELSE (e->>'dueAt')::timestamptz AT TIME ZONE v_tz END, 'Dy DD Mon'), 'No date') || ' · ' || (e->>'title'))::text;
    END LOOP;
    IF v_nover > 5 THEN v_sec := v_sec || ('+ ' || (v_nover - 5) || ' more')::text; END IF;
    v_sec := v_sec || 'Tip: Planner → Tasks → “Move all to today”, or ask me to sort them.'::text;
  END IF;

  IF v_nup > 0 THEN
    v_sec := v_sec || (E'\n🗓 Next 7 days · ' || v_nup)::text;
    FOR e IN SELECT x FROM (SELECT x FROM jsonb_array_elements(v_up) x LIMIT 6) q LOOP
      v_sec := v_sec || ('• ' || coalesce(to_char(CASE WHEN (e->>'allDay')::boolean THEN (e->>'dueAt')::timestamptz AT TIME ZONE 'UTC' ELSE (e->>'dueAt')::timestamptz AT TIME ZONE v_tz END, 'Dy DD Mon'), 'Sometime') || ' · ' || (e->>'title'))::text;
    END LOOP;
    IF v_nup > 6 THEN v_sec := v_sec || ('+ ' || (v_nup - 6) || ' more in Planner')::text; END IF;
  END IF;

  IF v_nev > 0 THEN
    v_sec := v_sec || (E'\n📅 Events · ' || v_nev)::text;
    FOR e IN SELECT x FROM (SELECT x FROM jsonb_array_elements(v_ev) x LIMIT 6) q LOOP
      v_sec := v_sec || ('• ' || to_char((e->>'startsAt')::timestamptz AT TIME ZONE v_tz, 'Dy DD Mon') || ' · ' || coalesce(e->>'title', ''))::text;
    END LOOP;
    IF v_nev > 6 THEN v_sec := v_sec || ('+ ' || (v_nev - 6) || ' more')::text; END IF;
  END IF;

  IF v_done = 0 AND v_nover = 0 AND v_nup = 0 AND v_nev = 0 THEN v_sec := v_sec || E'\nA quiet week, and a clear one ahead. Enjoy it 🙂'::text; END IF;
  IF v_done > 0 THEN v_bits := v_bits || (v_done || ' done')::text; END IF;
  IF v_nover > 0 THEN v_bits := v_bits || (v_nover || ' overdue')::text; END IF;
  IF v_nup > 0 THEN v_bits := v_bits || (v_nup || ' coming up')::text; END IF;
  RETURN ('📊 Your week, ' || v_name) || E'\n' || to_char(now() AT TIME ZONE v_tz, 'FMDay FMDD FMMonth')
         || CASE WHEN array_length(v_bits, 1) > 0 THEN ' · ' || array_to_string(v_bits, ' · ') ELSE '' END
         || E'\n' || array_to_string(v_sec, E'\n');
END $$;

CREATE OR REPLACE FUNCTION familychat.jarvis_send_reviews() RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'familychat', 'public' AS $$
DECLARE r record; n int := 0; v_local timestamp;
BEGIN
  FOR r IN SELECT s.*, familychat.task_tz(u.id) tz FROM "JarvisSettings" s JOIN "User" u ON u.id = s."userId"
           WHERE s."morningBrief" AND s.enabled AND u."isActive" AND NOT coalesce(u."isChild", false) LOOP
    v_local := now() AT TIME ZONE r.tz;
    IF extract(isodow FROM v_local) = 7 AND v_local::time >= r."eveningTime" AND v_local::time < r."eveningTime" + interval '3 hours'
       AND (r."lastReviewOn" IS NULL OR r."lastReviewOn" < v_local::date) THEN
      UPDATE "JarvisSettings" SET "lastReviewOn" = v_local::date WHERE "userId" = r."userId";
      PERFORM familychat.jarvis_post(familychat.jarvis_dm(r."userId"), familychat.jarvis_week_text(r."userId"));
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION familychat.jarvis_week_text(text), familychat.jarvis_send_reviews() FROM PUBLIC, anon, authenticated;
SELECT cron.schedule('jarvis-weekly', '*/15 * * * *', $$SELECT familychat.jarvis_send_reviews();$$);
