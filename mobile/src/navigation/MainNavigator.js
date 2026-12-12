import React, { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../contexts/ThemeContext';
import { useSocket } from '../contexts/SocketContext';
import { useChatStore } from '../store';
import { useAuth } from '../contexts/AuthContext';
import { sendOptimistic } from '../utils/outbox';
import { logError } from '../utils/logger';

import ChatsSplitScreen from '../screens/main/ChatsSplitScreen';
import { withMaxWidth } from '../components/layout/Tablet';
import BoardsScreen from '../screens/boards/BoardsScreen';
import BoardScreen from '../screens/boards/BoardScreen';
import AchievedScreen from '../screens/boards/AchievedScreen';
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
import BotsScreen from '../screens/admin/BotsScreen';
import JarvisScreen from '../screens/profile/JarvisScreen';
import HomeScreen from '../screens/main/HomeScreen';
import CyncTestScreen from '../screens/main/CyncTestScreen';
import HomeAutomationScreen from '../screens/main/HomeAutomationScreen';
import HomeHistoryScreen from '../screens/main/HomeHistoryScreen';
import CookbookScreen from '../screens/main/CookbookScreen';
import RecipeScreen from '../screens/main/RecipeScreen';
import RecipeImportScreen from '../screens/main/RecipeImportScreen';
import ArrangeChatsScreen from '../screens/main/ArrangeChatsScreen';
import PlannerScreen from '../screens/main/PlannerScreen';
import MoneyScreen from '../screens/main/MoneyScreen';
import EventEditScreen from '../screens/planner/EventEditScreen';
import { syncTimeZone } from '../api/chat.api';
import TaskAddScreen from '../screens/planner/TaskAddScreen';
import TaskListScreen from '../screens/planner/TaskListScreen';
import ShareToChatScreen from '../screens/main/ShareToChatScreen';
import { FEATURES, boardsOn } from '../config';
import { getPendingShare, clearPendingShare, addShareListener } from '../native/shareIntent';
import { navigationRef } from './navigationRef';

const SHARE_EXT_MIME = {
  gif: 'image/gif', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
};

// tablets: keep screens to a readable width (phones unchanged)
const W = { BoardsScreen: withMaxWidth(BoardsScreen, 1000), AchievedScreen: withMaxWidth(AchievedScreen, 1000), PlannerScreen: withMaxWidth(PlannerScreen), CookbookScreen: withMaxWidth(CookbookScreen), MoneyScreen: withMaxWidth(MoneyScreen), HomeScreen: withMaxWidth(HomeScreen), StatusScreen: withMaxWidth(StatusScreen), CallsScreen: withMaxWidth(CallsScreen), SettingsScreen: withMaxWidth(SettingsScreen), RecipeScreen: withMaxWidth(RecipeScreen), RecipeImportScreen: withMaxWidth(RecipeImportScreen), ContactsScreen: withMaxWidth(ContactsScreen), NewGroupScreen: withMaxWidth(NewGroupScreen), GroupInfoScreen: withMaxWidth(GroupInfoScreen), GroupEditScreen: withMaxWidth(GroupEditScreen), AddMembersScreen: withMaxWidth(AddMembersScreen), SearchChatScreen: withMaxWidth(SearchChatScreen), ProfileScreen: withMaxWidth(ProfileScreen), EditProfileScreen: withMaxWidth(EditProfileScreen), ChangePasswordScreen: withMaxWidth(ChangePasswordScreen), DebugLogScreen: withMaxWidth(DebugLogScreen), StarredMessagesScreen: withMaxWidth(StarredMessagesScreen), BotsScreen: withMaxWidth(BotsScreen), JarvisScreen: withMaxWidth(JarvisScreen), CyncTestScreen: withMaxWidth(CyncTestScreen), HomeAutomationScreen: withMaxWidth(HomeAutomationScreen), HomeHistoryScreen: withMaxWidth(HomeHistoryScreen), ArrangeChatsScreen: withMaxWidth(ArrangeChatsScreen), EventEditScreen: withMaxWidth(EventEditScreen), TaskListScreen: withMaxWidth(TaskListScreen), TaskAddScreen: withMaxWidth(TaskAddScreen), AdminScreen: withMaxWidth(AdminScreen), ShareToChatScreen: withMaxWidth(ShareToChatScreen) };

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

function TabNavigator() {
  const { colors } = useTheme();
  const { user } = useAuth();
  useEffect(() => { syncTimeZone(); }, []);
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
            Planner: focused ? 'calendar' : 'calendar-outline',
            Boards: focused ? 'images' : 'images-outline',
            Money: focused ? 'wallet' : 'wallet-outline',
            Cookbook: focused ? 'restaurant' : 'restaurant-outline',
            Home: focused ? 'shield-checkmark' : 'shield-checkmark-outline',
            Calls: focused ? 'call' : 'call-outline',
            Settings: focused ? 'settings' : 'settings-outline',
          };
          return <Ionicons name={icons[route.name]} size={size} color={color} />;
        },
      })}
    >
      <Tab.Screen name="Chats" component={ChatsSplitScreen} options={{ tabBarBadge: totalUnread > 0 ? totalUnread : undefined }} />
      <Tab.Screen name="Planner" component={W.PlannerScreen} />
      {boardsOn(user) && <Tab.Screen name="Boards" component={W.BoardsScreen} />}
      <Tab.Screen name="Cookbook" component={W.CookbookScreen} />
      <Tab.Screen name="Money" component={W.MoneyScreen} />
      {/* alarm, cameras, smart home: adults only (the server refuses children too) */}
      {user && !user.isChild && <Tab.Screen name="Home" component={W.HomeScreen} />}
      <Tab.Screen name="Status" component={W.StatusScreen} />
      {FEATURES.calls && <Tab.Screen name="Calls" component={W.CallsScreen} />}
      <Tab.Screen name="Settings" component={W.SettingsScreen} />
    </Tab.Navigator>
  );
}

export default function MainNavigator() {
  const { on, off, broadcastToConversation } = useSocket();
  const { user } = useAuth();

  // A GIF / photo / video picked from the keyboard arrives as a "share". If you're already inside a chat with the app
  // in front of you, it should simply go into THAT chat, not open the "share to…" chooser. (A share from another app
  // can't happen while FamilyChat is the app in front, so those still ask where to send it.)
  const sendIntoOpenChat = (share) => {
    const conversationId = useChatStore.getState().activeConversationId;
    const uris = share?.uris || [];
    if (!conversationId || !user || uris.length === 0) return false;
    const items = uris.map((uri) => {
      const ext = uri.split('?')[0].split('.').pop()?.toLowerCase();
      const t = share.type || '';
      const mime = t && !t.includes('*') ? t : SHARE_EXT_MIME[ext];
      return { uri, mime };
    });
    // only media we can identify for sure (so a GIF is never mistaken for a still image); anything else uses the chooser
    if (items.some((i) => !i.mime || !/^(image|video)\//.test(i.mime))) return false;
    items.forEach((i, idx) => {
      sendOptimistic(conversationId, {
        type: i.mime.startsWith('video/') ? 'VIDEO' : 'IMAGE',
        content: idx === 0 && share.text && !/^https?:\/\//i.test(share.text.trim()) ? share.text : null,
        media: { uri: i.uri, mimeType: i.mime, name: `shared.${i.mime.split('/')[1].replace('quicktime', 'mov')}` },
      }, { user, broadcast: broadcastToConversation });
    });
    return true;
  };
  const sendRef = useRef(sendIntoOpenChat);
  sendRef.current = sendIntoOpenChat;
  // When Android hands the app a shared item it briefly pauses/resumes it, so "is the app in front right now?" can read
  // false even though you were looking at it a moment ago. Remember when it last left the front instead.
  const fg = useRef({ leftAt: 0 });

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
    const openShare = (share, live = false) => {
      if (!share || handling) return;
      handling = true;
      clearPendingShare();
      const wasInFront = AppState.currentState === 'active' || Date.now() - fg.current.leftAt < 2500;
      const openChat = useChatStore.getState().activeConversationId;
      logError('share-decision', new Error(`live=${live} state=${AppState.currentState} wasInFront=${wasInFront} openChat=${openChat} type=${share.type} uris=${(share.uris || []).length}`));
      if (live && wasInFront && sendRef.current(share)) {
        setTimeout(() => { handling = false; }, 1000);
        return;
      }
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
    const sub = addShareListener((share) => openShare(share, true));

    // Belt-and-suspenders: AppState's 'change' event only fires on a *future*
    // transition, never for the current state, so this only helps for a share
    // that arrives after the app is already running and then gets backgrounded
    // and resumed — not a substitute for checkPending above.
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') fg.current.leftAt = Date.now();
      if (state === 'active') getPendingShare().then((share) => openShare(share, false));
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
      <Stack.Screen name="Board" component={BoardScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="Achieved" component={W.AchievedScreen} />
      <Stack.Screen name="Recipe" component={W.RecipeScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="RecipeImport" component={W.RecipeImportScreen} />
      <Stack.Screen name="Contacts" component={W.ContactsScreen} />
      <Stack.Screen name="NewGroup" component={W.NewGroupScreen} />
      <Stack.Screen name="GroupInfo" component={W.GroupInfoScreen} />
      <Stack.Screen name="GroupEdit" component={W.GroupEditScreen} />
      <Stack.Screen name="AddMembers" component={W.AddMembersScreen} />
      <Stack.Screen name="MediaGallery" component={MediaGalleryScreen} />
      <Stack.Screen name="SearchChat" component={W.SearchChatScreen} />
      <Stack.Screen name="Profile" component={W.ProfileScreen} />
      <Stack.Screen name="EditProfile" component={W.EditProfileScreen} />
      <Stack.Screen name="ChangePassword" component={W.ChangePasswordScreen} />
      <Stack.Screen name="DebugLog" component={W.DebugLogScreen} />
      <Stack.Screen name="VoiceCall" component={VoiceCallScreen} options={{ presentation: 'fullScreenModal' }} />
      <Stack.Screen name="VideoCall" component={VideoCallScreen} options={{ presentation: 'fullScreenModal' }} />
      <Stack.Screen name="StatusViewer" component={StatusViewerScreen} options={{ presentation: 'fullScreenModal' }} />
      <Stack.Screen name="StarredMessages" component={W.StarredMessagesScreen} />
      <Stack.Screen name="Bots" component={W.BotsScreen} />
      <Stack.Screen name="Jarvis" component={W.JarvisScreen} />
      <Stack.Screen name="CyncTest" component={W.CyncTestScreen} />
      <Stack.Screen name="HomeAutomation" component={W.HomeAutomationScreen} />
      <Stack.Screen name="HomeHistory" component={W.HomeHistoryScreen} />
      <Stack.Screen name="ArrangeChats" component={W.ArrangeChatsScreen} />
      <Stack.Screen name="EventEdit" component={W.EventEditScreen} />
      <Stack.Screen name="TaskList" component={W.TaskListScreen} />
      <Stack.Screen name="TaskAdd" component={W.TaskAddScreen} />
      <Stack.Screen name="Admin" component={W.AdminScreen} />
      <Stack.Screen name="ShareToChat" component={W.ShareToChatScreen} options={{ presentation: 'modal' }} />
    </Stack.Navigator>
  );
}
