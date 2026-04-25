import React, { useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, TouchableWithoutFeedback,
  Image, Alert, Modal, Share,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { formatMessageTime } from '../../utils/formatters';
import VoiceNote from './VoiceNote';
import { deleteMessage, starMessage, unstarMessage } from '../../api/chat.api';
import { useChatStore } from '../../store';

export default function MessageBubble({ message, isOwn, onReply }) {
  const { colors } = useTheme();
  const { updateMessage, removeMessage } = useChatStore();
  const [menuVisible, setMenuVisible] = useState(false);

  const isDeleted = message.deletedForEveryone;

  const handleDelete = (forEveryone) => {
    Alert.alert('Delete message', forEveryone ? 'Delete for everyone?' : 'Delete for me?', [
      { text: 'Cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          try {
            await deleteMessage(message.id, forEveryone);
            if (forEveryone) {
              updateMessage(message.conversationId, message.id, { deletedForEveryone: true, content: null });
            } else {
              removeMessage(message.conversationId, message.id);
            }
          } catch {}
        },
      },
    ]);
  };

  const handleStar = async () => {
    try { await starMessage(message.id); } catch {}
  };

  const s = styles(colors, isOwn);
  return (
    <>
      <TouchableWithoutFeedback onLongPress={() => setMenuVisible(true)}>
        <View style={s.wrapper}>
          {message.replyTo && !isDeleted && (
            <View style={s.replyPreview}>
              <View style={s.replyBar} />
              <View>
                <Text style={s.replyName}>{message.replyTo.sender?.name}</Text>
                <Text style={s.replyContent} numberOfLines={1}>
                  {message.replyTo.content || `[${message.replyTo.type?.toLowerCase()}]`}
                </Text>
              </View>
            </View>
          )}

          {isDeleted ? (
            <Text style={s.deletedText}>🚫 This message was deleted</Text>
          ) : (
            <>
              {message.type === 'TEXT' && <Text style={s.text}>{message.content}</Text>}
              {message.type === 'IMAGE' && (
                <Image
                  source={{ uri: `${process.env.EXPO_PUBLIC_API_URL?.replace('/api', '') || 'http://localhost:3000'}${message.mediaUrl}` }}
                  style={s.image}
                  resizeMode="cover"
                />
              )}
              {message.type === 'VOICE' && (
                <VoiceNote uri={message.mediaUrl} duration={message.mediaDuration} isOwn={isOwn} />
              )}
              {message.type === 'FILE' && (
                <View style={s.fileRow}>
                  <Ionicons name="document-outline" size={22} color={isOwn ? colors.primary : colors.icon} />
                  <Text style={s.fileName} numberOfLines={1}>{message.content || 'File'}</Text>
                </View>
              )}
              {message.isForwarded && (
                <Text style={s.forwarded}>↪ Forwarded</Text>
              )}
            </>
          )}

          <View style={s.meta}>
            <Text style={s.time}>{formatMessageTime(message.createdAt)}</Text>
            {isOwn && !isDeleted && (
              <Ionicons
                name={message._read ? 'checkmark-done' : 'checkmark-done'}
                size={14}
                color={message._read ? colors.tickRead : colors.tickSent}
                style={{ marginLeft: 4 }}
              />
            )}
          </View>
        </View>
      </TouchableWithoutFeedback>

      <Modal transparent visible={menuVisible} onRequestClose={() => setMenuVisible(false)}>
        <TouchableWithoutFeedback onPress={() => setMenuVisible(false)}>
          <View style={s.menuOverlay}>
            <View style={s.menu}>
              {[
                { label: 'Reply', icon: 'return-up-back', onPress: () => { onReply?.(); setMenuVisible(false); } },
                { label: 'Star', icon: 'star-outline', onPress: () => { handleStar(); setMenuVisible(false); } },
                { label: 'Forward', icon: 'share-outline', onPress: () => { setMenuVisible(false); } },
                ...(isOwn ? [{ label: 'Delete for everyone', icon: 'trash', onPress: () => { handleDelete(true); setMenuVisible(false); } }] : []),
                { label: 'Delete for me', icon: 'trash-outline', onPress: () => { handleDelete(false); setMenuVisible(false); } },
              ].map(({ label, icon, onPress }) => (
                <TouchableOpacity key={label} style={s.menuItem} onPress={onPress}>
                  <Ionicons name={icon} size={18} color={label.startsWith('Delete') ? colors.error : colors.text} />
                  <Text style={[s.menuLabel, label.startsWith('Delete') && { color: colors.error }]}>{label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        </TouchableWithoutFeedback>
      </Modal>
    </>
  );
}

const styles = (c, isOwn) => StyleSheet.create({
  wrapper: {
    maxWidth: '80%',
    alignSelf: isOwn ? 'flex-end' : 'flex-start',
    backgroundColor: isOwn ? c.bubbleOwn : c.bubbleOther,
    borderRadius: 12,
    borderTopRightRadius: isOwn ? 2 : 12,
    borderTopLeftRadius: isOwn ? 12 : 2,
    padding: 8,
    marginVertical: 2,
    marginHorizontal: 8,
    shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 2, shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  replyPreview: {
    flexDirection: 'row', gap: 6,
    backgroundColor: isOwn ? 'rgba(0,0,0,0.08)' : 'rgba(0,0,0,0.05)',
    borderRadius: 8, padding: 6, marginBottom: 4,
  },
  replyBar: { width: 3, borderRadius: 2, backgroundColor: c.primary },
  replyName: { fontSize: 12, fontWeight: '600', color: c.primary },
  replyContent: { fontSize: 12, color: c.textSecondary },
  text: { fontSize: 15, color: c.text, lineHeight: 20 },
  deletedText: { fontSize: 14, color: c.textTertiary, fontStyle: 'italic' },
  image: { width: 220, height: 160, borderRadius: 8 },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  fileName: { fontSize: 14, color: c.text, flex: 1 },
  forwarded: { fontSize: 11, color: c.textTertiary, fontStyle: 'italic', marginTop: 2 },
  meta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', marginTop: 3, gap: 2 },
  time: { fontSize: 11, color: isOwn ? c.textSecondary : c.textTertiary },
  menuOverlay: { flex: 1, backgroundColor: c.overlay, justifyContent: 'center', alignItems: 'center' },
  menu: {
    backgroundColor: c.surface, borderRadius: 14, width: 220,
    overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 8, elevation: 8,
  },
  menuItem: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 10 },
  menuLabel: { fontSize: 15, color: c.text },
});
