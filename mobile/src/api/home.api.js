import { supabase } from '../lib/supabase';

// Home: alarm, cameras, climate, lights. Adults only (enforced on the server).
const rpc = async (fn, params = {}) => {
  const { data, error } = await supabase.rpc(fn, params);
  if (error) throw error;
  return data;
};

export const homeOverview = () => rpc('fc_home_overview');
// returns {id,status} or {error} (wrong PIN, hub offline…)
export const homeCommand = (deviceId, action, params = {}, pin = null) =>
  rpc('fc_home_command', { p_device: deviceId, p_action: action, p_params: params, p_pin: pin });
export const homeSetPin = (oldPin, newPin) => rpc('fc_home_set_pin', { p_old: oldPin || null, p_new: newPin });
export const homeRequestSnapshot = (cameraId) => rpc('fc_home_request_snapshot', { p_camera: cameraId });
export const homeSnapshot = (cameraId) => rpc('fc_home_snapshot', { p_camera: cameraId });
export const homeCreateHub = (name) => rpc('fc_home_create_hub', { p_name: name });
export const homeDeleteHub = (hubId) => rpc('fc_home_delete_hub', { p_hub: hubId });
export const homeUpdateDevice = (id, name, room, hidden) => rpc('fc_home_update_device', { p_device: id, p_name: name, p_room: room, p_hidden: hidden });
export const homeCommandResult = (id) => rpc('fc_home_command_result', { p_command: id });

// Scenes and schedules (they can never disarm or unlock: the server refuses)
export const homeAutomations = () => rpc('fc_home_automations');
export const homeSaveScene = (id, name, icon, actions) => rpc('fc_home_save_scene', { p_id: id || null, p_name: name, p_icon: icon, p_actions: actions });
export const homeDeleteScene = (id) => rpc('fc_home_delete_scene', { p_id: id });
export const homeRunScene = (id) => rpc('fc_home_run_scene', { p_id: id });
export const homeSaveSchedule = (s) => rpc('fc_home_save_schedule', {
  p_id: s.id || null, p_name: s.name, p_scene: s.sceneId || null, p_actions: s.sceneId ? [] : s.actions,
  p_at_kind: s.atKind, p_at_time: s.atKind === 'time' ? s.atTime : null, p_offset: s.atKind === 'time' ? 0 : s.offsetMin, p_days: s.days, p_enabled: s.enabled ?? true,
});
export const homeToggleSchedule = (id, enabled) => rpc('fc_home_toggle_schedule', { p_id: id, p_enabled: enabled });
export const homeDeleteSchedule = (id) => rpc('fc_home_delete_schedule', { p_id: id });
// nightly "alarm still off" reminder: 'HH:MM' or null (off). Only the owner can change it.
export const homeArmReminderTime = () => rpc('fc_home_arm_reminder_time');
export const homeSetArmReminder = (time) => rpc('fc_home_set_arm_reminder', { p_time: time || '' });
export const homeAlertPrefs = () => rpc('fc_home_alert_prefs');
export const homeSetAlertPrefs = (p) => rpc('fc_home_set_alert_prefs', {
  p_photo: p.photo, p_hub: p.hub, p_reminder: p.reminder, p_quiet_start: p.quietStart || '', p_quiet_end: p.quietEnd || '',
});
export const homeHistory = (f = {}) => rpc('fc_home_history', {
  p_before: f.before ?? null, p_group: f.group ?? null, p_device: f.device ?? null, p_user: f.user ?? null, p_day: f.day ?? null, p_search: f.search ?? null, p_limit: 50,
});
