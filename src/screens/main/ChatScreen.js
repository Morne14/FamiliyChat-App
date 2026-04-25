import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View, FlatList, StyleSheet, SafeAreaView, KeyboardAvoidingView,
  Platform, ActivityIndicator, TouchableOpacity, Text,
} from 'react-native';
import { useTheme } from '../../contexts/ThemeContext';
import { useSocket } from '../../contexts/SocketContext';
import { useAuth } from '../../contexts/AuthContext';
import { useChatStore } from '../../store';
import { getMessages, markRead } from '../../api/chat.api';
import MessageBubble from '../../components/chat/MessageBubble';
import MessageInput from '../../components/chat/MessageInput';
import Avatar from '../../components/common/Avatar';
import { Ionicons } from '@expo/vector-icons';
import { formatLastSeen } from '../../utils/formatters';

export default function ChatScreen({ navigation, route }) {
  const { conversationId, title } = route.params;
  const { colors } = useTheme();
  const { user } = useAuth();
  const { on, off, emit, onlineUsers } = useSocket();
  const { messages, setMessages, addMessage, updateMessage, prependMessages, clearUnread, typingUsers } = useChatStore();
  const flatListRef = useRef(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [replyTo, setReplyTo] = useState(null);
  const [conversation, setConversation] = useState(null);

  const msgs = messages[conversationId] || [];
  const typing = typingUsers[conversationId] || [];

  const loadMessages = useCallback(async (cursor) => {
    try {
      const data = await getMessages(conversationId, cursor);
      if (!cursor) {
        setMessages(conversationId, data);
      } else {
        prependMessages(conversationId, data);
      }
      setHasMore(data.length === 40);
      return data;
    } catch {}
  }, [conversationId]);

  useEffect(() => {
    loadMessages().then(() => setLoading(false));
    emit('join_conversation', { conversationId });
    clearUnread(conversationId);

    return () => {
      emit('leave_conversation', { conversationId });
    };
  }, [conversationId]);

  useEffect(() => {
    const handleNew = (msg) => {
      if (msg.conversationId !== conversationId) return;
      addMessage(conversationId, msg);
      if (msg.senderId !== user.id) {
        markRead(conversationId, [msg.id]).catch(() => {});
        emit('mark_delivered', { messageIds: [msg.id] });
      }
      setTimeout(() => flatListRef.current?.scrollToEnd({ animated: true }), 100);
    };

    const handleDeleted = ({ messageId, forEveryone }) => {
      if (forEveryone) {
        updateMessage(conversationId, messageId, { deletedForEveryone: true, content: null, mediaUrl: null });
      }
    };

    const handleRead = ({ userId, messageIds }) => {
      if (userId !== user.id) {
        messageIds.forEach((id) => updateMessage(conversationId, id, { _read: true }));
      }
    };

    const handleTyping = ({ userId: uid, conversationId: cid, name }) => {
      if (cid !== conversationId || uid === user.id) return;
      useChatStore.getState().setTyping(conversationId, uid, name, true);
      setTimeout(() => useChatStore.getState().setTyping(conversationId, uid, name, false), 3000);
    };

    on('new_message', handleNew);
    on('message_deleted', handleDeleted);
    on('messages_read', handleRead);
    on('typing', handleTyping);

    return () => {
      off('new_message', handleNew);
      off('message_deleted', handleDeleted);
      off('messages_read', handleRead);
      off('typing', handleTyping);
    };
  }, [conversationId, user.id]);

  const loadMore = async () => {
    if (!hasMore || loadingMore || msgs.length === 0) return;
    setLoadingMore(true);
    await loadMessages(msgs[0]?.createdAt);
    setLoadingMore(false);
  };

  const otherUser = conversation?.participants?.find((p) => p.userId !== user.id)?.user;
  const isOnline = otherUser && onlineUsers.has(otherUser.id);

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      {/* Header */}
      <View style={s.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={s.backBtn}>
          <Ionicons name="arrow-back" size={24} color={colors.headerText} />
        </TouchableOpacity>
        <TouchableOpacity
          style={s.headerInfo}
          onPress={() => navigation.navigate('GroupInfo', { conversationId })}
        >
          <Avatar name={title} size={38} />
          <View style={s.headerText}>
            <Text style={s.headerName} numberOfLines={1}>{title}</Text>
            <Text style={s.headerStatus}>
              {isOnline ? 'online' : otherUser ? formatLastSeen(otherUser.lastSeen) : ''}
            </Text>
          </View>
        </TouchableOpacity>
        <View style={s.headerActions}>
          <TouchableOpacity style={s.iconBtn}
            onPress={() => navigation.navigate('VoiceCall', { conversationId, title })}>
            <Ionicons name="call-outline" size={22} color={colors.headerText} />
          </TouchableOpacity>
          <TouchableOpacity style={s.iconBtn}
            onPress={() => navigation.navigate('VideoCall', { conversationId, title })}>
            <Ionicons name="videocam-outline" size={22} color={colors.headerText} />
          </TouchableOpacity>
          <TouchableOpacity style={s.iconBtn}
            onPress={() => navigation.navigate('SearchChat', { conversationId })}>
            <Ionicons name="search-outline" size={22} color={colors.headerText} />
          </TouchableOpacity>
        </View>
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} keyboardVerticalOffset={0}>
        <View style={[s.chatBg, { flex: 1 }]}>
          {loading ? (
            <ActivityIndicator style={{ flex: 1 }} color={colors.primary} />
          ) : (
            <FlatList
              ref={flatListRef}
              data={msgs}
              keyExtractor={(item) => item.id}
              renderItem={({ item }) => (
                <MessageBubble
                  message={item}
                  isOwn={item.senderId === user.id}
                  onReply={() => setReplyTo(item)}
                />
              )}
              onEndReached={loadMore}
              onEndReachedThreshold={0.1}
              ListHeaderComponent={loadingMore ? <ActivityIndicator color={colors.primary} style={{ padding: 8 }} /> : null}
              onContentSizeChange={() => flatListRef.current?.scrollToEnd({ animated: false })}
              contentContainerStyle={{ padding: 8 }}
            />
          )}

          {typing.length > 0 && (
            <View style={s.typingBubble}>
              <Text style={s.typingText}>{typing.map((t) => t.name).join(', ')} is typing…</Text>
            </View>
          )}
        </View>

        <MessageInput
          conversationId={conversationId}
          replyTo={replyTo}
          onCancelReply={() => setReplyTo(null)}
          onTyping={() => emit('typing_start', { conversationId })}
          onStopTyping={() => emit('typing_stop', { conversationId })}
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: {
    backgroundColor: c.headerBg,
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 4, paddingVertical: 8,
  },
  backBtn: { padding: 8 },
  headerInfo: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 4 },
  headerText: { flex: 1 },
  headerName: { fontSize: 16, fontWeight: '600', color: c.headerText },
  headerStatus: { fontSize: 12, color: c.accent },
  headerActions: { flexDirection: 'row' },
  iconBtn: { padding: 8 },
  chatBg: { backgroundColor: c.chatBg },
  typingBubble: {
    position: 'absolute', bottom: 0, left: 12,
    backgroundColor: c.bubbleOther, borderRadius: 16,
    paddingHorizontal: 12, paddingVertical: 6,
  },
  typingText: { fontSize: 13, color: c.textSecondary, fontStyle: 'italic' },
});
