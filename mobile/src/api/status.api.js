import { supabase, uploadFile } from '../lib/supabase';

const rpc = async (fn, params = {}) => {
  const { data, error } = await supabase.rpc(fn, params);
  if (error) throw error;
  return data;
};

export const getStatuses = async () => {
  return rpc('fc_get_statuses');
};

export const createStatus = async ({ type, content, bgColor, font, media }) => {
  let mediaUrl = null;
  if (media?.uri) {
    const uid = (await supabase.auth.getUser()).data.user.id;
    const ext = media.name?.split('.').pop() || 'jpg';
    const path = `status/${uid}/${Date.now()}.${ext}`;
    mediaUrl = await uploadFile('familychat-status', path, media.uri, media.mimeType || 'image/jpeg');
  }
  return rpc('fc_create_status', {
    p_type: type,
    p_content: content || null,
    p_bg_color: bgColor || null,
    p_font: font || null,
    p_media_url: mediaUrl,
  });
};

export const viewStatus = async (id) => {
  return rpc('fc_view_status', { p_status_id: id });
};

export const getStatusViews = async (id) => {
  return rpc('fc_get_status_views', { p_status_id: id });
};

export const deleteStatus = async (id) => {
  return rpc('fc_delete_status', { p_status_id: id });
};
