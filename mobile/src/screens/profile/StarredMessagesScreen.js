import React, { useState, useEffect } from 'react';
import {
  View, Text, FlatList, StyleSheet, TouchableOpacity, ActivityIndicator, Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { getStarredMessages } from '../../api/user.api';
import { unstarMessage } from '../../api/chat.api';
import { useAuth } from '../../contexts/AuthContext';
import { useChatStore } from '../../store';
import { getMessagePreview } from '../../utils/formatters';
import { logError } from '../../utils/logger';
import { formatMessageTime } from '../../utils/formatters';
import Avatar from '../../components/common/Avatar';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function StarredMessagesScreen({ navigation }) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const conversations = useChatStore((st) => st.conversations);
  const [starred, setStarred] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getStarredMessages()
      .then((r) => setStarred(Array.isArray(r) ? r : []))
      .catch((e) => logError('screens/profile/StarredMessagesScreen.js', e))
      .finally(() => setLoading(false));
  }, []);

  // fc_get_starred_messages returns flat rows (no nested message/conversation) — the old render code read
  // item.message.* and crashed the whole screen as soon as anything was starred.
  const chatInfo = (item) => {
    const cv = conversations.find((c) => c.id === item.conversationId);
    if (!cv) return { title: item.sender?.name || 'Chat', label: 'Chat' };
    if (cv.isGroup) return { title: cv.name, label: `in ${cv.name}` };
    const other = cv.participants?.find((p) => p.userId !== user?.id)?.user;
    return { title: other?.name || item.sender?.name || 'Chat', label: 'Direct message' };
  };

  const unstar = async (item) => {
    try {
      await unstarMessage(item.id);
      setStarred((list) => list.filter((x) => x.id !== item.id));
    } catch (e) {
      logError('screens/profile/StarredMessagesScreen.js', e);
      Alert.alert('Couldn’t remove star', e.message || 'Please try again.');
    }
  };

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color={colors.headerText} />
        </TouchableOpacity>
        <Text style={s.headerTitle}>Starred Messages</Text>
        <View style={{ width: 40 }} />
      </View>

      {loading ? (
        <ActivityIndicator style={{ flex: 1 }} color={colors.primary} />
      ) : starred.length === 0 ? (
        <View style={s.empty}>
          <Ionicons name="star-outline" size={64} color={colors.border} />
          <Text style={s.emptyTitle}>No starred messages</Text>
          <Text style={s.emptyDesc}>Long-press any message and tap Star to save it here</Text>
        </View>
      ) : (
        <FlatList
          data={starred}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => {
            const info = chatInfo(item);
            return (
              <TouchableOpacity
                style={s.item}
                onPress={() => navigation.navigate('Chat', { conversationId: item.conversationId, title: info.title })}
              >
                <Avatar uri={item.sender?.avatar} name={item.sender?.name} size={40} />
                <View style={s.itemContent}>
                  <View style={s.itemRow}>
                    <Text style={s.senderName}>{item.sender?.name || 'Unknown'}</Text>
                    <Text style={s.time}>{formatMessageTime(item.createdAt)}</Text>
                  </View>
                  <Text style={s.convName} numberOfLines={1}>{info.label}</Text>
                  <Text style={s.content} numberOfLines={2}>{getMessagePreview(item) || `[${(item.type || 'message').toLowerCase()}]`}</Text>
                </View>
                <TouchableOpacity onPress={() => unstar(item)} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
                  <Ionicons name="star" size={18} color="#F7A81B" />
                </TouchableOpacity>
              </TouchableOpacity>
            );
          }}
          ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: colors.border, marginLeft: 68 }} />}
        />
      )}
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: { backgroundColor: c.headerBg, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  headerTitle: { fontSize: 18, fontWeight: '600', color: c.headerText },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 80, gap: 12 },
  emptyTitle: { fontSize: 18, fontWeight: '600', color: c.text },
  emptyDesc: { fontSize: 14, color: c.textSecondary, textAlign: 'center', paddingHorizontal: 32 },
  item: { flexDirection: 'row', alignItems: 'flex-start', padding: 14, gap: 12 },
  itemContent: { flex: 1 },
  itemRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  senderName: { fontSize: 14, fontWeight: '700', color: c.text },
  time: { fontSize: 11, color: c.textTertiary },
  convName: { fontSize: 12, color: c.primary, marginBottom: 2 },
  content: { fontSize: 14, color: c.textSecondary },
});
