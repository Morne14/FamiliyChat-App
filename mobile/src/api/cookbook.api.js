import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase, uploadFile } from '../lib/supabase';

// Family cookbook. Everyone in the family reads and adds; the server decides who may edit (creator or a parent).
const rpc = async (fn, params = {}) => {
  const { data, error } = await supabase.rpc(fn, params);
  if (error) throw error;
  return data;
};

export const recipeList = (f = {}) => rpc('fc_recipe_list', {
  p_search: f.search || null, p_tag: f.tag || null, p_favorites: !!f.favorites, p_before: f.before || null, p_limit: 40,
});
export const recipeSave = (id, recipe) => rpc('fc_recipe_save', { p_id: id || null, p_recipe: recipe });
export const recipeDelete = (id) => rpc('fc_recipe_delete', { p_id: id });
export const recipeFavorite = (id, on) => rpc('fc_recipe_favorite', { p_id: id, p_on: on });
export const recipeSetPhoto = (id, url) => rpc('fc_recipe_set_photo', { p_id: id, p_url: url });
export const recipeCooked = (id, rating, note, photo) => rpc('fc_recipe_cooked', { p_id: id, p_rating: rating || null, p_note: note || null, p_photo: photo || null });
export const recipeCookedDelete = (entry) => rpc('fc_recipe_cooked_delete', { p_entry: entry });
export const recipeToGroceries = (recipes) => rpc('fc_recipe_to_groceries', { p_recipes: recipes });

// recipes open offline: the last version seen is kept on the phone
const CACHE = (id) => `recipe:v1:${id}`;
export const recipeGet = async (id) => {
  try {
    const r = await rpc('fc_recipe_get', { p_id: id });
    AsyncStorage.setItem(CACHE(id), JSON.stringify(r)).catch(() => {});
    return r;
  } catch (e) {
    const cached = await AsyncStorage.getItem(CACHE(id)).catch(() => null);
    if (cached) return { ...JSON.parse(cached), offline: true };
    throw e;
  }
};
export const recipeForget = (id) => AsyncStorage.removeItem(CACHE(id)).catch(() => {});

// upload a picture / card scan / voice note into recipes/<me>/…  → stored URL
export const recipeUpload = async (uri, mime = 'image/jpeg', docExt = null) => {
  const { data } = await supabase.auth.getSession();
  const me = data.session?.user?.id;
  if (!me) throw new Error('Sign in first');
  const ext = docExt || (mime.includes('png') ? 'png' : mime.includes('m4a') || mime.includes('mp4') || mime.includes('aac') ? 'm4a' : 'jpg');
  const path = `recipes/${me}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const url = await uploadFile('familychat-media', path, uri, mime);
  return { url, path };
};

// import → a DRAFT (nothing saved). Some sites block servers: then the phone fetches the page itself and sends it.
const invoke = async (body) => {
  const { data, error } = await supabase.functions.invoke('recipe-import', { body });
  if (error) throw new Error(error.message || 'The importer is not reachable');
  return data;
};
export const recipeImportUrl = async (url) => {
  let r = await invoke({ url });
  if (r?.needsText && /blocks automatic reading|answered 4/.test(r.error || '') && !/instagram/i.test(url)) {
    try {
      const res = await fetch(url, { headers: { 'Accept': 'text/html' } });
      const html = await res.text();
      if (res.ok && html.length > 500) r = await invoke({ url, html: html.slice(0, 2_500_000) });
    } catch { /* keep the first answer */ }
  }
  return r;
};
export const recipeImportText = (text, url) => invoke({ text, url: url || undefined });
export const recipeImportPhoto = async (uri) => {
  const { path } = await recipeUpload(uri, 'image/jpeg');
  return invoke({ imagePath: path });
};

const DOC_MIME = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain' };
export const recipeImportDocument = async (uri, ext) => {
  const { path } = await recipeUpload(uri, DOC_MIME[ext], ext);
  return invoke({ filePath: path });
};

// Weekly meal plan (meal-plan.sql). Days are plain YYYY-MM-DD dates.
export const mealWeek = (from = null, days = 7) => rpc('fc_meal_week', { p_from: from, p_days: days });
export const mealSet = (id, meal) => rpc('fc_meal_set', { p_id: id || null, p_meal: meal });
export const mealDelete = (id) => rpc('fc_meal_delete', { p_id: id });
export const mealToGroceries = (from, to) => rpc('fc_meal_to_groceries', { p_from: from, p_to: to });

// Weekly shopping agent (parents only; the server decides). Nothing here orders anything: a person approves, then shops.
export const shopState = (week) => rpc('fc_shop_state', { p_week: week || null });
export const shopBuild = (from, days) => rpc('fc_shop_build', { p_from: from || null, p_days: days || 7 });
export const shopItem = (run, id, patch) => rpc('fc_shop_item', { p_run: run, p_id: id || '', p_patch: patch });
export const shopApprove = (run, confirmOver) => rpc('fc_shop_approve', { p_run: run, p_confirm_over: !!confirmOver });
export const shopStatus = (run, status) => rpc('fc_shop_status', { p_run: run, p_status: status });
export const shopDone = (run, cents, store) => rpc('fc_shop_done', { p_run: run, p_actual_cents: cents, p_store: store || null });
export const shopConfigSet = (cfg) => rpc('fc_shop_config_set', { p_cfg: cfg });
export const shopStapleSet = (name, amount, store, remove) => rpc('fc_shop_staple_set', { p_name: name, p_amount: amount || null, p_store: store || null, p_remove: !!remove });
export const shopPantrySet = (name, have) => rpc('fc_shop_pantry_set', { p_name: name, p_have: have });
