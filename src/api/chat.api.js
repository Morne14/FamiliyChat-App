import { supabase, uploadFile } from '../lib/supabase';

const rpc = async (fn, params = {}) => {
  const { data, error } = await supabase.rpc(fn, params);
  if (error) throw error;
  return data;
};

export const getConversations = async () => {
  return rpc('fc_get_conversations');
};

export const getOrCreateDM = async (participantId) => {
  return rpc('fc_get_or_create_dm', { p_target_user_id: participantId });
};

export const createGroup = async ({ name, participantIds, icon }) => {
  let iconUrl = null;
  if (icon?.uri) {
    const uid = (await supabase.auth.getUser()).data.user.id;
    iconUrl = await uploadFile('familychat-media', `groups/${uid}/${Date.now()}.jpg`, icon.uri, 'image/jpeg');
  }
  return rpc('fc_create_group', {
    p_name: name,
    p_participant_ids: participantIds,
    p_icon_url: iconUrl,
  });
};

export const getConversation = async (id) => {
  return rpc('fc_get_conversation', { p_id: id });
};

export const updateGroup = async (id, updates) => {
  let iconUrl = updates.icon;
  if (updates.icon?.uri) {
    const uid = (await supabase.auth.getUser()).data.user.id;
    iconUrl = await uploadFile('familychat-media', `groups/${uid}/${Date.now()}.jpg`, updates.icon.uri, 'image/jpeg');
  }
  return rpc('fc_update_group', {
    p_conv_id: id,
    p_name: updates.name || null,
    p_icon: typeof iconUrl === 'string' ? iconUrl : null,
    p_description: updates.description || null,
  });
};

export const addMembers = async (id, userIds) => {
  return rpc('fc_add_group_members', { p_conv_id: id, p_user_ids: userIds });
};

export const removeMember = async (id, userId) => {
  return rpc('fc_remove_group_member', { p_conv_id: id, p_user_id: userId });
};

export const muteConversation = async (id, mutedUntil) => {
  return rpc('fc_mute_conversation', { p_conv_id: id, p_until: mutedUntil || null });
};

export const unmuteConversation = async (id) => {
  return rpc('fc_unmute_conversation', { p_conv_id: id });
};

export const getMediaGallery = async (id) => {
  return rpc('fc_get_media_gallery', { p_conv_id: id });
};

export const getMessages = async (conversationId, cursor, limit = 40) => {
  return rpc('fc_get_messages', {
    p_conv_id: conversationId,
    p_cursor: cursor || null,
    p_limit: limit,
  });
};

export const sendMessage = async (conversationId, { type, content, replyToId, isForwarded, media }) => {
  let mediaUrl = null;
  let mediaType = null;
  let mediaSize = null;

  if (media?.uri) {
    const uid = (await supabase.auth.getUser()).data.user.id;
    const ext = media.name?.split('.').pop() || 'bin';
    const path = `messages/${uid}/${Date.now()}.${ext}`;
    const mime = media.mimeType || 'application/octet-stream';
    mediaUrl = await uploadFile('familychat-media', path, media.uri, mime);
    mediaType = mime;
    mediaSize = media.fileSize || null;
  }

  return rpc('fc_send_message', {
    p_conv_id: conversationId,
    p_type: type || 'TEXT',
    p_content: content || null,
    p_media_url: mediaUrl,
    p_media_type: mediaType,
    p_media_size: mediaSize,
    p_media_duration: media?.duration || null,
    p_reply_to_id: replyToId || null,
    p_is_forwarded: isForwarded || false,
  });
};

export const markRead = async (conversationId, messageIds) => {
  return rpc('fc_mark_messages_read', { p_conv_id: conversationId, p_msg_ids: messageIds });
};

export const deleteMessage = async (id, forEveryone = false) => {
  return rpc('fc_delete_message', { p_msg_id: id, p_for_everyone: forEveryone });
};

export const starMessage = async (id) => {
  return rpc('fc_star_message', { p_msg_id: id });
};

export const unstarMessage = async (id) => {
  return rpc('fc_unstar_message', { p_msg_id: id });
};

export const searchMessages = async (conversationId, q) => {
  return rpc('fc_search_messages', { p_conv_id: conversationId, p_query: q });
};

export const pinMessage = async (conversationId, messageId) => {
  return rpc('fc_pin_message', { p_conv_id: conversationId, p_msg_id: messageId });
};
