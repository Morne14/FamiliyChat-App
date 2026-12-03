import { supabase, uploadFile } from '../lib/supabase';

const rpc = async (fn, params = {}) => {
  const { data, error } = await supabase.rpc(fn, params);
  if (error) throw error;
  return data;
};

export const getConversations = async () => {
  return rpc('fc_get_conversations');
};

// A private chat with yourself ("Saved messages") for links, photos and notes
export const getOrCreateSaved = async () => rpc('fc_get_or_create_saved', {});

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

// updates.icon is a File from an <input type="file">
export const updateGroup = async (id, updates) => {
  let iconUrl = null;
  if (updates.icon) {
    const uid = (await supabase.auth.getUser()).data.user.id;
    iconUrl = await uploadFile('familychat-media', `groups/${uid}/${Date.now()}.jpg`, updates.icon, updates.icon.type || 'image/jpeg');
  }
  // description: null = leave unchanged, '' = clear (the server treats them differently)
  return rpc('fc_update_group', {
    p_conv_id: id,
    p_name: updates.name || null,
    p_icon: iconUrl,
    p_description: updates.description ?? null,
  });
};

export const setGroupAdmin = async (id, userId, isAdmin) => {
  return rpc('fc_set_group_admin', { p_conv_id: id, p_user_id: userId, p_admin: isAdmin });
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

export const sendMessage = async (conversationId, {
  type, content, replyToId, isForwarded, media,
  // Forwarding passes the already-uploaded media straight through — no re-upload.
  mediaUrl: existingMediaUrl, mediaType: existingMediaType,
  mediaSize: existingMediaSize, mediaDuration: existingMediaDuration,
}) => {
  let mediaUrl = existingMediaUrl || null;
  let mediaType = existingMediaType || null;
  let mediaSize = existingMediaSize || null;

  if (media?.uri) {
    const uid = (await supabase.auth.getUser()).data.user.id;
    const mime = media.mimeType || 'application/octet-stream';
    // Derive extension: prefer from filename, fallback to mimeType mapping
    const mimeExtMap = {
      'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png',
      'image/gif': 'gif', 'image/webp': 'webp', 'image/heic': 'heic',
      'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm',
      'audio/m4a': 'm4a', 'audio/mpeg': 'mp3', 'audio/aac': 'aac',
      'application/pdf': 'pdf',
    };
    const nameExt = media.name?.includes('.') ? media.name.split('.').pop().toLowerCase() : null;
    const ext = nameExt || mimeExtMap[mime] || 'bin';
    const path = `messages/${uid}/${Date.now()}.${ext}`;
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
    p_media_duration: media?.duration || existingMediaDuration || null,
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

export const editMessage = async (id, content) => {
  return rpc('fc_edit_message', { p_msg_id: id, p_content: content });
};

// Toggles the current user's reaction: same emoji removes it, a different one replaces it
export const reactToMessage = async (id, emoji) => {
  return rpc('fc_react_to_message', { p_msg_id: id, p_emoji: emoji });
};

export const archiveConversation = async (id) => {
  return rpc('fc_archive_conversation', { p_conv_id: id });
};

export const unarchiveConversation = async (id) => {
  return rpc('fc_unarchive_conversation', { p_conv_id: id });
};

export const deleteConversation = async (id) => {
  return rpc('fc_delete_conversation', { p_conv_id: id });
};

export const blockUser = async (userId) => {
  return rpc('fc_block_user', { p_user_id: userId });
};

export const unblockUser = async (userId) => {
  return rpc('fc_unblock_user', { p_user_id: userId });
};

export const getBlockedUsers = async () => {
  return rpc('fc_get_blocked_users');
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

export const unpinMessage = async (conversationId, messageId) => {
  return rpc('fc_unpin_message', { p_conv_id: conversationId, p_msg_id: messageId });
};

export const getPinnedMessages = async (conversationId) => {
  return rpc('fc_get_pinned_messages', { p_conv_id: conversationId });
};

// Scheduled messages: written now, sent by the server at the chosen time (text only)
export const scheduleMessage = async (conversationId, content, sendAt, replyToId) =>
  rpc('fc_schedule_message', { p_conv_id: conversationId, p_content: content, p_send_at: sendAt.toISOString(), p_reply_to_id: replyToId || null });
export const getScheduledMessages = async (conversationId) =>
  rpc('fc_get_scheduled_messages', { p_conv_id: conversationId || null });
export const cancelScheduledMessage = async (id) => rpc('fc_cancel_scheduled_message', { p_id: id });

// Bots (admins)
export const createBot = async (name, username, description) => rpc('fc_create_bot', { p_name: name, p_username: username, p_description: description || null });
export const listBots = async () => rpc('fc_list_bots');
export const regenerateBotToken = async (botId) => rpc('fc_regenerate_bot_token', { p_bot_id: botId });
export const revokeBot = async (botId) => rpc('fc_revoke_bot', { p_bot_id: botId });
export const startBotChat = async (botId) => rpc('fc_start_bot_chat', { p_bot_id: botId });
export const addBotToChat = async (botId, conversationId) => rpc('fc_add_bot_to_chat', { p_bot_id: botId, p_conv_id: conversationId });
export const updateBot = async (botId, name, description) => rpc('fc_update_bot', { p_bot_id: botId, p_name: name, p_description: description || null });
