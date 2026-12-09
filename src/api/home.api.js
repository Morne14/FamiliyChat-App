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
