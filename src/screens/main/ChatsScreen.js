import React, { useEffect, useCallback } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  SafeAreaView, TextInput, ActivityIndicator,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from '../../contexts/ThemeContext';
import { useSocket } from '../../contexts/SocketContext';
import { useAuth } from '../../contexts/AuthContext';
import { useChatStore } from '../../store';
import { getConversations } from '../../api/chat.api';
import Avatar from '../../components/common/Avatar';
import { formatConversationTime, getMessagePreview } from '../../utils/formatters';
import { Ionicons } from '@expo/vector-icons';

export default function ChatsScreen({ navigation }) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const { on, off } = useSocket();
  const { conversations, setConversations, addMessage, updateConversation } = useChatStore();
  const [search, setSearch] = React.useState('');
  const [loading, setLoading] = React.useState(true);

  const loadConversations = useCallback(async () => {
    try {
      const data = await getConversations();
      setConversations(data);
    } catch {}
    setLoading(false);
  }, []);

  useFocusEffect(useCallback(() => { loadConversations(); }, []));

  useEffect(() => {
    const handleNew = (msg) => {
      if (msg.senderId !== user.id) {
        addMessage(msg.conversationId, msg);
      }
    };
    on('new_message', handleNew);
    return () => off('new_message', handleNew);
  }, []);

  const filtered = search
    ? conversations.filter((c) => {
        const name = c.isGroup ? c.name : c.participants?.find((p) => p.userId !== user.id)?.user?.name;
        return name?.toLowerCase().includes(search.toLowerCase());
      })
    : conversations;

  const getConvDisplay = (conv) => {
    if (conv.isGroup) return { name: conv.name, avatar: conv.icon };
    const other = conv.participants?.find((p) => p.userId !== user.id);
    return { name: other?.user?.name, avatar: other?.user?.avatar };
  };

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <Text style={s.headerTitle}>FamilyChat</Text>
        <View style={s.headerActions}>
          <TouchableOpacity onPress={() => navigation.navigate('Contacts')} style={s.iconBtn}>
            <Ionicons name="person-add-outline" size={22} color={colors.headerText} />
          </TouchableOpacity>
          <TouchableOpacity onPress={() => navigation.navigate('NewGroup')} style={s.iconBtn}>
            <Ionicons name="people-outline" size={22} color={colors.headerText} />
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

      {loading ? (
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
          renderItem={({ item }) => {
            const { name, avatar } = getConvDisplay(item);
            const preview = getMessagePreview(item.lastMessage);
            return (
              <TouchableOpacity
                style={s.item}
                onPress={() => navigation.navigate('Chat', { conversationId: item.id, title: name })}
              >
                <Avatar uri={avatar} name={name} size={52} />
                <View style={s.itemContent}>
                  <View style={s.itemRow}>
                    <Text style={s.itemName} numberOfLines={1}>{name}</Text>
                    <Text style={s.itemTime}>{formatConversationTime(item.lastMessageAt)}</Text>
                  </View>
                  <View style={s.itemRow}>
                    <Text style={s.itemPreview} numberOfLines={1}>{preview || 'Start chatting'}</Text>
                    {item.unreadCount > 0 && (
                      <View style={s.badge}>
                        <Text style={s.badgeText}>{item.unreadCount > 99 ? '99+' : item.unreadCount}</Text>
                      </View>
                    )}
                    {item.isMuted && <Ionicons name="volume-mute" size={14} color={colors.textTertiary} />}
                  </View>
                </View>
              </TouchableOpacity>
            );
          }}
          ItemSeparatorComponent={() => <View style={s.separator} />}
        />
      )}
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: {
    backgroundColor: c.headerBg,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 12,
  },
  headerTitle: { fontSize: 20, fontWeight: '700', color: c.headerText },
  headerActions: { flexDirection: 'row', gap: 4 },
  iconBtn: { padding: 8 },
  searchContainer: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    margin: 12, paddingHorizontal: 12, paddingVertical: 8,
    backgroundColor: c.searchBg, borderRadius: 12,
  },
  searchInput: { flex: 1, fontSize: 15 },
  item: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, gap: 12 },
  itemContent: { flex: 1 },
  itemRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  itemName: { fontSize: 16, fontWeight: '600', color: c.text, flex: 1 },
  itemTime: { fontSize: 12, color: c.textTertiary, marginLeft: 8 },
  itemPreview: { fontSize: 14, color: c.textSecondary, flex: 1 },
  separator: { height: 1, backgroundColor: c.border, marginLeft: 80 },
  badge: {
    backgroundColor: c.accent, borderRadius: 12, minWidth: 22,
    height: 22, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5,
  },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 80 },
  emptyIcon: { fontSize: 64, marginBottom: 16 },
  emptyTitle: { fontSize: 18, fontWeight: '600', color: c.text, marginBottom: 8 },
  emptyDesc: { fontSize: 14, color: c.textSecondary },
});
