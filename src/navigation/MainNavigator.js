import React, { useEffect } from 'react';
import { AppState } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../contexts/ThemeContext';
import { useSocket } from '../contexts/SocketContext';
import { useChatStore } from '../store';

import ChatsScreen from '../screens/main/ChatsScreen';
import StatusScreen from '../screens/main/StatusScreen';
import CallsScreen from '../screens/main/CallsScreen';
import SettingsScreen from '../screens/profile/SettingsScreen';

import ChatScreen from '../screens/main/ChatScreen';
import ContactsScreen from '../screens/main/ContactsScreen';
import GroupInfoScreen from '../screens/chat/GroupInfoScreen';
import GroupEditScreen from '../screens/chat/GroupEditScreen';
import AddMembersScreen from '../screens/chat/AddMembersScreen';
import MediaGalleryScreen from '../screens/chat/MediaGalleryScreen';
import SearchChatScreen from '../screens/chat/SearchChatScreen';
import ProfileScreen from '../screens/profile/ProfileScreen';
import EditProfileScreen from '../screens/profile/EditProfileScreen';
import ChangePasswordScreen from '../screens/profile/ChangePasswordScreen';
import DebugLogScreen from '../screens/profile/DebugLogScreen';
import NewGroupScreen from '../screens/chat/NewGroupScreen';
import VoiceCallScreen from '../screens/calls/VoiceCallScreen';
import VideoCallScreen from '../screens/calls/VideoCallScreen';
import StatusViewerScreen from '../screens/main/StatusViewerScreen';
import StarredMessagesScreen from '../screens/profile/StarredMessagesScreen';
import AdminScreen from '../screens/admin/AdminScreen';
import ShareToChatScreen from '../screens/main/ShareToChatScreen';
import { FEATURES } from '../config';
import { getPendingShare, clearPendingShare, addShareListener } from '../native/shareIntent';
import { navigationRef } from './navigationRef';

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

function TabNavigator() {
  const { colors } = useTheme();
  const conversations = useChatStore((s) => s.conversations);
  // Muted chats don't count towards the tab badge (same rule as the app-icon badge and the desktop tray)
  const totalUnread = conversations.reduce((sum, c) => sum + (c.isMuted ? 0 : (c.unreadCount || 0)), 0);

  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarStyle: { backgroundColor: colors.tabBar, borderTopColor: colors.border },
        tabBarActiveTintColor: colors.tabBarActive,
        tabBarInactiveTintColor: colors.tabBarInactive,
        tabBarIcon: ({ focused, color, size }) => {
          const icons = {
            Chats: focused ? 'chatbubbles' : 'chatbubbles-outline',
            Status: focused ? 'ellipse' : 'ellipse-outline',
            Calls: focused ? 'call' : 'call-outline',
            Settings: focused ? 'settings' : 'settings-outline',
          };
          return <Ionicons name={icons[route.name]} size={size} color={color} />;
        },
      })}
    >
      <Tab.Screen name="Chats" component={ChatsScreen} options={{ tabBarBadge: totalUnread > 0 ? totalUnread : undefined }} />
      <Tab.Screen name="Status" component={StatusScreen} />
      {FEATURES.calls && <Tab.Screen name="Calls" component={CallsScreen} />}
      <Tab.Screen name="Settings" component={SettingsScreen} />
    </Tab.Navigator>
  );
}

export default function MainNavigator() {
  const { on, off } = useSocket();

  useEffect(() => {
    // Ignore call signals entirely while calls are disabled — otherwise someone
    // still running an older build could pop up a call screen that transmits nothing.
    if (!FEATURES.calls) return;

    const handleIncomingCall = ({ callId, callType, callerId, callerName, callerAvatar }) => {
      const screen = callType === 'video' ? 'VideoCall' : 'VoiceCall';
      navigationRef.current?.navigate(screen, {
        conversationId: callerId,
        title: callerName || 'Unknown',
        avatar: callerAvatar,
        incomingCallId: callId,
        callerId,
      });
    };
    on('incoming_call', handleIncomingCall);
    return () => off('incoming_call', handleIncomingCall);
  }, []);

  useEffect(() => {
    // clearPendingShare() is a fire-and-forget bridge call, not instant — the
    // mount check and the first AppState 'active' tick can both resolve before
    // it lands, so guard against opening the same share twice in that window.
    let handling = false;
    const openShare = (share) => {
      if (!share || handling) return;
      handling = true;
      clearPendingShare();
      // navigationRef attaches to <NavigationContainer> (see navigation/index.js)
      // and isn't ready until that container has mounted and run its first
      // layout effect — on a cold start that can trail the auth/session check,
      // so poll isReady() rather than assuming it's already true.
      const tryNavigate = (attemptsLeft) => {
        if (navigationRef.isReady()) {
          navigationRef.navigate('ShareToChat', { share });
        } else if (attemptsLeft > 0) {
          setTimeout(() => tryNavigate(attemptsLeft - 1), 300);
        }
      };
      tryNavigate(15);
      setTimeout(() => { handling = false; }, 1000);
    };

    // Cold start, or the app was resumed from background by the share itself.
    // currentActivity isn't always attached on the native side by the exact
    // moment this first runs (confirmed on-device: a slow/loaded cold start
    // can lose this race outright), so retry a couple of times rather than
    // checking only once.
    let cancelled = false;
    const checkPending = (attemptsLeft) => {
      getPendingShare().then((share) => {
        if (cancelled) return;
        if (share) return openShare(share);
        if (attemptsLeft > 0) setTimeout(() => checkPending(attemptsLeft - 1), 500);
      });
    };
    checkPending(4);

    // App was already in the foreground when the share arrived (onNewIntent).
    const sub = addShareListener(openShare);

    // Belt-and-suspenders: AppState's 'change' event only fires on a *future*
    // transition, never for the current state, so this only helps for a share
    // that arrives after the app is already running and then gets backgrounded
    // and resumed — not a substitute for checkPending above.
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') getPendingShare().then(openShare);
    });

    return () => {
      cancelled = true;
      sub.remove();
      appStateSub.remove();
    };
  }, []);

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="Tabs" component={TabNavigator} />
      <Stack.Screen name="Chat" component={ChatScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="Contacts" component={ContactsScreen} />
      <Stack.Screen name="NewGroup" component={NewGroupScreen} />
      <Stack.Screen name="GroupInfo" component={GroupInfoScreen} />
      <Stack.Screen name="GroupEdit" component={GroupEditScreen} />
      <Stack.Screen name="AddMembers" component={AddMembersScreen} />
      <Stack.Screen name="MediaGallery" component={MediaGalleryScreen} />
      <Stack.Screen name="SearchChat" component={SearchChatScreen} />
      <Stack.Screen name="Profile" component={ProfileScreen} />
      <Stack.Screen name="EditProfile" component={EditProfileScreen} />
      <Stack.Screen name="ChangePassword" component={ChangePasswordScreen} />
      <Stack.Screen name="DebugLog" component={DebugLogScreen} />
      <Stack.Screen name="VoiceCall" component={VoiceCallScreen} options={{ presentation: 'fullScreenModal' }} />
      <Stack.Screen name="VideoCall" component={VideoCallScreen} options={{ presentation: 'fullScreenModal' }} />
      <Stack.Screen name="StatusViewer" component={StatusViewerScreen} options={{ presentation: 'fullScreenModal' }} />
      <Stack.Screen name="StarredMessages" component={StarredMessagesScreen} />
      <Stack.Screen name="Admin" component={AdminScreen} />
      <Stack.Screen name="ShareToChat" component={ShareToChatScreen} options={{ presentation: 'modal' }} />
    </Stack.Navigator>
  );
}
