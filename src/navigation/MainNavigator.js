import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../contexts/ThemeContext';
import { useChatStore } from '../store';

import ChatsScreen from '../screens/main/ChatsScreen';
import StatusScreen from '../screens/main/StatusScreen';
import CallsScreen from '../screens/main/CallsScreen';
import SettingsScreen from '../screens/profile/SettingsScreen';

import ChatScreen from '../screens/main/ChatScreen';
import ContactsScreen from '../screens/main/ContactsScreen';
import GroupInfoScreen from '../screens/chat/GroupInfoScreen';
import MediaGalleryScreen from '../screens/chat/MediaGalleryScreen';
import SearchChatScreen from '../screens/chat/SearchChatScreen';
import ProfileScreen from '../screens/profile/ProfileScreen';
import EditProfileScreen from '../screens/profile/EditProfileScreen';
import NewGroupScreen from '../screens/chat/NewGroupScreen';
import VoiceCallScreen from '../screens/calls/VoiceCallScreen';
import VideoCallScreen from '../screens/calls/VideoCallScreen';
import StatusViewerScreen from '../screens/main/StatusViewerScreen';
import StarredMessagesScreen from '../screens/profile/StarredMessagesScreen';
import AdminScreen from '../screens/admin/AdminScreen';

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

function TabNavigator() {
  const { colors } = useTheme();
  const conversations = useChatStore((s) => s.conversations);
  const totalUnread = conversations.reduce((sum, c) => sum + (c.unreadCount || 0), 0);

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
      <Tab.Screen name="Calls" component={CallsScreen} />
      <Tab.Screen name="Settings" component={SettingsScreen} />
    </Tab.Navigator>
  );
}

export default function MainNavigator() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="Tabs" component={TabNavigator} />
      <Stack.Screen name="Chat" component={ChatScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="Contacts" component={ContactsScreen} />
      <Stack.Screen name="NewGroup" component={NewGroupScreen} />
      <Stack.Screen name="GroupInfo" component={GroupInfoScreen} />
      <Stack.Screen name="MediaGallery" component={MediaGalleryScreen} />
      <Stack.Screen name="SearchChat" component={SearchChatScreen} />
      <Stack.Screen name="Profile" component={ProfileScreen} />
      <Stack.Screen name="EditProfile" component={EditProfileScreen} />
      <Stack.Screen name="VoiceCall" component={VoiceCallScreen} options={{ presentation: 'fullScreenModal' }} />
      <Stack.Screen name="VideoCall" component={VideoCallScreen} options={{ presentation: 'fullScreenModal' }} />
      <Stack.Screen name="StatusViewer" component={StatusViewerScreen} options={{ presentation: 'fullScreenModal' }} />
      <Stack.Screen name="StarredMessages" component={StarredMessagesScreen} />
      <Stack.Screen name="Admin" component={AdminScreen} />
    </Stack.Navigator>
  );
}
