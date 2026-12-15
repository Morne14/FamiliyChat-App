import { logError } from '../../utils/logger';
import React, { useEffect, useCallback } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  TextInput, ActivityIndicator, Alert,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from '../../contexts/ThemeContext';
import { useSocket } from '../../contexts/SocketContext';
import { useAuth } from '../../contexts/AuthContext';
import { useChatStore } from '../../store';
import {
  getConversations, muteConversation, unmuteConversation,
  archiveConversation, unarchiveConversation, deleteConversation, blockUser,
} from '../../api/chat.api';
import Avatar from '../../components/common/Avatar';
import { formatConversationTime, getMessagePreview } from '../../utils/formatters';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { serif } from '../../theme/fonts';
import PressScale from '../../components/common/PressScale';

// selectedId: the chat open in the right-hand pane on a tablet (highlighted)
export default function ChatsScreen({ navigation, selectedId }) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const { on, off } = useSocket();
  const { conversations, setConversations, addMessage, updateConversation } = useChatStore();
  const [search, setSearch] = React.useState('');
  const [loading, setLoading] = React.useState(true);
  const [showArchived, setShowArchived] = React.useState(false);

  const loadConversations = useCallback(async () => {
    try {
      const data = await getConversations();
      setConversations(data);
    } catch (e) { logError('screens/main/ChatsScreen.js', e); }
    setLoading(false);
  }, []);

  useFocusEffect(useCallback(() => { loadConversations(); }, []));

  useEffect(() => {
    const handleNew = (msg) => {
      if (msg.senderId !== user.id) {
        // First message of a brand-new chat or group: it isn't in the list yet, so fetch the list
        const known = useChatStore.getState().conversations.some((c) => c.id === msg.conversationId);
        if (!known) { loadConversations(); return; }
        addMessage(msg.conversationId, msg);
      }
    };
    on('new_message', handleNew);
    return () => off('new_message', handleNew);
  }, []);

  const archivedCount = conversations.filter((c) => c.isArchived).length;

  const filtered = (search
    ? conversations.filter((c) => {
        const name = c.isGroup ? c.name : c.participants?.find((p) => p.userId !== user.id)?.user?.name;
        return name?.toLowerCase().includes(search.toLowerCase());
      })
    : conversations
  // Archived chats are hidden behind the "Archived" row unless it's expanded (or searching)
  ).filter((c) => (showArchived || search ? true : !c.isArchived));

  // Long-press a chat for mute / archive / delete / block
  const handleLongPress = (conv, name) => {
    const muted = !!conv.isMuted;
    const archived = !!conv.isArchived;
    const other = !conv.isGroup ? conv.participants?.find((p) => p.userId !== user.id) : null;

    const act = async (fn, optimistic) => {
      try {
        await fn();
        if (optimistic) optimistic();
      } catch (err) {
        Alert.alert('Error', err.message || 'Action failed');
      }
    };

    const options = [
      {
        text: muted ? 'Unmute notifications' : 'Mute notifications',
        onPress: () => act(
          () => (muted ? unmuteConversation(conv.id) : muteConversation(conv.id, null)),
          () => updateConversation(conv.id, { isMuted: !muted })
        ),
      },
      {
        text: archived ? 'Unarchive chat' : 'Archive chat',
        onPress: () => act(
          () => (archived ? unarchiveConversation(conv.id) : archiveConversation(conv.id)),
          () => updateConversation(conv.id, { isArchived: !archived })
        ),
      },
      {
        text: conv.isGroup ? 'Exit group' : 'Delete chat',
        style: 'destructive',
        onPress: () => Alert.alert(
          conv.isGroup ? 'Exit group' : 'Delete chat',
          conv.isGroup
            ? `Leave "${name}"? You will stop receiving its messages.`
            : `Remove "${name}" from your chats? Messages stay for others.`,
          [
          { text: 'Cancel', style: 'cancel' },
          {
            text: conv.isGroup ? 'Exit' : 'Delete', style: 'destructive',
            onPress: () => act(() => deleteConversation(conv.id), loadConversations),
          },
        ]),
      },
    ];

    if (other) {
      options.push({
        text: `Block ${other.user?.name || 'contact'}`,
        style: 'destructive',
        onPress: () => Alert.alert('Block contact', `${other.user?.name || 'This person'} will no longer be able to message you.`, [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Block', style: 'destructive',
            onPress: () => act(() => blockUser(other.userId), () =>
              Alert.alert('Blocked', `${other.user?.name || 'Contact'} has been blocked.`)),
          },
        ]),
      });
    }

    Alert.alert(name || 'Chat', null, [...options, { text: 'Cancel', style: 'cancel' }]);
  };

  const getConvDisplay = (conv) => {
    if (conv.isGroup) return { name: conv.name, avatar: conv.icon };
    const other = conv.participants?.find((p) => p.userId !== user.id);
    return { name: other?.user?.name, avatar: other?.user?.avatar };
  };

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <Text style={s.headerTitle}>Chats</Text>
        <View style={s.headerActions}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Arrange chats" onPress={() => navigation.navigate('ArrangeChats')} style={s.iconBtn}>
            <Ionicons name="swap-vertical" size={22} color={colors.text} />
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="New chat" onPress={() => navigation.navigate('Contacts')} style={s.iconBtn}>
            <Ionicons name="person-add-outline" size={22} color={colors.text} />
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="New group" onPress={() => navigation.navigate('NewGroup')} style={s.iconBtn}>
            <Ionicons name="people-outline" size={22} color={colors.text} />
          </TouchableOpacity>
        </View>
      </View>

      <View style={s.searchContainer}>
        <Ionicons name="search" size={16} color={colors.textTertiary} />
        <TextInput
          style={s.searchInput}
          value={search}
          onChangeText={setSearch}
          placeholder="Search conversations"
          placeholderTextColor={colors.textTertiary}
          color={colors.text}
        />
      </View>

      {loading && conversations.length === 0 ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />
      ) : filtered.length === 0 ? (
        <View style={s.empty}>
          <Text style={s.emptyIcon}>💬</Text>
          <Text style={s.emptyTitle}>No conversations yet</Text>
          <Text style={s.emptyDesc}>Tap the person icon to start a chat</Text>
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(item) => item.id}
          ListHeaderComponent={
            archivedCount > 0 && !search ? (
              <TouchableOpacity style={s.archivedRow} onPress={() => setShowArchived((v) => !v)}>
                <Ionicons name="archive-outline" size={20} color={colors.primary} />
                <Text style={s.archivedText}>Archived</Text>
                <Text style={s.archivedCount}>{archivedCount}</Text>
                <Ionicons name={showArchived ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textTertiary} />
              </TouchableOpacity>
            ) : null
          }
          renderItem={({ item, index }) => {
            const { name, avatar } = getConvDisplay(item);
            const preview = getMessagePreview(item.lastMessage);
            return (
              <PressScale
                style={[s.item, item.id === selectedId && { backgroundColor: colors.surface }]}
                delay={Math.min(index, 8) * 30}
                onPress={() => navigation.navigate('Chat', { conversationId: item.id, title: name })}
                onLongPress={() => handleLongPress(item, name)}
              >
                <Avatar uri={avatar} name={name} size={54} soft />
                <View style={s.itemContent}>
                  <View style={s.itemRow}>
                    <Text style={s.itemName} numberOfLines={1}>{name}</Text>
                    <Text style={s.itemTime}>{formatConversationTime(item.lastMessageAt)}</Text>
                  </View>
                  <View style={s.itemRow}>
                    <Text style={s.itemPreview} numberOfLines={1}>{preview || 'Start chatting'}</Text>
                    {item.unreadCount > 0 && (
                      <View style={[s.badge, item.isMuted && { backgroundColor: colors.textTertiary }]}>
                        <Text style={s.badgeText}>{item.unreadCount > 99 ? '99+' : item.unreadCount}</Text>
                      </View>
                    )}
                    {item.isMuted && <Ionicons name="volume-mute" size={14} color={colors.textTertiary} />}
                  </View>
                </View>
              </PressScale>
            );
          }}
          contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 24 }}
        />
      )}
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: {
    flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingTop: 14, paddingBottom: 6,
  },
  headerTitle: { fontSize: 38, color: c.text, fontFamily: serif, letterSpacing: -0.6, lineHeight: 42 },
  headerActions: { flexDirection: 'row', gap: 8, marginBottom: 4 },
  iconBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, alignItems: 'center', justifyContent: 'center' },
  searchContainer: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    marginHorizontal: 16, marginTop: 10, marginBottom: 10, paddingHorizontal: 14, paddingVertical: 10,
    backgroundColor: c.searchBg, borderRadius: 16, borderWidth: 1, borderColor: c.border,
  },
  searchInput: { flex: 1, fontSize: 15 },
  item: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 11, gap: 14, borderRadius: 20 },
  itemContent: { flex: 1 },
  itemRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  itemName: { fontSize: 16.5, fontWeight: '500', color: c.text, flex: 1 },
  itemTime: { fontSize: 12, color: c.textTertiary, marginLeft: 8 },
  itemPreview: { fontSize: 14, color: c.textSecondary, flex: 1, marginTop: 2 },
  separator: { height: 0 },
  archivedRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 16, paddingVertical: 14,
    borderBottomWidth: 1, borderBottomColor: c.border,
  },
  archivedText: { flex: 1, fontSize: 15, color: c.text },
  archivedCount: { fontSize: 13, fontWeight: '600', color: c.textSecondary },
  badge: {
    backgroundColor: c.accent, borderRadius: 11, minWidth: 22,
    height: 22, marginLeft: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5,
  },
  badgeText: { color: '#14110D', fontSize: 11.5, fontWeight: '700' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 80 },
  emptyIcon: { fontSize: 64, marginBottom: 16 },
  emptyTitle: { fontSize: 18, fontWeight: '600', color: c.text, marginBottom: 8 },
  emptyDesc: { fontSize: 14, color: c.textSecondary },
});
