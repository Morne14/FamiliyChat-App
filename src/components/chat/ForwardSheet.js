import React, { useState } from 'react';
import {
  Modal, View, Text, FlatList, TouchableOpacity, StyleSheet,
  ActivityIndicator, Alert, TextInput,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import { useChatStore } from '../../store';
import { sendMessage } from '../../api/chat.api';
import Avatar from '../common/Avatar';

/**
 * Bottom sheet listing the user's conversations so a message can be forwarded.
 * Media is forwarded by reference (existing mediaUrl) rather than re-uploaded.
 */
export default function ForwardSheet({ visible, message, onClose }) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const conversations = useChatStore((s) => s.conversations);
  const [sendingTo, setSendingTo] = useState(null);
  const [query, setQuery] = useState('');

  const display = (conv) => {
    if (conv.isGroup) return { name: conv.name, avatar: conv.icon };
    const other = conv.participants?.find((p) => p.userId !== user.id);
    return { name: other?.user?.name, avatar: other?.user?.avatar };
  };

  const list = query.trim()
    ? conversations.filter((c) => (display(c).name || '').toLowerCase().includes(query.trim().toLowerCase()))
    : conversations;

  const handleForward = async (conv) => {
    if (sendingTo || !message) return;
    setSendingTo(conv.id);
    try {
      await sendMessage(conv.id, {
        type: message.type,
        content: message.content,
        mediaUrl: message.mediaUrl,
        mediaType: message.mediaType,
        mediaSize: message.mediaSize,
        mediaDuration: message.mediaDuration,
        isForwarded: true,
      });
      const { name } = display(conv);
      onClose();
      setTimeout(() => Alert.alert('Forwarded', `Sent to ${name || 'chat'}`), 150);
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not forward message');
    } finally {
      setSendingTo(null);
    }
  };

  const s = styles(colors);
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={s.overlay}>
        <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={onClose} />
        <View style={s.sheet}>
          <View style={s.handle} />
          <View style={s.header}>
            <Text style={s.title}>Forward to</Text>
            <TouchableOpacity onPress={onClose}>
              <Ionicons name="close" size={24} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <TextInput
            style={s.search}
            value={query}
            onChangeText={setQuery}
            placeholder="Search chats"
            placeholderTextColor={colors.textTertiary}
            color={colors.text}
          />

          <FlatList
            data={list}
            keyExtractor={(item) => item.id}
            ListEmptyComponent={<Text style={s.empty}>No chats found</Text>}
            renderItem={({ item }) => {
              const { name, avatar } = display(item);
              return (
                <TouchableOpacity style={s.row} onPress={() => handleForward(item)} disabled={!!sendingTo}>
                  <Avatar uri={avatar} name={name} size={44} />
                  <Text style={s.rowName} numberOfLines={1}>{name || 'Chat'}</Text>
                  {sendingTo === item.id
                    ? <ActivityIndicator color={colors.primary} />
                    : <Ionicons name="arrow-redo-outline" size={20} color={colors.textTertiary} />}
                </TouchableOpacity>
              );
            }}
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = (c) => StyleSheet.create({
  overlay: { flex: 1, backgroundColor: c.overlay },
  sheet: {
    backgroundColor: c.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20,
    paddingBottom: 24, maxHeight: '70%',
  },
  handle: { width: 40, height: 4, borderRadius: 2, backgroundColor: c.border, alignSelf: 'center', marginTop: 8 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16 },
  title: { fontSize: 17, fontWeight: '700', color: c.text },
  search: {
    backgroundColor: c.inputBg, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10,
    marginHorizontal: 16, marginBottom: 8, fontSize: 15,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  rowName: { flex: 1, fontSize: 15, color: c.text },
  empty: { textAlign: 'center', color: c.textTertiary, padding: 24, fontSize: 14 },
});
