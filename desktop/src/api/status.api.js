import { supabase, uploadFile } from '../lib/supabase';

const rpc = async (fn, params = {}) => {
  const { data, error } = await supabase.rpc(fn, params);
  if (error) throw error;
  return data;
};

export const getStatuses = async () => rpc('fc_get_statuses');

// media is a File from an <input type="file">
export const createStatus = async ({ type, content, bgColor, font, media }) => {
  let mediaUrl = null;
  if (media) {
    const uid = (await supabase.auth.getUser()).data.user.id;
    const ext = (media.name?.split('.').pop() || 'jpg').toLowerCase();
    mediaUrl = await uploadFile('familychat-status', `status/${uid}/${Date.now()}.${ext}`, media, media.type || 'image/jpeg');
  }
  return rpc('fc_create_status', {
    p_type: type,
    p_content: content || null,
    p_bg_color: bgColor || null,
    p_font: font || null,
    p_media_url: mediaUrl,
  });
};

export const viewStatus = async (id) => rpc('fc_view_status', { p_status_id: id });
export const getStatusViews = async (id) => rpc('fc_get_status_views', { p_status_id: id });
export const deleteStatus = async (id) => rpc('fc_delete_status', { p_status_id: id });
