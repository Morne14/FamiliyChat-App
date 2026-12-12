import AsyncStorage from '@react-native-async-storage/async-storage';
import { Image } from 'react-native';
import * as FileSystem from 'expo-file-system';
import { supabase, uploadFile } from '../lib/supabase';

// Boards (vision board now, whiteboard next). The server decides who may see and change what.
const rpc = async (fn, params = {}) => {
  const { data, error } = await supabase.rpc(fn, params);
  if (error) throw error;
  return data;
};

export const boardList = (kind = 'vision') => rpc('fc_boards', { p_kind: kind });
export const boardSave = (id, board) => rpc('fc_board_save', { p_id: id || null, p_board: board });
export const boardDelete = (id) => rpc('fc_board_delete', { p_id: id });
export const boardPut = (board, items) => rpc('fc_board_put', { p_board: board, p_items: items });
export const boardRemove = (board, ids) => rpc('fc_board_remove', { p_board: board, p_ids: ids });
export const boardRestore = (board, ids) => rpc('fc_board_restore', { p_board: board, p_ids: ids });
export const boardShare = (board, user, role) => rpc('fc_board_share', { p_board: board, p_user: user, p_role: role });
export const boardLeave = (board) => rpc('fc_board_leave', { p_board: board });
export const boardPeople = () => rpc('fc_board_people');
export const boardAchieved = () => rpc('fc_board_achieved');
export const goalTasks = (item, steps = null) => rpc('fc_board_goal_tasks', { p_item: item, p_steps: steps });
export const goalStep = (item, step, done) => rpc('fc_board_goal_step', { p_item: item, p_step: step, p_done: done });
export const goalMoney = (item, cents) => rpc('fc_board_goal_money', { p_item: item, p_delta_cents: cents });
export const moneyGoals = () => rpc('fc_board_money_goals');

// a board opens offline from the last copy seen
const CACHE = (id) => `board:v1:${id}`;
export const boardGet = async (id) => {
  try {
    const b = await rpc('fc_board_get', { p_id: id });
    AsyncStorage.setItem(CACHE(id), JSON.stringify(b)).catch(() => {});
    return b;
  } catch (e) {
    if (/not found/i.test(e?.message || '')) throw e;
    const cached = await AsyncStorage.getItem(CACHE(id)).catch(() => null);
    if (cached) return { ...JSON.parse(cached), offline: true };
    throw e;
  }
};
export const boardCacheClear = (id) => AsyncStorage.removeItem(CACHE(id)).catch(() => {});

// new item id: 8-40 letters/digits (the server checks)
export const newId = () => 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 9);

// upload a picture into boards/<me>/… → the stored value ('familychat-media/boards/<me>/…', read through signed links)
export const boardUpload = async (uri, mime = 'image/jpeg') => {
  const { data } = await supabase.auth.getSession();
  const me = data.session?.user?.id;
  if (!me) throw new Error('Sign in first');
  const path = `boards/${me}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${mime.includes('png') ? 'png' : 'jpg'}`;
  await uploadFile('familychat-media', path, uri, mime);
  return `familychat-media/${path}`;
};

// pictures from a web link, or (parents) a search. Nothing is saved: the app shows the choices.
export const boardPhotoLookup = async (body) => {
  const { data, error } = await supabase.functions.invoke('board-photos', { body });
  if (error) throw new Error(error.message || 'Could not reach the picture service');
  if (data?.error) throw new Error(data.error);
  return data?.images || [];
};
// download a chosen web picture to the phone, then upload it to our own storage → { url, width, height }
export const boardImportRemote = async (url) => {
  const target = `${FileSystem.cacheDirectory}board-${Date.now()}.jpg`;
  const res = await FileSystem.downloadAsync(url, target, { headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/126.0 Mobile Safari/537.36' } });
  if (res.status >= 400) throw new Error('That picture could not be downloaded');
  try {
    const size = await new Promise((ok) => Image.getSize(res.uri, (width, height) => ok({ width, height }), () => ok({ width: 4, height: 3 })));
    return { url: await boardUpload(res.uri, 'image/jpeg'), ...size };
  } finally { FileSystem.deleteAsync(res.uri, { idempotent: true }).catch(() => {}); }
};
