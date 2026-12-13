import 'react-native-gesture-handler';
import { syncGoogleReminders } from './src/utils/googleReminders';
import { syncTaskReminders } from './src/utils/taskReminders';
import React, { useEffect } from 'react';
import { Platform, AppState } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as Notifications from 'expo-notifications';
import { useFonts } from 'expo-font';

import { ThemeProvider, useTheme } from './src/contexts/ThemeContext';
import { ErrorReporting, CrashBoundary } from './src/components/common/ErrorSafety';
import ChristmasLayer from './src/components/common/ChristmasLayer';
import { AuthProvider } from './src/contexts/AuthContext';
import { SocketProvider } from './src/contexts/SocketContext';
import RootNavigator from './src/navigation';
import { navigationRef } from './src/navigation/navigationRef';
import { initLogger, logError } from './src/utils/logger';
import { checkForAppUpdate } from './src/utils/appUpdates';
import { useChatStore } from './src/store';

// Required: tells Expo how to handle notifications when app is in FOREGROUND.
// Without this, notification banners never appear. This callback only fires
// while the app is actually in the foreground (background/killed delivery is
// handled entirely by the OS, no JS involved) — which is exactly when we can
// tell whether the user is already looking at the conversation the push is
// for, so this is also where WhatsApp-style suppression belongs: don't pop a
// banner/sound for a message already on screen, but still let the badge and
// the realtime channel update normally.
Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const pushedConversationId = notification.request.content.data?.conversationId;
    const viewingSameConversation = pushedConversationId
      && pushedConversationId === useChatStore.getState().activeConversationId;

    return {
      shouldShowAlert: !viewingSameConversation,
      shouldPlaySound: !viewingSameConversation,
      shouldSetBadge: true,
    };
  },
});

// Every message push includes data.conversationId (see push-trigger.sql) —
// jumps straight to that chat instead of just opening the app to wherever it
// last was, same as tapping a WhatsApp push.
const openConversationFromNotification = (response) => {
  const data = response?.notification?.request?.content?.data;
  // an event reminder opens the Planner instead of a chat
  if (data?.type === 'reminder' || data?.type === 'google-reminder' || data?.type === 'task-reminder') {
    const goPlanner = (attemptsLeft) => {
      if (navigationRef.isReady()) navigationRef.navigate('Tabs', { screen: 'Planner' });
      else if (attemptsLeft > 0) setTimeout(() => goPlanner(attemptsLeft - 1), 300);
    };
    goPlanner(15);
    return;
  }
  if (!data?.conversationId) return;
  const title = response.notification.request.content.title || '';
  // RootNavigator hasn't necessarily finished its auth check and mounted
  // NavigationContainer yet (same race as the share-intent flow) — poll
  // isReady() instead of assuming the ref is already live.
  const tryNavigate = (attemptsLeft) => {
    if (navigationRef.isReady()) {
      navigationRef.navigate('Chat', { conversationId: data.conversationId, title });
    } else if (attemptsLeft > 0) {
      setTimeout(() => tryNavigate(attemptsLeft - 1), 300);
    }
  };
  tryNavigate(15);
};

// Status-bar icons must contrast with the area behind them, which is the screen background: light icons on dark
// themes, dark icons on light themes.
function ThemedStatusBar() {
  const { isDark } = useTheme();
  return <StatusBar style={isDark ? 'light' : 'dark'} />;
}

export default function App() {
  useFonts({ InstrumentSerif: require('./assets/fonts/InstrumentSerif-Regular.ttf') });
  useEffect(() => {
    // Capture errors on-device so they can be read from Settings → Debug Log
    initLogger();

    // Over-the-air updates: look for a newer version now, and again whenever the app comes back after 10+ minutes away
    let lastCheck = Date.now();
    setTimeout(() => checkForAppUpdate(), 4000);
    setTimeout(() => { syncGoogleReminders(); syncTaskReminders(); }, 8000);
    const updateSub = AppState.addEventListener('change', (st) => {
      if (st === 'active' && Date.now() - lastCheck > 10 * 60 * 1000) { lastCheck = Date.now(); checkForAppUpdate(); }
      if (st === 'active') { syncGoogleReminders(); syncTaskReminders(); }
    });

    // Create Android notification channel (required for Android 8+)
    if (Platform.OS === 'android') {
      Notifications.setNotificationChannelAsync('default', {
        name: 'FamilyChat Messages',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#25D366',
        sound: 'default',
      });
    }

    // Tapped a notification while the app process was already alive
    // (foreground or backgrounded).
    const sub = Notifications.addNotificationResponseReceivedListener(openConversationFromNotification);

    // Tapping a notification is what launched the app (cold start) — the
    // response that caused the launch isn't delivered to the listener above,
    // it has to be asked for explicitly.
    Notifications.getLastNotificationResponseAsync()
      .then((response) => { if (response) openConversationFromNotification(response); })
      .catch((e) => logError('App.js', e));

    return () => { sub.remove(); updateSub.remove(); };
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <AuthProvider>
            <SocketProvider>
              <CrashBoundary>
                <RootNavigator />
              </CrashBoundary>
              <ChristmasLayer />
              <ErrorReporting />
              <ThemedStatusBar />
            </SocketProvider>
          </AuthProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
