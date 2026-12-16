-- Jarvis: learn the person's writing voice from their sent mail (gmail_voice), and read PDFs / CSV / text files sent in chat.
-- Safe to re-run.
INSERT INTO familychat."JarvisPermission" (tool, "minLevel", "requiresConfirm") VALUES ('gmail_voice', 'adult', false)
ON CONFLICT (tool) DO NOTHING;

-- a FILE message in the Jarvis chat (or a file whose caption mentions @jarvis) now starts a job, like an image does
DO $do$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef('familychat.jarvis_route()'::regprocedure) INTO d;
  IF position('''FILE''' IN d) = 0 THEN
    d := replace(d, $a$NEW.type IN ('TEXT', 'AUDIO', 'IMAGE') THEN v_kind := 'dm';$a$, $b$NEW.type IN ('TEXT', 'AUDIO', 'IMAGE', 'FILE') THEN v_kind := 'dm';$b$);
    d := replace(d, $a$NEW.type IN ('TEXT', 'IMAGE') AND NEW.content ~* $a$, $b$NEW.type IN ('TEXT', 'IMAGE', 'FILE') AND NEW.content ~* $b$);
    IF d NOT LIKE '%''IMAGE'', ''FILE'') THEN v_kind%' OR d NOT LIKE '%''TEXT'', ''IMAGE'', ''FILE'') AND NEW.content%' THEN RAISE EXCEPTION 'jarvis_route patch did not apply'; END IF;
    EXECUTE d;
  END IF;
END $do$;
