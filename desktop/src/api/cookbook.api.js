import { supabase, uploadFile } from '../lib/supabase';

// Family cookbook (desktop). Same RPCs as the phone; the server decides who may edit (creator or a parent).
const rpc = async (fn, params = {}) => {
  const { data, error } = await supabase.rpc(fn, params);
  if (error) throw error;
  return data;
};
export const recipeList = (f = {}) => rpc('fc_recipe_list', {
  p_search: f.search || null, p_tag: f.tag || null, p_favorites: !!f.favorites, p_before: f.before || null, p_limit: 60,
});
export const recipeGet = (id) => rpc('fc_recipe_get', { p_id: id });
export const recipeSave = (id, recipe) => rpc('fc_recipe_save', { p_id: id || null, p_recipe: recipe });
export const recipeDelete = (id) => rpc('fc_recipe_delete', { p_id: id });
export const recipeFavorite = (id, on) => rpc('fc_recipe_favorite', { p_id: id, p_on: on });
export const recipeToGroceries = (recipes) => rpc('fc_recipe_to_groceries', { p_recipes: recipes });

export const recipeSetPhoto = (id, url) => rpc('fc_recipe_set_photo', { p_id: id, p_url: url });
export const recipeUpload = async (file) => {
  const { data } = await supabase.auth.getSession();
  const me = data.session?.user?.id;
  if (!me) throw new Error('Sign in first');
  const path = `recipes/${me}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const url = await uploadFile('familychat-media', path, file, 'image/jpeg');
  return { url, path };
};
const invoke = async (body) => {
  const { data, error } = await supabase.functions.invoke('recipe-import', { body });
  if (error) throw new Error(error.message || 'The importer is not reachable');
  return data;
};
export const recipeImportUrl = (url) => invoke({ url });
export const recipeImportText = (text) => invoke({ text });
export const recipeImportPhoto = async (file) => { const { path } = await recipeUpload(file); return invoke({ imagePath: path }); };

const DOC_MIME = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain' };
export const recipeImportDocument = async (file, ext) => {
  const { data } = await supabase.auth.getSession();
  const me = data.session?.user?.id;
  if (!me) throw new Error('Sign in first');
  const path = `recipes/${me}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  await uploadFile('familychat-media', path, file, DOC_MIME[ext]);
  return invoke({ filePath: path });
};

// Weekly meal plan (meal-plan.sql). Days are plain YYYY-MM-DD dates.
export const mealWeek = (from = null, days = 7) => rpc('fc_meal_week', { p_from: from, p_days: days });
export const mealSet = (id, meal) => rpc('fc_meal_set', { p_id: id || null, p_meal: meal });
export const mealDelete = (id) => rpc('fc_meal_delete', { p_id: id });
export const mealToGroceries = (from, to) => rpc('fc_meal_to_groceries', { p_from: from, p_to: to });
