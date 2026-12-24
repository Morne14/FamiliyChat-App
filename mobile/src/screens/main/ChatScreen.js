import { logError } from '../../utils/logger';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View, FlatList, StyleSheet, KeyboardAvoidingView,
  Platform, ActivityIndicator, TouchableOpacity, Text, Alert,
} from 'react-native';
import { useTheme } from '../../contexts/ThemeContext';
import { serif } from '../../theme/fonts';
import { useSocket } from '../../contexts/SocketContext';
import { useAuth } from '../../contexts/AuthContext';
import { useChatStore } from '../../store';
import { getMessages, markRead, getConversation, getPinnedMessages, unpinMessage, getScheduledMessages } from '../../api/chat.api';
import MessageBubble from '../../components/chat/MessageBubble';
import MessageInput from '../../components/chat/MessageInput';
import PinnedBrief from '../../components/chat/PinnedBrief';
import Avatar from '../../components/common/Avatar';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScheduledListSheet, formatWhen } from '../../components/chat/ScheduledMessages';
import { formatLastSeen, formatDateSeparator, isSameDay, getMessagePreview } from '../../utils/formatters';
import { FEATURES } from '../../config';

// embedded: shown in the right-hand pane on a tablet (the back arrow closes the pane instead)
export default function ChatScreen({ navigation, route, embedded, onClose }) {
  const { conversationId, title } = route.params;
  const { colors } = useTheme();
  const { user } = useAuth();
  const { on, off, emit, onlineUsers, subscribeToConversation, unsubscribeFromConversation } = useSocket();
  const { messages, setMessages, addMessage, updateMessage, prependMessages, clearUnread, setActiveConversation, typingUsers } = useChatStore();
  const flatListRef = useRef(null);
  // The list is INVERTED (newest message is index 0 and sits at the bottom by construction). Opening a chat is
  // therefore always "at the latest message" with no scrollToEnd() timing games, which kept landing short whenever
  // photos / link previews / voice notes changed height after the first layout.
  const [showJump, setShowJump] = useState(false);
  // Already opened this chat in this session? Show what we have immediately instead of a spinner; fresh data
  // still loads behind it.
  const [loading, setLoading] = useState(() => !(useChatStore.getState().messages[conversationId]?.length));
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [replyTo, setReplyTo] = useState(null);
  const [conversation, setConversation] = useState(null);
  const [pinned, setPinned] = useState([]);
  const [loadError, setLoadError] = useState(false);
  const [scheduled, setScheduled] = useState([]);
  const [showScheduled, setShowScheduled] = useState(false);
  const loadScheduled = useCallback(() => {
    getScheduledMessages(conversationId).then((l) => setScheduled(Array.isArray(l) ? l : [])).catch(() => {});
  }, [conversationId]);
  useEffect(() => { loadScheduled(); }, [loadScheduled]);
  // When the next scheduled message is due, the server sends it a few seconds later: refresh the chat then so it appears
  useEffect(() => {
    if (!scheduled.length) return undefined;
    const next = Math.min(...scheduled.map((x) => new Date(x.scheduledFor).getTime()));
    const wait = Math.max(3000, next - Date.now() + 8000);
    if (wait > 24 * 3600 * 1000) return undefined;
    const t = setTimeout(() => { loadMessages(); loadScheduled(); }, wait);
    return () => clearTimeout(t);
  }, [scheduled]);
  const pinVersion = useChatStore((st) => st.pinVersion);

  const msgs = messages[conversationId] || [];
  // Photos sent together (same sender, <2 min apart, no text between) collapse into one album bubble.
  // Chronological pass, then reversed (newest first). The album is shown as its oldest photo (carries caption).
  const inverted = React.useMemo(() => {
    const out = [];
    let cur = null;
    msgs.forEach((m) => {
      const ok = m.type === 'IMAGE' && m.status !== 'failed' && !m.replyToId;
      if (ok && cur && cur.senderId === m.senderId && !m.content
        && new Date(m.createdAt) - new Date(cur.album[cur.album.length - 1].createdAt) < 120000) {
        cur.album.push(m);
      } else if (ok) {
        cur = { ...m, album: [m] };
        out.push(cur);
      } else { cur = null; out.push(m); }
    });
    return out.reverse();
  }, [msgs]); // newest first
  const invertedRef = useRef([]);
  invertedRef.current = inverted;
  const newestId = msgs.length ? msgs[msgs.length - 1].id : null;
  const newestIsOwn = msgs.length ? msgs[msgs.length - 1].senderId === user.id : false;
  // After you send something, jump to it (even if you had scrolled up to read)
  useEffect(() => {
    if (newestIsOwn) flatListRef.current?.scrollToOffset({ offset: 0, animated: true });
  }, [newestId, newestIsOwn]);
  const typing = typingUsers[conversationId] || [];

  // Pinned messages: shown as a banner under the header (most recent pin), refreshed on open and after
  // any pin from this screen. Pins by other people appear next time the chat is opened.
  useEffect(() => {
    let cancelled = false;
    getPinnedMessages(conversationId)
      .then((p) => { if (!cancelled) setPinned(Array.isArray(p) ? p : []); })
      .catch((e) => logError('screens/main/ChatScreen.js:pins', e));
    return () => { cancelled = true; };
  }, [conversationId, pinVersion]);

  const handlePinnedPress = () => {
    const top = pinned[0];
    if (!top) return;
    Alert.alert(`Pinned by ${top.senderName || 'someone'}`, getMessagePreview(top) || `[${(top.type || 'message').toLowerCase()}]`, [
      { text: 'Close', style: 'cancel' },
      {
        text: 'Unpin',
        onPress: async () => {
          try {
            await unpinMessage(conversationId, top.id);
            setPinned((p) => p.filter((x) => x.id !== top.id));
          } catch (e) {
            logError('screens/main/ChatScreen.js:unpin', e);
            Alert.alert('Couldn’t unpin', e.message || 'Please try again.');
          }
        },
      },
    ]);
  };

  const loadMessages = useCallback(async (cursor) => {
    try {
      const data = await getMessages(conversationId, cursor);
      if (!cursor) {
        setMessages(conversationId, data);
        // Bulk-mark all received messages as read on the server so
        // the unread badge clears permanently (not just locally).
        const unreadIds = data
          .filter((m) => m.senderId !== user.id)
          .map((m) => m.id);
        if (unreadIds.length > 0) {
          markRead(conversationId, unreadIds).catch(() => {});
        }
      } else {
        prependMessages(conversationId, data);
      }
      setHasMore(data.length === 40);
      setLoadError(false);
      return data;
    } catch (e) {
      logError('screens/main/ChatScreen.js', e);
      if (!cursor) setLoadError(true); // a failed first load used to look exactly like an empty chat
    }
  }, [conversationId]);

  useEffect(() => {
    // Mark this conversation as active so badge doesn't increment while viewing
    setActiveConversation(conversationId);
    // Remember how many were unread BEFORE clearing, so we can open at the first unread message
    const unread = useChatStore.getState().conversations.find((c) => c.id === conversationId)?.unreadCount || 0;
    clearUnread(conversationId);
    loadMessages().then((data) => {
      setLoading(false);
      if (unread > 0 && Array.isArray(data) && data.length) {
        // data is oldest->newest; first unread = the unread-th newest message from someone else
        let seen = 0; let target = -1;
        for (let i = data.length - 1; i >= 0; i--) {
          if (data[i].senderId !== user.id) { seen++; if (seen === unread) { target = i; break; } }
        }
        if (target >= 0 && target < data.length - 1) {
          const tid = data[target].id;
          setTimeout(() => {
            const invIdx = invertedRef.current.findIndex((x) => x.id === tid || (x.album && x.album.some((a) => a.id === tid)));
            if (invIdx > 0) flatListRef.current?.scrollToIndex({ index: invIdx, viewPosition: 1, animated: false });
          }, 350);
        }
      }
    });
    // Conversation metadata drives the header status AND whether sender names are
    // shown on messages. This was never fetched, so both were permanently blank.
    getConversation(conversationId).then(setConversation).catch(() => {});
    emit('join_conversation', { conversationId });
    subscribeToConversation(conversationId);

    return () => {
      setActiveConversation(null);
      emit('leave_conversation', { conversationId });
      // Keep channel subscribed so ChatsScreen still gets live updates via dispatch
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
    };

    const handleDeleted = ({ messageId, forEveryone }) => {
      if (forEveryone) {
        updateMessage(conversationId, messageId, { deletedForEveryone: true, content: null, mediaUrl: null });
      }
    };

    const handleEdited = ({ messageId, conversationId: cid, content }) => {
      if (cid && cid !== conversationId) return;
      updateMessage(conversationId, messageId, { content });
    };

    // Someone reacted elsewhere — refetch just enough to pick up the new reaction set
    const handleReaction = async ({ messageId }) => {
      const known = (useChatStore.getState().messages[conversationId] || []);
      if (!known.some((m) => m.id === messageId)) return;
      try {
        const fresh = await getMessages(conversationId, null, 40);
        const updated = fresh.find((m) => m.id === messageId);
        if (updated) updateMessage(conversationId, messageId, { reactions: updated.reactions || [] });
      } catch (e) { logError('screens/main/ChatScreen.js', e); }
    };

    // A read receipt landed on one of my own messages. _read depends on ALL other
    // participants having read it (group semantics), which only the server can
    // compute correctly, so refetch rather than blindly flip the flag locally —
    // same approach as handleReaction above. This was previously dead: nothing
    // ever dispatched 'messages_read', and MessageStatus wasn't even in the
    // realtime publication, so sent messages never showed as read.
    const handleReadStatus = async ({ messageId }) => {
      const known = (useChatStore.getState().messages[conversationId] || []);
      const msg = known.find((m) => m.id === messageId);
      if (!msg || msg.senderId !== user.id) return;
      try {
        const fresh = await getMessages(conversationId, null, 40);
        const updated = fresh.find((m) => m.id === messageId);
        if (updated) updateMessage(conversationId, messageId, { _read: updated._read });
      } catch (e) { logError('screens/main/ChatScreen.js', e); }
    };

    const handleTyping = ({ userId: uid, conversationId: cid, name }) => {
      if (cid !== conversationId || uid === user.id) return;
      useChatStore.getState().setTyping(conversationId, uid, name, true);
      setTimeout(() => useChatStore.getState().setTyping(conversationId, uid, name, false), 3000);
    };

    const handleResync = () => { loadMessages(); loadScheduled(); };
    on('resync', handleResync);
    on('new_message', handleNew);
    on('message_deleted', handleDeleted);
    on('message_edited', handleEdited);
    on('reaction_changed', handleReaction);
    on('read_status_changed', handleReadStatus);
    on('typing', handleTyping);

    return () => {
      off('resync', handleResync);
      off('new_message', handleNew);
      off('message_deleted', handleDeleted);
      off('message_edited', handleEdited);
      off('reaction_changed', handleReaction);
      off('read_status_changed', handleReadStatus);
      off('typing', handleTyping);
    };
  }, [conversationId, user.id]);

  const loadMore = async () => {
    if (!hasMore || loadingMore || msgs.length === 0) return;
    setLoadingMore(true);
    await loadMessages(msgs[0]?.createdAt);
    setLoadingMore(false);
  };

  // Older messages load when the user reaches the far (visual top) end of the inverted list (onEndReached).
  // The jump-to-latest button shows once you've scrolled away from the newest message.
  const handleScroll = ({ nativeEvent }) => {
    const near = nativeEvent.contentOffset.y < 150;
    if (showJump === near) setShowJump(!near);
  };

  const jumpToLatest = () => {
    setShowJump(false);
    flatListRef.current?.scrollToOffset({ offset: 0, animated: true });
  };

  const isGroup = !!conversation?.isGroup;
  // Only a one-to-one chat has a single "other user"; for a group this used to pick an arbitrary member
  // and the header showed THEIR last-seen under the group's name.
  const otherUser = isGroup ? null : conversation?.participants?.find((p) => p.userId !== user.id)?.user;
  // A hidden last-seen also hides the live "online" dot (and formatLastSeen(null) would say "online").
  const isOnline = otherUser && !otherUser.lastSeenHidden && onlineUsers.has(otherUser.id);
  // route.params.title isn't always the right display name — e.g. a
  // notification tap only has the *sender's* name to pass (push payloads
  // don't include the group name), which is wrong for a group chat. Once the
  // real conversation loads, prefer its actual name/avatar over whatever the
  // caller guessed.
  const displayTitle = isGroup ? (conversation.name || title) : (otherUser?.name || title);
  const displayAvatar = isGroup ? conversation?.icon : otherUser?.avatar;

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      {/* Header */}
      <View style={s.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={embedded ? 'Close chat' : 'Go back'} onPress={() => (embedded ? onClose?.() : navigation.goBack())} style={s.backBtn}>
          <Ionicons name={embedded ? 'close' : 'arrow-back'} size={24} color={colors.headerText} />
        </TouchableOpacity>
        <TouchableOpacity
          style={s.headerInfo}
          onPress={() => navigation.navigate('GroupInfo', { conversationId })}
        >
          <Avatar uri={displayAvatar} name={displayTitle} size={38} />
          <View style={s.headerText}>
            <Text style={s.headerName} numberOfLines={1}>{displayTitle}</Text>
            <Text style={s.headerStatus}>
              {isGroup
                ? (conversation?.participants?.length === 1 && conversation?.name === 'Saved messages'
                  ? 'Just you · private notes'
                  : `${conversation?.participants?.length || 0} members`)
                : otherUser?.isBot ? 'bot' : isOnline ? 'online' : otherUser && !otherUser.lastSeenHidden ? formatLastSeen(otherUser.lastSeen) : ''}
            </Text>
          </View>
        </TouchableOpacity>
        <View style={s.headerActions}>
          {FEATURES.calls && (
            <>
              <TouchableOpacity style={s.iconBtn}
                onPress={() => navigation.navigate('VoiceCall', { conversationId, title })}>
                <Ionicons name="call-outline" size={22} color={colors.headerText} />
              </TouchableOpacity>
              <TouchableOpacity style={s.iconBtn}
                onPress={() => navigation.navigate('VideoCall', { conversationId, title })}>
                <Ionicons name="videocam-outline" size={22} color={colors.headerText} />
              </TouchableOpacity>
            </>
          )}
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Search in chat" style={s.iconBtn}
            onPress={() => navigation.navigate('SearchChat', { conversationId })}>
            <Ionicons name="search-outline" size={22} color={colors.headerText} />
          </TouchableOpacity>
        </View>
      </View>

      {pinned.length > 0 && (
        <TouchableOpacity style={s.pinBar} onPress={handlePinnedPress} activeOpacity={0.8}>
          <Ionicons name="pin" size={16} color={colors.accent} />
          <Text style={s.pinText} numberOfLines={1}>
            {getMessagePreview(pinned[0]) || `[${(pinned[0].type || 'message').toLowerCase()}]`}
          </Text>
          {pinned.length > 1 && <Text style={s.pinCount}>{pinned.length}</Text>}
        </TouchableOpacity>
      )}

      {scheduled.length > 0 && (
        <TouchableOpacity style={s.pinBar} onPress={() => setShowScheduled(true)} activeOpacity={0.8} accessibilityRole="button" accessibilityLabel="Scheduled messages">
          <Ionicons name="time" size={16} color={colors.accent} />
          <Text style={s.pinText} numberOfLines={1}>
            {scheduled.length} scheduled · next {formatWhen(new Date(scheduled[0].scheduledFor))}
          </Text>
          <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
        </TouchableOpacity>
      )}
      <ScheduledListSheet visible={showScheduled} items={scheduled} onClose={() => setShowScheduled(false)} onChanged={() => { loadScheduled(); }} />
      {otherUser?.isBot && <PinnedBrief conversationId={conversationId} newestId={newestId} />}

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} keyboardVerticalOffset={0}>
        <View style={[s.chatBg, { flex: 1 }]}>
          {loading ? (
            <ActivityIndicator style={{ flex: 1 }} color={colors.primary} />
          ) : loadError && msgs.length === 0 ? (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
              <Text style={{ color: colors.textSecondary, textAlign: 'center', marginBottom: 14 }}>
                Couldn’t load this chat. Check your connection and try again.
              </Text>
              <TouchableOpacity
                accessibilityRole="button" accessibilityLabel="Retry loading messages"
                style={{ backgroundColor: colors.primary, paddingHorizontal: 26, paddingVertical: 10, borderRadius: 20 }}
                onPress={() => { setLoading(true); loadMessages().finally(() => setLoading(false)); }}
              >
                <Text style={{ color: '#fff', fontWeight: '600' }}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList
              ref={flatListRef}
              inverted
              data={inverted}
              keyExtractor={(item) => item.id}
              initialNumToRender={20}
              windowSize={11}
              // Android drops off-screen rows by default. A box opened from a button inside a message (meeting
              // notes, edit email) then closed by itself as soon as the keyboard pushed that message off screen.
              removeClippedSubviews={false}
              renderItem={({ item, index }) => {
                const older = index < inverted.length - 1 ? inverted[index + 1] : null; // the message above this one
                const showDate = !older || !isSameDay(older.createdAt, item.createdAt);
                const isOwn = item.senderId === user.id;
                // In groups, label the first message of each consecutive run from someone else
                const showSender = isGroup && !isOwn
                  && (showDate || !older || older.senderId !== item.senderId);
                return (
                  <>
                    <MessageBubble
                      message={item}
                      album={item.album}
                      isOwn={isOwn}
                      currentUserId={user.id}
                      showSender={showSender}
                      onReply={() => setReplyTo(item)}
                    />
                    {showDate && (
                      <View style={s.dateSeparator}>
                        <Text style={s.dateSeparatorText}>{formatDateSeparator(item.createdAt)}</Text>
                      </View>
                    )}
                  </>
                );
              }}
              onScrollToIndexFailed={(info) => {
                flatListRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
                setTimeout(() => flatListRef.current?.scrollToIndex({ index: info.index, viewPosition: 1, animated: false }), 200);
              }}
              onScroll={handleScroll}
              scrollEventThrottle={32}
              onEndReached={() => { if (!loading) loadMore(); }}
              onEndReachedThreshold={0.4}
              // keep the newest message in view when a new one arrives while you're at the bottom
              maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 120 }}
              ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.primary} style={{ padding: 8 }} /> : null}
              contentContainerStyle={{ padding: 8 }}
            />
          )}

          {showJump && (
            <TouchableOpacity style={s.jumpBtn} onPress={jumpToLatest} activeOpacity={0.85}>
              <Ionicons name="chevron-down" size={22} color="#fff" />
            </TouchableOpacity>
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
          onScheduled={loadScheduled}
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  pinBar: {
    flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 8,
    backgroundColor: c.surface, borderBottomWidth: 1, borderBottomColor: c.border,
  },
  pinText: { flex: 1, fontSize: 13, color: c.text },
  jumpBtn: {
    position: 'absolute', right: 14, bottom: 14, width: 40, height: 40, borderRadius: 20,
    backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center', elevation: 4,
  },
  pinCount: { fontSize: 12, color: c.textTertiary, fontWeight: '600' },
  header: {
    backgroundColor: c.headerBg,
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 4, paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: c.border,
  },
  backBtn: { padding: 8 },
  headerInfo: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 4 },
  headerText: { flex: 1 },
  headerName: { fontSize: 20, color: c.headerText, ...(serif ? { fontFamily: serif } : { fontWeight: '600' }) },
  headerStatus: { fontSize: 12, color: c.accent },
  headerActions: { flexDirection: 'row' },
  iconBtn: { padding: 8 },
  chatBg: { backgroundColor: c.chatBg },
  dateSeparator: { alignSelf: 'center', marginVertical: 10 },
  dateSeparatorText: {
    fontSize: 12, fontWeight: '600', color: c.textSecondary,
    backgroundColor: c.bubbleOther, overflow: 'hidden',
    borderRadius: 10, paddingHorizontal: 12, paddingVertical: 5,
  },
  typingBubble: {
    position: 'absolute', bottom: 0, left: 12,
    backgroundColor: c.bubbleOther, borderRadius: 16,
    paddingHorizontal: 12, paddingVertical: 6,
  },
  typingText: { fontSize: 13, color: c.textSecondary, fontStyle: 'italic' },
});
