import { supabase, uploadFile } from '../lib/supabase';

// Boards (desktop). Same RPCs as the phone; the server decides who may see and change what.
const rpc = async (fn, params = {}) => {
  const { data, error } = await supabase.rpc(fn, params);
  if (error) throw error;
  return data;
};
export const boardList = (kind = 'vision') => rpc('fc_boards', { p_kind: kind });
export const boardGet = (id) => rpc('fc_board_get', { p_id: id });
export const boardSave = (id, board) => rpc('fc_board_save', { p_id: id || null, p_board: board });
export const boardDelete = (id) => rpc('fc_board_delete', { p_id: id });
export const boardPut = (board, items) => rpc('fc_board_put', { p_board: board, p_items: items });
export const boardRemove = (board, ids) => rpc('fc_board_remove', { p_board: board, p_ids: ids });
export const boardRestore = (board, ids) => rpc('fc_board_restore', { p_board: board, p_ids: ids });
export const goalTasks = (item, steps = null) => rpc('fc_board_goal_tasks', { p_item: item, p_steps: steps });
export const goalStep = (item, step, done) => rpc('fc_board_goal_step', { p_item: item, p_step: step, p_done: done });

// new item id: 8-40 letters/digits (the server checks)
export const newId = () => 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 9);

export const boardUpload = async (file, mime = 'image/jpeg') => {
  const { data } = await supabase.auth.getSession();
  const me = data.session?.user?.id;
  if (!me) throw new Error('Sign in first');
  const path = `boards/${me}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${mime.includes('png') ? 'png' : 'jpg'}`;
  await uploadFile('familychat-media', path, file, mime);
  return `familychat-media/${path}`;
};
