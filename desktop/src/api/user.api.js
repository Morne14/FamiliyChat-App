import { supabase, uploadFile } from '../lib/supabase';

const rpc = async (fn, params = {}) => {
  const { data, error } = await supabase.rpc(fn, params);
  if (error) throw error;
  return data;
};

export const getMe = async () => {
  const data = await rpc('fc_get_me');
  return data;
};

export const updateProfile = async ({ name, about, avatar }) => {
  let avatarUrl = null;
  const file = avatar?.file || avatar?.uri; // a File from <input type="file">
  if (file) {
    const uid = (await supabase.auth.getUser()).data.user.id;
    avatarUrl = await uploadFile('familychat-avatars', `${uid}/avatar.jpg`, file, file.type || 'image/jpeg');
  }
  return rpc('fc_update_profile', { p_name: name, p_about: about ?? null, p_avatar: avatarUrl });
};

export const updatePrivacy = async ({ privacyLastSeen, privacyAvatar, privacyStatus }) => {
  return rpc('fc_update_privacy', {
    p_last_seen: privacyLastSeen,
    p_avatar_privacy: privacyAvatar,
    p_status_privacy: privacyStatus,
  });
};

export const updateNotificationSettings = async ({ notifyMessages, notifyCalls, notifyGroups }) => {
  return rpc('fc_update_notifications', {
    p_messages: notifyMessages,
    p_calls: notifyCalls,
    p_groups: notifyGroups,
  });
};

// Stamps the current user's lastSeen. Called on login, on app foreground and when
// backgrounding — without it "last seen" stays null forever and the chat header
// shows nothing.
export const updateLastSeen = async () => {
  return rpc('fc_update_last_seen');
};

export const updatePushToken = async (pushToken) => {
  return rpc('fc_update_push_token', { p_token: pushToken });
};

// Admin-only. These replace the old /admin/* REST endpoints, which pointed at a
// backend that no longer exists — every call threw "api.get is not a function".
export const adminListUsers = async () => {
  return rpc('fc_admin_list_users');
};

export const adminSetRole = async (userId, role) => {
  return rpc('fc_admin_set_role', { p_user_id: userId, p_role: role });
};

export const adminSetActive = async (userId, isActive) => {
  return rpc('fc_admin_set_active', { p_user_id: userId, p_active: isActive });
};

export const searchUsers = async (q) => {
  return rpc('fc_search_users', { p_query: q });
};

export const getUserById = async (id) => {
  const { data, error } = await supabase
    .from('User')
    .select('id, name, email, avatar, about, lastSeen, isActive, isChild')
    .eq('id', id)
    .single();
  if (error) throw error;
  return data;
};

export const getStarredMessages = async () => {
  return rpc('fc_get_starred_messages');
};
