import { Alert } from 'react-native';
import * as Updates from 'expo-updates';
import { logError } from './logger';

// Over-the-air updates: the app checks for newer code when it opens, downloads it in the background, and offers a
// restart. No APK or reinstall needed for changes to the app's own code (a native change still needs a new APK).
let checking = false;

export const updatesAvailableInThisBuild = () => !__DEV__ && Updates.isEnabled;

export const describeCurrentVersion = () => {
  if (!updatesAvailableInThisBuild()) return 'Updates are off in this build';
  return Updates.isEmbeddedLaunch ? 'Original install' : `Update ${(Updates.updateId || '').slice(0, 8)}`;
};

/** manual=true (the Settings button) always answers; the automatic check only speaks up when an update is ready. */
export const checkForAppUpdate = async ({ manual = false } = {}) => {
  if (checking) return;
  if (!updatesAvailableInThisBuild()) {
    if (manual) Alert.alert('Updates', 'This build can’t download updates.');
    return;
  }
  checking = true;
  try {
    const check = await Updates.checkForUpdateAsync();
    if (!check.isAvailable) {
      if (manual) Alert.alert('You’re up to date', describeCurrentVersion());
      return;
    }
    const fetched = await Updates.fetchUpdateAsync();
    if (!fetched.isNew) {
      if (manual) Alert.alert('You’re up to date', describeCurrentVersion());
      return;
    }
    Alert.alert('Update ready', 'A new version of FamilyChat has been downloaded. Restart now to use it?', [
      { text: 'Later', style: 'cancel' },
      { text: 'Restart now', onPress: () => { Updates.reloadAsync().catch((e) => logError('utils/appUpdates.js', e)); } },
    ], { cancelable: true });
  } catch (e) {
    logError('utils/appUpdates.js', e);
    if (manual) Alert.alert('Couldn’t check for updates', e?.message || 'Check your connection and try again.');
  } finally {
    checking = false;
  }
};
