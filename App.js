import 'react-native-url-polyfill/auto';
import 'react-native-gesture-handler';
import React, { useEffect } from 'react';
import { View, Text, ScrollView } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import * as Notifications from 'expo-notifications';
import * as Linking from 'expo-linking';
import { AuthProvider } from './src/contexts/AuthContext';
import { SocketProvider } from './src/contexts/SocketContext';
import { ThemeProvider } from './src/contexts/ThemeContext';
import RootNavigator from './src/navigation';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

const linking = {
  prefixes: [Linking.createURL('/'), 'familychat://'],
  config: { screens: { ResetPassword: 'reset-password' } },
};

// Catch any JS errors that occur before React renders
let _preRenderError = null;
if (global.ErrorUtils) {
  const originalHandler = global.ErrorUtils.getGlobalHandler();
  global.ErrorUtils.setGlobalHandler((error, isFatal) => {
    if (!_preRenderError) _preRenderError = error;
    originalHandler(error, isFatal);
  });
}

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: _preRenderError };
  }
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (this.state.error) {
      const msg = String(this.state.error?.message || this.state.error);
      const stack = String(this.state.error?.stack || '').substring(0, 800);
      return (
        <ScrollView style={{ flex: 1, backgroundColor: '#1a1a1a', padding: 20 }}
          contentContainerStyle={{ paddingTop: 60 }}>
          <Text style={{ color: '#ff5555', fontSize: 16, fontWeight: 'bold', marginBottom: 10 }}>
            ⚠ App Error
          </Text>
          <Text style={{ color: '#ffcc00', fontSize: 13, marginBottom: 8 }}>{msg}</Text>
          <Text style={{ color: '#aaa', fontSize: 11, fontFamily: 'monospace' }}>{stack}</Text>
        </ScrollView>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener(() => {});
    return () => sub.remove();
  }, []);

  return (
    <ErrorBoundary>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <ThemeProvider>
          <AuthProvider>
            <SocketProvider>
              <RootNavigator />
            </SocketProvider>
          </AuthProvider>
        </ThemeProvider>
      </GestureHandlerRootView>
    </ErrorBoundary>
  );
}
