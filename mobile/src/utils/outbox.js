import { useChatStore } from '../store';
import { sendMessage } from '../api/chat.api';

// Optimistic sending: the message appears in the chat the instant you tap send (with a clock), and is swapped for
// the real server message when it lands. Before, nothing showed until the whole upload + server round trip had
// finished, so every send felt frozen — especially photos.
const pending = new Map(); // tempId -> { conversationId, payload }
let seq = 0;

const run = async (tempId, broadcast) => {
  const p = pending.get(tempId);
  if (!p) return null;
  const store = useChatStore.getState();
  store.updateMessage(p.conversationId, tempId, { status: 'sending', error: null });
  try {
    let real = await sendMessage(p.conversationId, p.payload);
    pending.delete(tempId);
    // The server's reply to "send" has no quoted-message preview; keep the one we already showed on the temp bubble
    const rp = p.payload.replyPreview;
    if (rp && !real.replyTo) {
      real = { ...real, replyTo: { id: rp.id, type: rp.type, content: rp.content, sender: { name: rp.sender?.name } } };
    }
    store.replaceMessage(p.conversationId, tempId, real);
    broadcast?.(p.conversationId, real);
    return real;
  } catch (e) {
    store.updateMessage(p.conversationId, tempId, { status: 'failed', error: e?.message || 'Could not send' });
    return null;
  }
};

export const sendOptimistic = (conversationId, payload, { user, broadcast } = {}) => {
  const tempId = `tmp-${Date.now()}-${seq++}`;
  const reply = payload.replyPreview;
  useChatStore.getState().addMessage(conversationId, {
    id: tempId,
    conversationId,
    senderId: user.id,
    type: payload.type === 'VOICE' ? 'AUDIO' : (payload.type || 'TEXT'),
    content: payload.content || null,
    mediaUrl: payload.media?.uri || null,   // the local file: shows immediately, no signing needed
    mediaType: payload.media?.mimeType || null,
    createdAt: new Date().toISOString(),
    replyToId: payload.replyToId || null,
    replyTo: reply ? { id: reply.id, type: reply.type, content: reply.content, sender: { name: reply.sender?.name } } : null,
    reactions: [],
    sender: { id: user.id, name: user.name, avatar: user.avatar },
    status: 'sending',
    _read: false,
  });
  pending.set(tempId, { conversationId, payload });
  return run(tempId, broadcast);
};

export const retrySend = (tempId, broadcast) => run(tempId, broadcast);

export const discardPending = (conversationId, tempId) => {
  pending.delete(tempId);
  useChatStore.getState().removeMessage(conversationId, tempId);
};
