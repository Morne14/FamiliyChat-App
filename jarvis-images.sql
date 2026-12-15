-- Pictures for Jarvis: a photo sent in the Jarvis chat (or a photo whose caption mentions @jarvis in a group) now starts a job,
-- same as text. The Edge Function reads the image (only the sender's own uploads) and passes it to the model.
-- Safe to re-run. Patches jarvis_route in place.
DO $do$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef('familychat.jarvis_route()'::regprocedure) INTO d;
  IF position('''IMAGE''' IN d) = 0 THEN
    d := replace(d, $a$IF v_is_dm AND NEW.type IN ('TEXT', 'AUDIO') THEN v_kind := 'dm';$a$, $b$IF v_is_dm AND NEW.type IN ('TEXT', 'AUDIO', 'IMAGE') THEN v_kind := 'dm';$b$);
    d := replace(d, $a$ELSIF NEW.type = 'TEXT' AND NEW.content ~* $a$, $b$ELSIF NEW.type IN ('TEXT', 'IMAGE') AND NEW.content ~* $b$);
    IF position('''IMAGE''' IN d) = 0 OR d NOT LIKE '%''TEXT'', ''IMAGE'') AND NEW.content%' THEN RAISE EXCEPTION 'jarvis_route patch did not apply'; END IF;
    EXECUTE d;
  END IF;
END $do$;
