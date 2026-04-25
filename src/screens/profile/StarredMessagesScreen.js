import React, { useState, useEffect } from 'react';
import {
  View, Text, FlatList, StyleSheet, SafeAreaView, TouchableOpacity, ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { getStarredMessages } from '../../api/user.api';
import { formatMessageTime } from '../../utils/formatters';
import Avatar from '../../components/common/Avatar';

export default function StarredMessagesScreen({ navigation }) {
  const { colors } = useTheme();
  const [starred, setStarred] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getStarredMessages().then(setStarred).finally(() => setLoading(false));
  }, []);

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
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
          renderItem={({ item }) => (
            <TouchableOpacity
              style={s.item}
              onPress={() => navigation.navigate('Chat', {
                conversationId: item.message.conversationId,
                title: item.message.conversation.name || item.message.sender.name,
              })}
            >
              <Avatar uri={item.message.sender.avatar} name={item.message.sender.name} size={40} />
              <View style={s.itemContent}>
                <View style={s.itemRow}>
                  <Text style={s.senderName}>{item.message.sender.name}</Text>
                  <Text style={s.time}>{formatMessageTime(item.message.createdAt)}</Text>
                </View>
                <Text style={s.convName} numberOfLines={1}>{item.message.conversation.isGroup ? `in ${item.message.conversation.name}` : 'Direct message'}</Text>
                <Text style={s.content} numberOfLines={2}>{item.message.content || `[${item.message.type.toLowerCase()}]`}</Text>
              </View>
              <Ionicons name="star" size={16} color="#F7A81B" />
            </TouchableOpacity>
          )}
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
