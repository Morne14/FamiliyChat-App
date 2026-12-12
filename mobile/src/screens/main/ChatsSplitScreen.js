import React, { useMemo } from 'react';
import { View } from 'react-native';
import { useTheme } from '../../contexts/ThemeContext';
import ChatsScreen from './ChatsScreen';
import ChatScreen from './ChatScreen';
import { useIsWide, useSplitChat, NoChatPicked } from '../../components/layout/Tablet';

// Chats tab. Phone: the usual list (tapping a chat opens it full screen).
// Tablet: list on the left, the open chat on the right.
export default function ChatsSplitScreen({ navigation, route }) {
  const wide = useIsWide();
  const { colors } = useTheme();
  const { open, setOpen } = useSplitChat();
  // the list's navigation, except that opening a chat fills the right-hand pane instead of a new screen
  const listNav = useMemo(() => new Proxy(navigation, {
    get: (t, k) => (k === 'navigate'
      ? (name, params) => (name === 'Chat' && params?.conversationId ? setOpen(params) : t.navigate(name, params))
      : typeof t[k] === 'function' ? t[k].bind(t) : t[k]),
  }), [navigation, setOpen]);
  if (!wide) return <ChatsScreen navigation={navigation} route={route} />;
  return (
    <View style={{ flex: 1, flexDirection: 'row', backgroundColor: colors.background }}>
      <View style={{ width: 340, borderRightWidth: 1, borderRightColor: colors.border }}>
        <ChatsScreen navigation={listNav} route={route} selectedId={open?.conversationId} />
      </View>
      <View style={{ flex: 1 }}>
        {open
          ? <ChatScreen key={open.conversationId} navigation={navigation} route={{ key: 'split-' + open.conversationId, name: 'Chat', params: open }} embedded onClose={() => setOpen(null)} />
          : <NoChatPicked />}
      </View>
    </View>
  );
}
