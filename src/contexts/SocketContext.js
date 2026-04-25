/**
 * RealtimeContext (exported as SocketContext for backward compatibility)
 * Replaces socket.io with Supabase Realtime:
 *  - postgres_changes on familychat."Message" → 'new_message', 'message_deleted'
 *  - presence on a global channel → onlineUsers set
 *  - broadcast per-conversation → 'typing'
 */
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from './AuthContext';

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

  const dispatch = (event, payload) => {
    (handlers.current[event] || []).forEach((h) => {
      try { h(payload); } catch {}
    });
  };

  useEffect(() => {
    if (!user) {
      // Clean up on sign-out
      msgChannel.current?.unsubscribe();
      presenceChannel.current?.unsubscribe();
      Object.values(typingChannels.current).forEach((ch) => ch.unsubscribe());
      typingChannels.current = {};
      setIsConnected(false);
      setOnlineUsers(new Set());
      return;
    }

    // ── Message changes ──────────────────────────────────────────────
    msgChannel.current = supabase
      .channel('fc-messages')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'familychat', table: 'Message' },
        ({ new: msg }) => {
          dispatch('new_message', msg);
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'familychat', table: 'Message' },
        ({ new: msg }) => {
          if (msg.deletedForEveryone) {
            dispatch('message_deleted', { messageId: msg.id, forEveryone: true });
          }
        }
      )
      .subscribe((status) => {
        setIsConnected(status === 'SUBSCRIBED');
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

    return () => {
      msgChannel.current?.unsubscribe();
      presenceChannel.current?.unsubscribe();
      Object.values(typingChannels.current).forEach((ch) => ch.unsubscribe());
      typingChannels.current = {};
    };
  }, [user?.id]);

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
      // Update MessageStatus in DB asynchronously
      supabase
        .rpc('fc_mark_messages_read', {
          p_conv_id: data.conversationId || '',
          p_msg_ids: data.messageIds,
        })
        .catch(() => {});
    }
    // join_conversation / leave_conversation are no-ops with Supabase Realtime
    // (subscriptions are global and filtered by RLS)
  };

  return (
    <SocketContext.Provider value={{ isConnected, onlineUsers, on, off, emit, socket: null }}>
      {children}
    </SocketContext.Provider>
  );
};

export const useSocket = () => {
  const ctx = useContext(SocketContext);
  if (!ctx) throw new Error('useSocket must be used within SocketProvider');
  return ctx;
};
