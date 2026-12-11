-- Set or change just a recipe's picture, saved at once (no need to open the editor and tap Save).
-- Same rule as editing: the person who added the recipe, or an adult / owner.
CREATE OR REPLACE FUNCTION public.fc_recipe_set_photo(p_id text, p_url text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'familychat', 'public', 'auth' AS $$
DECLARE v_me text := auth.uid()::text; v_url text := familychat.recipe_url(p_url);
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'Sign in first'; END IF;
  IF NOT EXISTS (SELECT 1 FROM "Recipe" WHERE id = p_id) THEN RAISE EXCEPTION 'Recipe not found'; END IF;
  IF NOT familychat.recipe_can_edit(v_me, p_id) THEN RAISE EXCEPTION 'Only the person who added this recipe, or a parent, can change its picture'; END IF;
  IF p_url IS NOT NULL AND v_url IS NULL THEN RAISE EXCEPTION 'That picture link is not valid'; END IF;
  -- only pictures in our own storage (no hot-linking random sites)
  IF v_url IS NOT NULL AND v_url !~ '/storage/v1/object/(public|sign|authenticated)/familychat-media/recipes/' THEN RAISE EXCEPTION 'Upload the picture first'; END IF;
  UPDATE "Recipe" SET "photoUrl" = v_url, "updatedAt" = now() WHERE id = p_id;
  RETURN jsonb_build_object('id', p_id, 'photoUrl', v_url);
END $$;
REVOKE ALL ON FUNCTION public.fc_recipe_set_photo(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fc_recipe_set_photo(text, text) TO authenticated;
