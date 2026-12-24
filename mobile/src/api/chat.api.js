import { supabase, uploadFile } from '../lib/supabase';

const rpc = async (fn, params = {}) => {
  const { data, error } = await supabase.rpc(fn, params);
  if (error) throw error;
  return data;
};

export const getConversations = async () => {
  return rpc('fc_get_conversations');
};

// Bots (admins): accounts with a secret token that scripts use to post into chats and read what people write to them
export const createBot = async (name, username, description) => rpc('fc_create_bot', { p_name: name, p_username: username, p_description: description || null });
export const listBots = async () => rpc('fc_list_bots');
export const regenerateBotToken = async (botId) => rpc('fc_regenerate_bot_token', { p_bot_id: botId });
export const revokeBot = async (botId) => rpc('fc_revoke_bot', { p_bot_id: botId });
export const startBotChat = async (botId) => rpc('fc_start_bot_chat', { p_bot_id: botId });
export const addBotToChat = async (botId, conversationId) => rpc('fc_add_bot_to_chat', { p_bot_id: botId, p_conv_id: conversationId });

// Scheduled messages: written now, sent by the server at the chosen time (text only)
export const scheduleMessage = async (conversationId, content, sendAt, replyToId) =>
  rpc('fc_schedule_message', { p_conv_id: conversationId, p_content: content, p_send_at: sendAt.toISOString(), p_reply_to_id: replyToId || null });
export const getScheduledMessages = async (conversationId) =>
  rpc('fc_get_scheduled_messages', { p_conv_id: conversationId || null });
export const cancelScheduledMessage = async (id) => rpc('fc_cancel_scheduled_message', { p_id: id });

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

export const updateGroup = async (id, updates) => {
  let iconUrl = updates.icon;
  if (updates.icon?.uri) {
    const uid = (await supabase.auth.getUser()).data.user.id;
    iconUrl = await uploadFile('familychat-media', `groups/${uid}/${Date.now()}.jpg`, updates.icon.uri, 'image/jpeg');
  }
  // description: null = leave unchanged, '' = clear (the server treats them differently)
  return rpc('fc_update_group', {
    p_conv_id: id,
    p_name: updates.name || null,
    p_icon: typeof iconUrl === 'string' ? iconUrl : null,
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
    // Share sheets often hand over wildcard/missing types ("image/*"); those stored as ".bin" files with a
    // junk type that other phones couldn't open. Resolve to a real type from the file name, or by message type.
    const rawMime = media.mimeType && !media.mimeType.includes('*') && media.mimeType !== 'application/octet-stream' ? media.mimeType : null;
    const uriExt = (media.name || media.uri || '').split('?')[0].split('.').pop()?.toLowerCase();
    const extMime = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', mp4: 'video/mp4', mov: 'video/quicktime', pdf: 'application/pdf' };
    const mime = rawMime || extMime[uriExt] || (type === 'IMAGE' ? 'image/jpeg' : type === 'VIDEO' ? 'video/mp4' : 'application/octet-stream');
    // Derive extension: prefer from filename, fallback to mimeType mapping
    const mimeExtMap = {
      'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png',
      'image/gif': 'gif', 'image/webp': 'webp', 'image/heic': 'heic',
      'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm',
      'audio/m4a': 'm4a', 'audio/mpeg': 'mp3', 'audio/aac': 'aac',
      'application/pdf': 'pdf',
    };
    const nameExt = media.name?.includes('.') ? media.name.split('.').pop().toLowerCase() : null;
    // Images are re-encoded as JPEG on upload, so name them accordingly
    const ext = (type === 'IMAGE' && !/gif|webp/.test(mime)) ? 'jpg' : (nameExt || mimeExtMap[mime] || 'bin');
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

// Personal chat order: ids from top to bottom; chats not listed follow by latest message
export const setChatOrder = async (conversationIds) => rpc('fc_set_chat_order', { p_ids: conversationIds });
export const resetChatOrder = async () => rpc('fc_reset_chat_order');
export const updateBot = async (botId, name, description) => rpc('fc_update_bot', { p_bot_id: botId, p_name: name, p_description: description || null });

// Planner: family + private calendar, task lists
// All-day items are stored as UTC midnight of the calendar day, so everyone sees the same day whatever their time zone.
// On the way out we convert a local-midnight Date to that; on the way in, back to the viewer's local midnight.
const wireDay = (d) => new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
const localDay = (v) => { if (!v) return v; const u = new Date(v); return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate()).toISOString(); };
const fixEvent = (e) => (e && e.allDay ? { ...e, startsAt: localDay(e.startsAt), endsAt: localDay(e.endsAt), ...(e.originalStartsAt ? { originalStartsAt: localDay(e.originalStartsAt) } : {}) } : e);
const fixTask = (t) => (t && t.dueAt && t.allDay !== false ? { ...t, dueAt: localDay(t.dueAt) } : t);
export const calList = async (from, to) => {
  const r = await rpc('fc_cal_list', { p_from: from.toISOString(), p_to: to.toISOString() });
  return r ? { ...r, events: (r.events || []).map(fixEvent), tasks: (r.tasks || []).map(fixTask) } : r;
};
export const calSave = async (e) => rpc('fc_cal_save', {
  p_id: e.id || null, p_title: e.title, p_notes: e.notes || null,
  p_starts: (e.allDay ? wireDay(e.startsAt) : e.startsAt).toISOString(), p_ends: (e.allDay ? wireDay(e.endsAt) : e.endsAt).toISOString(),
  p_all_day: !!e.allDay, p_scope: e.scope || 'FAMILY', p_repeat: e.repeat || 'NONE',
  p_repeat_until: e.repeatUntil ? e.repeatUntil.toISOString() : null, p_remind_min: e.remindMin ?? null,
});
export const calDelete = async (id) => rpc('fc_cal_delete', { p_id: id });
export const taskLists = async () => rpc('fc_task_lists');
export const taskListSave = async (id, name, scope) => rpc('fc_task_list_save', { p_id: id || null, p_name: name, p_scope: scope || 'FAMILY' });
export const taskListDelete = async (id) => rpc('fc_task_list_delete', { p_id: id });
export const getTasks = async (listId, includeDone) => ((await rpc('fc_tasks', { p_list_id: listId, p_include_done: !!includeDone })) || []).map(fixTask);
export const taskSave = async (t) => rpc('fc_task_save', {
  p_id: t.id || null, p_list_id: t.listId, p_title: t.title, p_notes: t.notes || null, p_due: t.dueAt ? ((t.allDay ?? true) ? wireDay(t.dueAt) : t.dueAt).toISOString() : null,
  p_all_day: t.allDay ?? true, p_assignee: t.assigneeId || null, p_repeat: t.repeat || 'NONE',
});
export const taskSetDone = async (id, done) => rpc('fc_task_set_done', { p_id: id, p_done: done });
export const taskDelete = async (id) => rpc('fc_task_delete', { p_id: id });
export const myTasks = async () => ((await rpc('fc_my_tasks')) || []).map(fixTask);

// Tasks 2.0: one JSON object in, the saved task out. All-day dates go over the wire as UTC midnight (see wireDay).
const taskWire = (t) => {
  const o = { ...t };
  if ('dueAt' in o) o.dueAt = o.dueAt ? ((o.allDay ?? true) ? wireDay(new Date(o.dueAt)) : new Date(o.dueAt)).toISOString() : null;
  delete o.id; delete o.chips;
  return o;
};
export const taskUpsert = async (t) => fixTask(await rpc('fc_task_upsert', { p_id: t.id || null, p_task: taskWire(t) }));
export const taskCheck = async (id, index, done) => fixTask(await rpc('fc_task_check', { p_id: id, p_index: index, p_done: done }));
export const tasksClearOverdue = async (to = 'today') => rpc('fc_tasks_clear_overdue', { p_to: to });
export const taskNudge = async (id, note) => rpc('fc_task_nudge', { p_id: id, p_note: note || null });
// view: 'mine' | 'all' | 'list' (with listId) | 'done'  → { sections: {overdue,today,tomorrow,week,later,someday}, done, doneToday }
export const tasksView = async (view = 'mine', listId = null, person = null) => {
  const r = await rpc('fc_tasks_view', { p_view: view, p_list: listId, p_person: person });
  const sections = Object.fromEntries(Object.entries(r?.sections || {}).map(([k, v]) => [k, (v || []).map(fixTask)]));
  return { ...r, sections, done: (r?.done || []).map(fixTask) };
};
export const taskReminderList = async () => ((await rpc('fc_task_reminders')) || []).map(fixTask);

// Task reminder preferences: the phone's time zone (so "8am" means the person's own 8am) and the hour to be reminded (null = off)
export const getPlannerPrefs = async () => rpc('fc_get_planner_prefs');
export const setPlannerPrefs = async ({ timeZone, remindHour, clearHour } = {}) => rpc('fc_set_planner_prefs', { p_time_zone: timeZone ?? null, p_remind_hour: remindHour ?? null, p_clear_hour: !!clearHour });
export const syncTimeZone = async () => { try { const tz = Intl.DateTimeFormat().resolvedOptions().timeZone; if (tz) await setPlannerPrefs({ timeZone: tz }); } catch (e) { /* not worth bothering anyone: tried again next launch */ } };

// Google Calendar link kept on the account so phone and desktop mirror each other (owner-only on the server)
export const getGoogleFeed = async () => (await rpc('fc_get_google_feed')) || '';
export const setGoogleFeed = async (url) => rpc('fc_set_google_feed', { p_url: url || '' });

// Jarvis, the family assistant (permissions are enforced on the server, per person)
export const JARVIS_ID = 'jarvis';
export const jarvisOpenChat = async () => rpc('fc_jarvis_open_chat');
export const jarvisGetSettings = async () => rpc('fc_jarvis_get_settings');
export const jarvisSaveSettings = async ({ enabled, voiceReplies, morningBrief, briefTime, showProvider }) =>
  rpc('fc_jarvis_save_settings', { p_enabled: enabled, p_voice: voiceReplies, p_brief: morningBrief, p_brief_time: briefTime, p_show_provider: showProvider });
export const jarvisMemories = async () => rpc('fc_jarvis_memories');
// proactive alerts (jarvis-alerts.sql)
export const jarvisAlertSettings = async () => rpc('fc_jarvis_alert_settings');
export const jarvisSaveAlertSettings = async ({ alerts, kinds, quietFrom, quietTo, eveningTime }) =>
  rpc('fc_jarvis_save_alert_settings', { p_alerts: alerts, p_kinds: kinds, p_quiet_from: quietFrom, p_quiet_to: quietTo, p_evening: eveningTime });
// Jarvis phase 2: the person's own Google account (Gmail read-only + Calendar)
export const googleStatus = async () => rpc('fc_google_status');
export const googleConnectStart = async () => rpc('fc_google_connect_start');
export const otterStatus = async () => rpc('fc_otter_status');
export const otterConnectStart = async () => rpc('fc_otter_connect_start');
export const otterDisconnect = async () => rpc('fc_otter_disconnect');
export const googleSetScan = async (on, email) => rpc('fc_google_set_scan', { p_on: !!on, ...(email ? { p_email: email } : {}) });
export const googleDisconnect = async (email) => rpc('fc_google_disconnect', email ? { p_email: email } : {});
export const jarvisDeleteMemory = async (id) => rpc('fc_jarvis_delete_memory', { p_id: id ?? null });
// playbooks (Jarvis's own skills) and "waiting on" (jarvis-work.sql)
export const jarvisPlaybooks = async () => rpc('fc_jarvis_playbooks');
export const jarvisDeletePlaybook = async (id) => rpc('fc_jarvis_playbook_delete', { p_id: id });
export const jarvisWaiting = async () => rpc('fc_jarvis_waiting');
export const jarvisBrief = async (conversationId) => rpc('fc_jarvis_brief', { p_conversation_id: conversationId });
export const jarvisCloseWaiting = async (id) => rpc('fc_jarvis_waiting_close', { p_id: id });
export const jarvisDeleteReminder = async (id) => rpc('fc_jarvis_delete_reminder', { p_id: id });
export const jarvisAsk = async (messageId, question) => rpc('fc_jarvis_ask', { p_message_id: messageId, p_question: question || null });
export const jarvisActionStatus = async (actionId) => rpc('fc_jarvis_action_status', { p_action_id: actionId });
export const jarvisActionLabel = async (actionId) => rpc('fc_jarvis_action_label', { p_action_id: actionId });
export const jarvisDecide = async (actionId, approve) => rpc('fc_jarvis_decide', { p_action_id: actionId, p_approve: approve });
export const jarvisUsage = async () => rpc('fc_jarvis_usage');
// ✏️ on a suggestion: tell Jarvis what else to do (goes into the Jarvis chat as your own message)
export const jarvisEmailPreview = async (actionId) => rpc('fc_jarvis_email_preview', { p_action_id: actionId });
export const jarvisEmailEdit = async (actionId, edit) => rpc('fc_jarvis_email_edit', { p_action_id: actionId, p_edit: edit });
export const jarvisEmailTextEdit = async (actionId, to, subject, body) => rpc('fc_jarvis_email_text_edit', { p_action_id: actionId, p_to: to, p_subject: subject, p_body: body });
export const mailWidget = async () => rpc('fc_mail_widget');
export const mailTrash = async (actionId) => rpc('fc_mail_trash', { p_action_id: actionId });
export const mailSnooze = async (actionId, days) => rpc('fc_mail_snooze', { p_action_id: actionId, p_days: days });
export const jarvisEmailPick = async (actionId, idx) => rpc('fc_jarvis_email_pick', { p_action_id: actionId, p_idx: idx });
export const jarvisRecapTasksSet = async (actionId, on) => rpc('fc_jarvis_recap_tasks_set', { p_action_id: actionId, p_on: on });
export const jarvisTaskSnooze = async (actionId) => rpc('fc_jarvis_task_snooze', { p_action_id: actionId });
export const jarvisNote = async (actionId, note) => rpc('fc_jarvis_note', { p_action_id: actionId, p_note: note });
// Jarvis puts [[jarvis-action:ID]] at the end of a reply that needs Approve. Split it out for display.
export const splitJarvisMarkers = (text) => {
  const actions = [], photos = [];
  const clean = String(text || '')
    .replace(/\[\[jarvis-action:([0-9a-f-]{36})\]\]/gi, (_, id) => { actions.push(id); return ''; })
    .replace(/\[\[jarvis-photo:([0-9a-f-]{36})\]\]/gi, (_, id) => { photos.push(id); return ''; }).trim();
  // a list with several Approve buttons (the email digest): keep each button under its own item
  const segments = [];
  // ...and once something is written under a button (the result of Approve), keep that text below it
  const followed = /\[\[jarvis-action:[0-9a-f-]{36}\]\]\s*[^\s[]/i.test(String(text || ''));
  if (actions.length > 1 || followed) {
    String(text || '').replace(/\[\[jarvis-photo:[0-9a-f-]{36}\]\]/gi, '').split(/(\[\[jarvis-action:[0-9a-f-]{36}\]\])/i).forEach((p) => {
      const m = p.match(/^\[\[jarvis-action:([0-9a-f-]{36})\]\]$/i);
      if (m) segments.push({ action: m[1] });
      else if (p.trim()) segments.push({ text: p.replace(/^\s*\n/, '').replace(/\s+$/, '') });
    });
  }
  return { clean, actions, photos, segments };
};
// a camera picture attached to a home alert (adults only, kept 30 days)
export const homeAlertPhoto = async (id) => {
  const { data, error } = await supabase.rpc('fc_home_alert_photo', { p_id: id });
  if (error) throw error;
  return data;
};

// Jarvis's profile picture: everyone reads it, an admin picks it (uploaded into the admin's own avatar folder)
export const jarvisGetAvatar = async () => rpc('fc_jarvis_avatar');
export const jarvisSetAvatar = async (asset) => {
  const uid = (await supabase.auth.getUser()).data.user.id;
  const url = await uploadFile('familychat-avatars', `${uid}/jarvis-${Date.now()}.jpg`, asset.uri, 'image/jpeg');
  return rpc('fc_admin_set_jarvis_avatar', { p_url: url });
};
