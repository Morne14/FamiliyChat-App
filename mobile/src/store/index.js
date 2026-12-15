import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';

// Chats the person arranged themselves (sortOrder 1, 2, 3 ...) stay in that order; chats not arranged yet (new ones) sit above them, newest first
export const byChatOrder = (a, b) => {
  const x = a.sortOrder ?? null, y = b.sortOrder ?? null;
  if (x !== null && y !== null) return x - y;
  if (x !== null) return 1;
  if (y !== null) return -1;
  return new Date(b.lastMessageAt) - new Date(a.lastMessageAt);
};

export const useChatStore = create((set, get) => ({
  conversations: [],
  activeConversationId: null,
  messages: {}, // conversationId -> Message[]
  typingUsers: {}, // conversationId -> { userId, name }[]
  pinVersion: 0, // bumped after pin/unpin so an open chat refetches its pinned banner
  bumpPins: () => set((state) => ({ pinVersion: state.pinVersion + 1 })),

  setConversations: (conversations) => set({ conversations }),

  resetAll: () => set({ conversations: [], activeConversationId: null, messages: {}, typingUsers: {}, pinVersion: 0 }),

  setActiveConversation: (id) => set({ activeConversationId: id }),


  updateConversation: (id, updates) =>
    set((state) => ({
      conversations: state.conversations.map((c) =>
        c.id === id ? { ...c, ...updates } : c
      ),
    })),

  addConversation: (conversation) =>
    set((state) => ({
      conversations: [conversation, ...state.conversations.filter((c) => c.id !== conversation.id)],
    })),

  setMessages: (conversationId, messages) =>
    set((state) => ({
      messages: { ...state.messages, [conversationId]: messages },
    })),

  prependMessages: (conversationId, older) =>
    set((state) => ({
      messages: {
        ...state.messages,
        [conversationId]: [...older, ...(state.messages[conversationId] || [])],
      },
    })),

  addMessage: (conversationId, rawMessage) =>
    set((state) => {
      const existing = state.messages[conversationId] || [];
      // Realtime table rows (and messages sent via Forward/Share, which don't broadcast) carry no sender,
      // reactions or reply preview — group bubbles then said "Unknown" and replies "Replying to undefined".
      // Fill them from what we already have: the conversation's participants and the loaded messages.
      const conv = state.conversations.find((c) => c.id === conversationId);
      const message = { ...rawMessage };
      if (!message.sender) {
        const who = conv?.participants?.find((p) => p.userId === message.senderId)?.user;
        if (who) message.sender = { id: who.id, name: who.name, avatar: who.avatar };
      }
      if (!message.reactions) message.reactions = [];
      if (message.replyToId && !message.replyTo) {
        const target = existing.find((m) => m.id === message.replyToId);
        if (target) {
          message.replyTo = {
            id: target.id, type: target.type, content: target.content, mediaUrl: target.mediaUrl,
            sender: { name: target.sender?.name },
          };
        }
      }
      const alreadyExists = existing.some((m) => m.id === message.id);
      if (alreadyExists) return state;
      return {
        messages: { ...state.messages, [conversationId]: [...existing, message] },
        conversations: state.conversations.map((c) =>
          c.id === conversationId
            ? {
                ...c,
                lastMessage: message,
                lastMessageAt: message.createdAt,
                // Don't increment badge if user is actively viewing this conversation
                unreadCount: state.activeConversationId === conversationId
                  ? 0
                  : (c.unreadCount || 0) + 1,
              }
            : c
        ).sort(byChatOrder),
      };
    }),

  updateMessage: (conversationId, messageId, updates) =>
    set((state) => ({
      messages: {
        ...state.messages,
        [conversationId]: (state.messages[conversationId] || []).map((m) =>
          m.id === messageId ? { ...m, ...updates } : m
        ),
      },
    })),

  // Swap an optimistic temp message for the real server message (and refresh the chat-list preview)
  replaceMessage: (conversationId, tempId, real) =>
    set((state) => {
      const list = (state.messages[conversationId] || []).filter((m) => m.id !== real.id);
      const i = list.findIndex((m) => m.id === tempId);
      const merged = i === -1 ? [...list, real] : [...list.slice(0, i), real, ...list.slice(i + 1)];
      return {
        messages: { ...state.messages, [conversationId]: merged },
        conversations: state.conversations.map((c) => (c.id === conversationId
          ? { ...c, lastMessage: real, lastMessageAt: real.createdAt }
          : c)),
      };
    }),

  removeMessage: (conversationId, messageId) =>
    set((state) => ({
      messages: {
        ...state.messages,
        [conversationId]: (state.messages[conversationId] || []).filter((m) => m.id !== messageId),
      },
    })),

  setTyping: (conversationId, userId, name, isTyping) =>
    set((state) => {
      const current = state.typingUsers[conversationId] || [];
      const filtered = current.filter((t) => t.userId !== userId);
      return {
        typingUsers: {
          ...state.typingUsers,
          [conversationId]: isTyping ? [...filtered, { userId, name }] : filtered,
        },
      };
    }),

  clearUnread: (conversationId) =>
    set((state) => ({
      conversations: state.conversations.map((c) =>
        c.id === conversationId ? { ...c, unreadCount: 0 } : c
      ),
    })),
}));

export const useCallStore = create((set) => ({
  activeCall: null,
  setActiveCall: (call) => set({ activeCall: call }),
  clearCall: () => set({ activeCall: null }),
}));

// Chat list cache: the list opens instantly from the last copy on the phone while the fresh one loads.
// Emptied on logout (resetAll empties the list, which removes the copy).
const CONV_KEY = 'fc_cached_convs_v1';
export const hydrateConversations = async () => {
  try {
    const raw = await AsyncStorage.getItem(CONV_KEY);
    if (!raw || useChatStore.getState().conversations.length) return;
    const list = JSON.parse(raw);
    if (Array.isArray(list) && list.length) useChatStore.setState({ conversations: list });
  } catch { /* a bad cache is just ignored */ }
};
let saveTimer = null;
useChatStore.subscribe((state, prev) => {
  if (state.conversations === prev.conversations) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const list = useChatStore.getState().conversations;
    if (list.length) AsyncStorage.setItem(CONV_KEY, JSON.stringify(list)).catch(() => {});
    else AsyncStorage.removeItem(CONV_KEY).catch(() => {});
  }, 1500);
});
