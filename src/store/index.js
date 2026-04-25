import { create } from 'zustand';

export const useChatStore = create((set, get) => ({
  conversations: [],
  activeConversationId: null,
  messages: {}, // conversationId -> Message[]
  typingUsers: {}, // conversationId -> { userId, name }[]

  setConversations: (conversations) => set({ conversations }),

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

  addMessage: (conversationId, message) =>
    set((state) => {
      const existing = state.messages[conversationId] || [];
      const alreadyExists = existing.some((m) => m.id === message.id);
      if (alreadyExists) return state;
      return {
        messages: { ...state.messages, [conversationId]: [...existing, message] },
        conversations: state.conversations.map((c) =>
          c.id === conversationId
            ? { ...c, lastMessage: message, lastMessageAt: message.createdAt, unreadCount: (c.unreadCount || 0) + 1 }
            : c
        ).sort((a, b) => new Date(b.lastMessageAt) - new Date(a.lastMessageAt)),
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
