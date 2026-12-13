import { logError } from '../utils/logger';
/**
 * RealtimeContext (exported as SocketContext for backward compatibility)
 *
 * Real-time strategy:
 *  1. Per-conversation Broadcast channels (fc-conv-{id}) — PRIMARY, instant delivery.
 *     ChatScreen subscribes on open. Sender broadcasts after sendMessage() succeeds.
 *  2. postgres_changes on familychat."Message" — secondary fallback (background updates).
 *     Requires SQL fix: ALTER PUBLICATION supabase_realtime ADD TABLE familychat."Message"
 *  3. Presence on fc-presence — online/offline indicators
 *  4. Broadcast fc-typing-{id} — typing indicators
 *  5. Broadcast fc-calls-{userId} — call signaling
 */
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as Notifications from 'expo-notifications';
import { supabase } from '../lib/supabase';
import { updateLastSeen } from '../api/user.api';
import { getConversations } from '../api/chat.api';
import { useAuth } from './AuthContext';
import { useChatStore } from '../store';

const SocketContext = createContext(null);

export const SocketProvider = ({ children }) => {
  const { user } = useAuth();
  const [isConnected, setIsConnected] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState(new Set());

  // Map of event name → Set of handlers
  const handlers = useRef({});

  // Supabase channel refs
  const msgChannel = useRef(null);
  const presenceChannel = useRef(null);
  const typingChannels = useRef({});
  const convChannels = useRef({});    // per-conversation broadcast channels
  const myCallChannel = useRef(null);
  const wasDown = useRef(false);

  const dispatch = (event, payload) => {
    (handlers.current[event] || []).forEach((h) => {
      try { h(payload); } catch (e) { logError('contexts/SocketContext.js', e); }
    });
  };

  useEffect(() => {
    if (!user) {
      msgChannel.current?.unsubscribe();
      presenceChannel.current?.unsubscribe();
      myCallChannel.current?.unsubscribe();
      Object.values(typingChannels.current).forEach((ch) => ch.unsubscribe());
      Object.values(convChannels.current).forEach((ch) => ch.unsubscribe());
      typingChannels.current = {};
      convChannels.current = {};
      setIsConnected(false);
      setOnlineUsers(new Set());
      return;
    }

    // ── postgres_changes fallback ────────────────────────────────────
    // Works once the SQL fix is applied in Supabase dashboard.
    // For messages where the per-conversation channel isn't subscribed (background).
    msgChannel.current = supabase
      .channel('fc-messages')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'familychat', table: 'Message' },
        ({ new: msg }) => {
          // Sender already added via broadcastToConversation; skip own messages
          if (msg.senderId !== user.id) {
            dispatch('new_message', msg);
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'familychat', table: 'Message' },
        ({ new: msg }) => {
          if (msg.deletedForEveryone) {
            dispatch('message_deleted', { messageId: msg.id, forEveryone: true });
          } else {
            // Content edit (or any non-delete update) — propagate new content
            dispatch('message_edited', {
              messageId: msg.id,
              conversationId: msg.conversationId,
              content: msg.content,
            });
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'familychat', table: 'MessageReaction' },
        ({ eventType, new: row, old }) => {
          // DELETE only carries `old` (table is REPLICA IDENTITY FULL so it's the whole row)
          const rec = eventType === 'DELETE' ? old : row;
          if (rec?.messageId) dispatch('reaction_changed', { messageId: rec.messageId });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'familychat', table: 'MessageStatus' },
        ({ new: row }) => {
          // Someone (not necessarily the only recipient, in a group) marked a
          // message read. Read-tick visibility depends on ALL other participants
          // having read it, which the client can't compute correctly from this
          // one row alone — ChatScreen refetches the message to get the real
          // server-computed `_read` value, same pattern as reaction_changed above.
          if (row?.messageId) dispatch('read_status_changed', { messageId: row.messageId });
        }
      )
      .subscribe((status) => {
        setIsConnected(status === 'SUBSCRIBED');
        // coming back after a drop: catch up on whatever was missed
        if (status === 'SUBSCRIBED' && wasDown.current) { wasDown.current = false; resyncRef.current?.(); }
        if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') wasDown.current = true;
      });

    // ── Presence (online/offline) ────────────────────────────────────
    presenceChannel.current = supabase
      .channel('fc-presence', { config: { presence: { key: user.id } } })
      .on('presence', { event: 'sync' }, () => {
        const state = presenceChannel.current.presenceState();
        const online = new Set(
          Object.values(state)
            .flat()
            .map((p) => p.userId)
            .filter(Boolean)
        );
        setOnlineUsers(online);
        online.forEach((uid) => dispatch('user_online', { userId: uid }));
      })
      .on('presence', { event: 'leave' }, ({ leftPresences }) => {
        leftPresences.forEach(({ userId }) => dispatch('user_offline', { userId }));
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await presenceChannel.current.track({ userId: user.id });
        }
      });

    // ── Per-user call channel ────────────────────────────────────────
    myCallChannel.current = supabase
      .channel(`fc-calls-${user.id}`)
      .on('broadcast', { event: 'incoming_call' }, ({ payload }) => {
        dispatch('incoming_call', payload);
      })
      .on('broadcast', { event: 'call_answered' }, ({ payload }) => {
        dispatch('call_answered', payload);
      })
      .on('broadcast', { event: 'call_rejected' }, ({ payload }) => {
        dispatch('call_rejected', payload);
      })
      .on('broadcast', { event: 'call_ended' }, ({ payload }) => {
        dispatch('call_ended', payload);
      })
      .subscribe();

    return () => {
      msgChannel.current?.unsubscribe();
      presenceChannel.current?.unsubscribe();
      myCallChannel.current?.unsubscribe();
      Object.values(typingChannels.current).forEach((ch) => ch.unsubscribe());
      Object.values(convChannels.current).forEach((ch) => ch.unsubscribe());
      typingChannels.current = {};
      convChannels.current = {};
    };
  }, [user?.id]);

  // ── Resync (the "chat list is stale after a notification" fix) ───────────────────────────────────────
  // Android drops the realtime connection while the app is in the background, so a message that arrives as a
  // push notification never reaches the in-memory chat list: the last-message preview and unread counts stay stale
  // until you happen to change screens. Refresh the list whenever the app returns to the foreground, whenever the
  // realtime channel reconnects, and every 45s as a backstop; open chats reload their latest messages via 'resync'.
  const resyncRef = useRef(null);
  useEffect(() => {
    if (!user) return undefined;
    let busy = false;
    const resync = async () => {
      if (busy) return;
      busy = true;
      try {
        const data = await getConversations();
        useChatStore.getState().setConversations(data);
        dispatch('resync', null);
      } catch (e) { logError('contexts/SocketContext.js', e); }
      busy = false;
    };
    resyncRef.current = resync;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        supabase.auth.startAutoRefresh();   // RN pauses the token-refresh timer in the background
        resync();
      } else {
        supabase.auth.stopAutoRefresh();
      }
    });
    const timer = setInterval(() => { if (AppState.currentState === 'active') resync(); }, 45 * 1000);
    return () => { sub.remove(); clearInterval(timer); resyncRef.current = null; };
  }, [user?.id]);

  // ── Last seen ────────────────────────────────────────────────────────────
  // fc_update_last_seen existed but was never called from anywhere, so every
  // user's lastSeen stayed null and the chat header showed a blank status.
  useEffect(() => {
    if (!user) return;
    const stamp = () => { updateLastSeen().catch(() => {}); };

    stamp();                                   // on login / mount
    const timer = setInterval(stamp, 2 * 60 * 1000);   // while the app is open
    const sub = AppState.addEventListener('change', (state) => {
      // stamp on both edges: entering background makes "last seen" accurate,
      // returning to foreground refreshes it immediately
      if (state === 'active' || state === 'background') stamp();
    });

    return () => { clearInterval(timer); sub.remove(); };
  }, [user?.id]);

  // ── App icon badge ──────────────────────────────────────────────────────
  // The notification handler sets shouldSetBadge: true, which lets Android
  // increment the badge, but nothing ever reset it — so once a notification
  // arrived, the badge stayed stuck forever, even after opening the app and
  // reading every message. Subscribing directly to the store means this stays
  // correct from every place that touches unreadCount (new message, opening a
  // conversation, loading the chat list) without having to call it from each one.
  useEffect(() => {
    if (!user) return;

    const syncBadge = (state) => {
      const total = (state.conversations || []).reduce((sum, c) => sum + (c.isMuted ? 0 : (c.unreadCount || 0)), 0);
      Notifications.setBadgeCountAsync(total).catch(() => {});
    };

    syncBadge(useChatStore.getState());
    const unsubscribe = useChatStore.subscribe(syncBadge);
    return unsubscribe;
  }, [user?.id]);

  // ── Per-conversation broadcast channel — PRIMARY real-time path ──────────
  const subscribeToConversation = (conversationId) => {
    if (!conversationId || convChannels.current[conversationId]) return;

    const ch = supabase
      .channel(`fc-conv-${conversationId}`)
      .on('broadcast', { event: 'new_message' }, ({ payload }) => {
        // addMessage in store has duplicate guard — safe to always dispatch
        dispatch('new_message', payload);
      })
      .on('broadcast', { event: 'message_deleted' }, ({ payload }) => {
        dispatch('message_deleted', payload);
      })
      .subscribe();

    convChannels.current[conversationId] = ch;
  };

  const unsubscribeFromConversation = (conversationId) => {
    const ch = convChannels.current[conversationId];
    if (ch) {
      ch.unsubscribe();
      delete convChannels.current[conversationId];
    }
  };

  // Called by the sender immediately after sendMessage() succeeds.
  // Delivers the message to all other users subscribed to this conversation.
  const broadcastToConversation = (conversationId, msg) => {
    const ch = convChannels.current[conversationId];
    if (ch) {
      ch.send({ type: 'broadcast', event: 'new_message', payload: msg });
    }
  };

  // Get or create a per-conversation typing channel
  const getTypingChannel = (conversationId) => {
    if (!typingChannels.current[conversationId]) {
      const ch = supabase
        .channel(`fc-typing-${conversationId}`)
        .on('broadcast', { event: 'typing' }, ({ payload }) => {
          dispatch('typing', payload);
        })
        .subscribe();
      typingChannels.current[conversationId] = ch;
    }
    return typingChannels.current[conversationId];
  };

  // socket.io-compatible API
  const on = (event, handler) => {
    if (!handlers.current[event]) handlers.current[event] = [];
    if (!handlers.current[event].includes(handler)) {
      handlers.current[event] = [...handlers.current[event], handler];
    }
  };

  const off = (event, handler) => {
    if (!handlers.current[event]) return;
    handlers.current[event] = handlers.current[event].filter((h) => h !== handler);
  };

  const emit = (event, data = {}) => {
    if (event === 'typing_start' || event === 'typing') {
      const ch = getTypingChannel(data.conversationId);
      ch.send({
        type: 'broadcast',
        event: 'typing',
        payload: { userId: user?.id, name: user?.name, conversationId: data.conversationId },
      });

    } else if (event === 'mark_delivered' && data.messageIds?.length) {
      // the rpc builder has no .catch() in this supabase-js version (calling it threw "undefined is not a function")
      Promise.resolve(supabase.rpc('fc_mark_messages_read', {
        p_conv_id: data.conversationId || '',
        p_msg_ids: data.messageIds,
      })).catch(() => {});

    } else if (event === 'call_initiate') {
      supabase.channel(`fc-calls-${data.calleeId}`).send({
        type: 'broadcast',
        event: 'incoming_call',
        payload: {
          callId: data.callId,
          callType: data.callType,
          callerId: user?.id,
          callerName: user?.name,
          callerAvatar: user?.avatar,
        },
      });

    } else if (event === 'call_answer') {
      supabase.channel(`fc-calls-${data.callerId}`).send({
        type: 'broadcast',
        event: 'call_answered',
        payload: { callId: data.callId },
      });

    } else if (event === 'call_reject') {
      supabase.channel(`fc-calls-${data.callerId}`).send({
        type: 'broadcast',
        event: 'call_rejected',
        payload: { callId: data.callId },
      });

    } else if (event === 'call_end') {
      const targetId = data.callerId || data.calleeId;
      if (targetId) {
        supabase.channel(`fc-calls-${targetId}`).send({
          type: 'broadcast',
          event: 'call_ended',
          payload: { callId: data.callId },
        });
      }
    }
  };

  return (
    <SocketContext.Provider value={{
      isConnected,
      onlineUsers,
      on,
      off,
      emit,
      socket: null,
      subscribeToConversation,
      unsubscribeFromConversation,
      broadcastToConversation,
    }}>
      {children}
    </SocketContext.Provider>
  );
};

export const useSocket = () => {
  const ctx = useContext(SocketContext);
  if (!ctx) throw new Error('useSocket must be used within SocketProvider');
  return ctx;
};
