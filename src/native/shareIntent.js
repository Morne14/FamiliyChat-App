import { NativeModules, NativeEventEmitter, Platform } from 'react-native';
import { logError } from '../utils/logger';

const { ShareIntentModule } = NativeModules;

// Android only — there's no iOS build of this app (see android/ native module).
// Mirrors the shape the native side emits: { action, type, text?, uris: string[] }
const emitter = ShareIntentModule ? new NativeEventEmitter(ShareIntentModule) : null;

export const getPendingShare = async () => {
  if (Platform.OS !== 'android' || !ShareIntentModule) return null;
  try {
    return await ShareIntentModule.getPendingShare();
  } catch (e) {
    logError('native/shareIntent.js', e);
    return null;
  }
};

export const clearPendingShare = () => {
  if (Platform.OS !== 'android' || !ShareIntentModule) return;
  ShareIntentModule.clearShare();
};

// Fires while the app is already running and receives a new share (the app
// uses launchMode="singleTask", so this is the "warm" path; cold start / resume
// is covered by getPendingShare above).
export const addShareListener = (handler) => {
  if (!emitter) return { remove() {} };
  return emitter.addListener('onShareIntent', handler);
};
