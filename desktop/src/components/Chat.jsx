import React, { useCallback, useEffect, useRef, useState } from 'react';
import { supabase, uploadFile } from '../lib/supabase';
import { compressImage } from '../utils/imageCompress';
import {
  getConversations, getMessages, sendMessage, markRead, deleteMessage, editMessage, reactToMessage, starMessage, pinMessage, unpinMessage, getPinnedMessages, muteConversation, unmuteConversation, archiveConversation, unarchiveConversation, deleteConversation, blockUser, scheduleMessage, getScheduledMessages, cancelScheduledMessage,
} from '../api/chat.api';
import { updateLastSeen } from '../api/user.api';
import { formatConversationTime, getMessagePreview } from '../utils/formatters';
import Avatar from './Avatar';
import MessageList from './MessageList';
import Composer from './Composer';
import GroupInfo from './GroupInfo';
import NewChat from './NewChat';
import { saveMedia } from '../utils/download';
import { resolveMediaUrl } from '../utils/media';
import Settings from './Settings';
import { ScheduledListModal, formatWhen } from './Scheduled';
import Status from './Status';
import Planner from './Planner';
import Home from './Home';
import Cookbook from './Cookbook';
import Boards from './Boards';
import Money from './Money';
import { syncTimeZone, setChatOrder, resetChatOrder } from '../api/chat.api';

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const PAGE = 60;       // messages loaded when a chat opens
const OLDER_PAGE = 40; // messages per "scroll up" page

// Union of what we already have and a freshly fetched page, newest data winning, oldest-first.
const mergeMessages = (prev = [], fresh = []) => {
  const map = new Map(prev.map((m) => [m.id, m]));
  fresh.forEach((m) => map.set(m.id, { ...map.get(m.id), ...m }));
  return [...map.values()].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
};
const isFocused = async () => (window.desktop ? window.desktop.isFocused() : document.hasFocus());

export default function Chat({ me, onSignOut, onMeChange = () => {} }) {
  const [conversations, setConversations] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState({});     // convId -> Message[]
  const [search, setSearch] = useState('');
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [lightbox, setLightbox] = useState(null);
  const [showInfo, setShowInfo] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showStatus, setShowStatus] = useState(false);
  const [showPlanner, setShowPlanner] = useState(false);
  const [showHome, setShowHome] = useState(false);
  const [showCookbook, setShowCookbook] = useState(false);
  const [showBoards, setShowBoards] = useState(false);
  const [showMoney, setShowMoney] = useState(false);
  useEffect(() => { syncTimeZone(); }, []);
  const [menu, setMenu] = useState(null);            // { x, y, conv } context menu for a chat
  const [showArchived, setShowArchived] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [pinned, setPinned] = useState([]);
  const [scheduled, setScheduled] = useState([]);
  const [showScheduled, setShowScheduled] = useState(false);
  const [hasMore, setHasMore] = useState({});          // convId -> more history available
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [toast, setToast] = useState('');
  const messagesRef = useRef({});
  const resyncRef = useRef(() => {});
  const realtimeWasDown = useRef(false);
  const activeIdRef = useRef(null);
  // Needed because notify() runs inside a realtime handler captured in a
  // useEffect with a stable dep array — without a ref it would always see
  // the empty [] conversations had at mount, never the real list.
  const conversationsRef = useRef([]);

  useEffect(() => { activeIdRef.current = activeId; }, [activeId]);
  useEffect(() => { conversationsRef.current = conversations; }, [conversations]);
  useEffect(() => { messagesRef.current = messages; }, [messages]);

  const flash = (msg) => { setToast(msg); setTimeout(() => setToast(''), 2500); };

  const active = conversations.find((c) => c.id === activeId) || null;
  const activeMessages = messages[activeId] || [];

  const displayOf = useCallback((conv) => {
    if (!conv) return { name: '', avatar: null };
    if (conv.isGroup) return { name: conv.name, avatar: conv.icon };
    const other = conv.participants?.find((p) => p.userId !== me.id);
    return { name: other?.user?.name || 'Chat', avatar: other?.user?.avatar };
  }, [me.id]);

  const loadConversations = useCallback(async () => {
    try {
      const data = await getConversations();
      const list = Array.isArray(data) ? data : [];
      // The database's live-update feed can't deliver to signed-in users (they have no read permission on the
      // tables), so new messages are discovered by polling. A conversation whose newest message changed and
      // wasn't sent by me is a new message: raise a notification unless I'm looking at that very chat.
      const prev = conversationsRef.current;
      if (prev.length) {
        for (const c of list) {
          const before = prev.find((x) => x.id === c.id);
          const last = c.lastMessage;
          if (!last || last.senderId === me.id || before?.lastMessage?.id === last.id) continue;
          if (before === undefined && prev.length === 0) continue;
          const sender = c.participants?.find((p) => p.userId === last.senderId)?.user;
          if (c.id === activeIdRef.current && (await isFocused())) continue;
          notify(c.id, { ...last, sender: { name: sender?.name } });
        }
      }
      conversationsRef.current = list;
      setConversations(list);
      return list;
    } catch { return []; }
  }, [me.id]);

  // initial load + keep lastSeen fresh
  useEffect(() => {
    loadConversations();
    updateLastSeen().catch(() => {});
    const t = setInterval(() => updateLastSeen().catch(() => {}), 2 * 60 * 1000);
    return () => clearInterval(t);
  }, [loadConversations]);

  const loadPinned = useCallback(async (id) => {
    try {
      const p = await getPinnedMessages(id);
      if (activeIdRef.current === id) setPinned(Array.isArray(p) ? p : []);
    } catch { if (activeIdRef.current === id) setPinned([]); }
  }, []);

  const loadScheduled = useCallback(async (id) => {
    try {
      const l = await getScheduledMessages(id);
      if (activeIdRef.current === id) setScheduled(Array.isArray(l) ? l : []);
    } catch { if (activeIdRef.current === id) setScheduled([]); }
  }, []);

  // Reload the list when the chat changes, and again right after the next scheduled message is due
  useEffect(() => { setScheduled([]); if (activeId) loadScheduled(activeId); }, [activeId, loadScheduled]);
  useEffect(() => {
    if (!activeId || !scheduled.length) return undefined;
    const next = Math.min(...scheduled.map((x) => new Date(x.scheduledFor).getTime()));
    const wait = Math.max(3000, next - Date.now() + 8000);
    if (wait > 24 * 3600e3) return undefined;
    const t = setTimeout(() => { loadScheduled(activeId); resyncRef.current(); }, wait);
    return () => clearTimeout(t);
  }, [scheduled, activeId, loadScheduled]);

  const openConversation = useCallback(async (id) => {
    setActiveId(id);
    activeIdRef.current = id;
    setShowInfo(false);
    setReplyTo(null);
    setPinned([]);
    setLoadingMsgs(true);
    try {
      const data = await getMessages(id, null, PAGE);
      const list = Array.isArray(data) ? data : [];
      setMessages((m) => ({ ...m, [id]: list }));
      setHasMore((h) => ({ ...h, [id]: list.length >= PAGE }));
      const unread = list.filter((x) => x.senderId !== me.id).map((x) => x.id);
      if (unread.length) markRead(id, unread).catch(() => {});
      setConversations((cs) => cs.map((c) => (c.id === id ? { ...c, unreadCount: 0 } : c)));
      loadPinned(id);
    } catch {
      setMessages((m) => ({ ...m, [id]: [] }));
    } finally {
      setLoadingMsgs(false);
    }
  }, [me.id, loadPinned]);

  // Scrolled to the top of the loaded history: fetch the page before it (only the newest 60 were ever reachable).
  const loadOlder = async () => {
    const id = activeIdRef.current;
    const list = messagesRef.current[id] || [];
    if (!id || !list.length || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const data = await getMessages(id, list[0].createdAt, OLDER_PAGE);
      const older = Array.isArray(data) ? data : [];
      setMessages((m) => ({ ...m, [id]: mergeMessages(m[id], older) }));
      setHasMore((h) => ({ ...h, [id]: older.length >= OLDER_PAGE }));
    } catch { /* leave hasMore as is so a later scroll retries */ }
    setLoadingOlder(false);
  };

  // After the laptop sleeps or the network drops nothing is pushed to us, so catch up whenever the window is
  // focused again, the network returns, or the realtime connection is re-established.
  resyncRef.current = async (light = false) => {
    loadConversations();
    if (!light) updateLastSeen().catch(() => {});
    const id = activeIdRef.current;
    if (!id) return;
    try {
      const data = await getMessages(id, null, PAGE);
      const list = Array.isArray(data) ? data : [];
      setMessages((m) => ({ ...m, [id]: mergeMessages(m[id], list) }));
      const unread = list.filter((x) => x.senderId !== me.id).map((x) => x.id);
      if (unread.length && (await isFocused())) markRead(id, unread).catch(() => {});
      if (!light) loadPinned(id);
    } catch { /* offline: the next trigger retries */ }
  };
  useEffect(() => {
    const go = () => resyncRef.current(false);
    window.addEventListener('focus', go);
    window.addEventListener('online', go);
    // Safety net / main delivery path: poll every 10s (see loadConversations for why)
    const timer = setInterval(() => resyncRef.current(true), 10000);
    return () => { window.removeEventListener('focus', go); window.removeEventListener('online', go); clearInterval(timer); };
  }, []);

  // ── realtime: new messages, edits/deletes, reactions ──────────────────────
  useEffect(() => {
    const channel = supabase
      .channel('fc-desktop')
      .on('postgres_changes', { event: 'INSERT', schema: 'familychat', table: 'Message' },
        async ({ new: row }) => {
          const convId = row.conversationId;
          const mine = row.senderId === me.id;   // sent from another device of mine (e.g. my phone)

          // Pull the full row (the raw payload has no sender/reactions)
          try {
            const fresh = await getMessages(convId, null, 1);
            const msg = fresh?.[fresh.length - 1];
            if (msg) {
              setMessages((m) => {
                const list = m[convId];
                if (!list) return m;                     // chat not loaded yet: it loads on open
                if (list.some((x) => x.id === msg.id)) return m;
                return { ...m, [convId]: [...list, msg] };
              });
              if (!mine) {
                // Reading the open chat: mark it read so the unread badge doesn't reappear after the refresh
                if (convId === activeIdRef.current && (await isFocused())) {
                  await markRead(convId, [msg.id]).catch(() => {});
                } else {
                  notify(convId, msg);
                }
              }
            }
          } catch {}
          loadConversations();
        })
      .on('postgres_changes', { event: 'UPDATE', schema: 'familychat', table: 'Message' },
        ({ new: row }) => {
          setMessages((m) => {
            const list = m[row.conversationId];
            if (!list) return m;
            return {
              ...m,
              [row.conversationId]: list.map((x) => (x.id === row.id
                ? { ...x, content: row.content, deletedForEveryone: row.deletedForEveryone }
                : x)),
            };
          });
        })
      .on('postgres_changes', { event: '*', schema: 'familychat', table: 'MessageReaction' },
        async ({ eventType, new: row, old }) => {
          const rec = eventType === 'DELETE' ? old : row;
          const convId = activeIdRef.current;
          if (!rec?.messageId || !convId) return;
          try {
            const fresh = await getMessages(convId, null, 60);
            const updated = fresh.find((x) => x.id === rec.messageId);
            if (updated) {
              setMessages((m) => ({
                ...m,
                [convId]: (m[convId] || []).map((x) =>
                  (x.id === rec.messageId ? { ...x, reactions: updated.reactions || [] } : x)),
              }));
            }
          } catch {}
        })
      .on('postgres_changes', { event: '*', schema: 'familychat', table: 'MessageStatus' },
        async ({ new: row }) => {
          // Someone read one of my messages. _read depends on ALL other
          // participants having read it (group semantics), which only the server
          // can compute, so refetch rather than guessing locally. Desktop never
          // showed read ticks at all before this.
          const convId = activeIdRef.current;
          if (!row?.messageId || !convId) return;
          try {
            const fresh = await getMessages(convId, null, 60);
            const updated = fresh.find((x) => x.id === row.messageId);
            if (updated && updated.senderId === me.id) {
              setMessages((m) => ({
                ...m,
                [convId]: (m[convId] || []).map((x) =>
                  (x.id === row.messageId ? { ...x, _read: updated._read } : x)),
              }));
            }
          } catch {}
        })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          if (realtimeWasDown.current) { realtimeWasDown.current = false; resyncRef.current(); }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          realtimeWasDown.current = true;
        }
      });

    return () => { supabase.removeChannel(channel); };
  }, [me.id, loadConversations]);

  const notifiedRef = useRef(new Set());
  const notify = async (convId, msg) => {
    try {
      if (msg.id) {
        if (notifiedRef.current.has(msg.id)) return;
        notifiedRef.current.add(msg.id);
      }
      const focused = window.desktop ? await window.desktop.isFocused() : document.hasFocus();
      if (focused && convId === activeIdRef.current) return;
      const senderName = msg.sender?.name || 'Someone';
      const conv = conversationsRef.current.find((c) => c.id === convId);
      // Respect muted chats and the notification switches from Settings (these were ignored before)
      if (conv?.isMuted || me.notifyMessages === false || (conv?.isGroup && me.notifyGroups === false)) return;
      // WhatsApp-style: group messages say "Sender in Group", DMs just say "Sender" —
      // previously every notification said just the sender's name, giving no way to
      // tell which group it came from.
      const title = conv?.isGroup && conv.name ? `${senderName} in ${conv.name}` : senderName;
      const body = getMessagePreview(msg) || 'New message';
      if (window.desktop) {
        window.desktop.notify(title, body, convId);
        window.desktop.flash();
      } else if ('Notification' in window && Notification.permission === 'granted') {
        const n = new Notification(title, { body });
        n.onclick = () => openConversation(convId);
      }
    } catch {}
  };

  // Clicking the native OS notification (electron main.js) jumps to the
  // conversation it was for — previously it only ever focused the window.
  useEffect(() => {
    if (!window.desktop?.onNotificationClick) return;
    return window.desktop.onNotificationClick((convId) => openConversation(convId));
  }, [openConversation]);

  // ── actions ───────────────────────────────────────────────────────────────
  // Optimistic send: the message appears at once (clock icon, local preview for photos) and the compress + upload +
  // server call run behind it. A failure leaves "Not sent / Retry / Delete" on the bubble instead of an alert.
  const pendingRef = useRef(new Map()); // tempId -> { convId, payload }
  const patchMsg = (convId, id, patch) =>
    setMessages((m) => ({ ...m, [convId]: (m[convId] || []).map((x) => (x.id === id ? { ...x, ...patch } : x)) }));

  const runSend = async (tempId) => {
    const job = pendingRef.current.get(tempId);
    if (!job) return;
    const { convId, payload } = job;
    patchMsg(convId, tempId, { status: 'sending' });
    try {
      let mediaUrl;
      let mediaType = payload.mediaType;
      if (payload.file) {
        const f = payload.type === 'IMAGE' ? await compressImage(payload.file) : payload.file;
        const uid = (await supabase.auth.getUser()).data.user.id;
        const ext = (f.type === 'image/jpeg' && payload.type === 'IMAGE') ? 'jpg' : ((f.name.split('.').pop() || 'bin').toLowerCase());
        mediaUrl = await uploadFile('familychat-media', `messages/${uid}/${Date.now()}.${ext}`, f, f.type);
        mediaType = f.type;
      }
      const sent = await sendMessage(convId, {
        type: payload.type || 'TEXT',
        content: payload.text || null,
        mediaUrl: mediaUrl || undefined,
        mediaType: mediaType || undefined,
        replyToId: payload.replyToId,
      });
      pendingRef.current.delete(tempId);
      const r = payload.reply;
      const withReply = r && !sent.replyTo
        ? { ...sent, replyTo: { id: r.id, type: r.type, content: r.content, sender: { name: r.sender?.name } } }
        : sent;
      setMessages((m) => ({ ...m, [convId]: mergeMessages((m[convId] || []).filter((x) => x.id !== tempId), [withReply]) }));
      if (payload.localUrl) URL.revokeObjectURL(payload.localUrl);
      loadConversations();
    } catch {
      patchMsg(convId, tempId, { status: 'failed' });
    }
  };

  const handleSend = ({ text, type, file, mediaType }) => {
    if (!activeId) return;
    const tempId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const localUrl = file ? URL.createObjectURL(file) : null;
    const reply = replyTo;
    pendingRef.current.set(tempId, { convId: activeId, payload: { text, type, file, mediaType, localUrl, replyToId: reply?.id, reply } });
    setMessages((m) => ({
      ...m,
      [activeId]: mergeMessages(m[activeId], [{
        id: tempId, conversationId: activeId, senderId: me.id, type: type || 'TEXT', content: text || null,
        mediaUrl: localUrl, mediaType: mediaType || null, createdAt: new Date().toISOString(), reactions: [],
        sender: { id: me.id, name: me.name, avatar: me.avatar },
        replyTo: reply ? { id: reply.id, type: reply.type, content: reply.content, sender: { name: reply.sender?.name } } : null,
        status: 'sending',
      }]),
    }));
    setReplyTo(null);
    runSend(tempId);
  };
  const handleRetry = (msg) => runSend(msg.id);
  const handleDiscard = (msg) => {
    pendingRef.current.delete(msg.id);
    setMessages((m) => ({ ...m, [msg.conversationId]: (m[msg.conversationId] || []).filter((x) => x.id !== msg.id) }));
  };

  const handleStar = async (msg) => {
    try { await starMessage(msg.id); flash('Message starred'); } catch (e) { flash(e.message || 'Could not star'); }
  };

  const handlePin = async (msg) => {
    try { await pinMessage(activeId, msg.id); await loadPinned(activeId); flash('Message pinned'); } catch (e) { flash(e.message || 'Could not pin'); }
  };

  const handleUnpin = async () => {
    const top = pinned[0];
    if (!top) return;
    if (!window.confirm('Pinned by ' + (top.senderName || 'someone') + ':\n\n' + (getMessagePreview(top) || '[media]') + '\n\nUnpin this message?')) return;
    try { await unpinMessage(activeId, top.id); await loadPinned(activeId); } catch (e) { flash(e.message || 'Could not unpin'); }
  };

  const handleReact = async (msg, emoji) => {
    const current = msg.reactions || [];
    const mine = current.find((r) => r.userId === me.id);
    const others = current.filter((r) => r.userId !== me.id);
    const next = mine?.emoji === emoji ? others : [...others, { emoji, userId: me.id }];
    setMessages((m) => ({
      ...m,
      [activeId]: (m[activeId] || []).map((x) => (x.id === msg.id ? { ...x, reactions: next } : x)),
    }));
    try { await reactToMessage(msg.id, emoji); } catch {
      setMessages((m) => ({
        ...m,
        [activeId]: (m[activeId] || []).map((x) => (x.id === msg.id ? { ...x, reactions: current } : x)),
      }));
    }
  };

  const handleEdit = async (msg, content) => {
    await editMessage(msg.id, content);
    setMessages((m) => ({
      ...m,
      [activeId]: (m[activeId] || []).map((x) => (x.id === msg.id ? { ...x, content } : x)),
    }));
  };

  const handleDelete = async (msg) => {
    await deleteMessage(msg.id, true);
    setMessages((m) => ({
      ...m,
      [activeId]: (m[activeId] || []).map((x) =>
        (x.id === msg.id ? { ...x, deletedForEveryone: true, content: null } : x)),
    }));
  };

  // Mute / archive / block / exit, from the chat's right-click (or ⋯) menu
  const chatAction = async (conv, action) => {
    setMenu(null);
    const name = displayOf(conv).name;
    try {
      if (action === 'mute') { await (conv.isMuted ? unmuteConversation(conv.id) : muteConversation(conv.id, null)); }
      else if (action === 'up' || action === 'down') {
        // Arrange chats: swap with the neighbour in my own list (your order only; nobody else's changes)
        const ids = visible.map((c) => c.id);
        const i = ids.indexOf(conv.id); const j = action === 'up' ? i - 1 : i + 1;
        if (i < 0 || j < 0 || j >= ids.length) return;
        [ids[i], ids[j]] = [ids[j], ids[i]];
        const rest = conversations.filter((c) => !ids.includes(c.id)).map((c) => c.id);
        await setChatOrder([...ids, ...rest]);
      } else if (action === 'reset-order') { await resetChatOrder(); }
      else if (action === 'archive') { await (conv.isArchived ? unarchiveConversation(conv.id) : archiveConversation(conv.id)); }
      else if (action === 'block') {
        const other = conv.participants?.find((p) => p.userId !== me.id);
        if (!other || !window.confirm(`Block ${name}? They will no longer be able to message you.`)) return;
        await blockUser(other.userId);
        flash(`${name} blocked`);
      } else if (action === 'exit') {
        const q = conv.isGroup ? `Leave "${name}"? You will stop receiving its messages.` : `Remove "${name}" from your chats? Messages stay for others.`;
        if (!window.confirm(q)) return;
        await deleteConversation(conv.id);
        if (activeIdRef.current === conv.id) { setActiveId(null); activeIdRef.current = null; }
      }
      await loadConversations();
    } catch (e) { flash(e.message || 'That didn’t work'); }
  };

  // Unread total (muted chats excluded) for the tray tooltip
  useEffect(() => {
    const total = conversations.reduce((n, c) => n + (c.isMuted ? 0 : (c.unreadCount || 0)), 0);
    window.desktop?.setUnread?.(total);
    document.title = total > 0 ? `(${total}) FamilyChat` : 'FamilyChat';
  }, [conversations]);

  // Lightbox: step through every photo/video in the open chat (arrow keys or the < > buttons)
  const stepLightbox = async (dir) => {
    const list = (messagesRef.current[activeId] || []).filter((m) => (m.type === 'IMAGE' || m.type === 'VIDEO') && m.mediaUrl && !String(m.id).startsWith('tmp'));
    const i = list.findIndex((m) => m.mediaUrl === lightbox?.key);
    const n = list[i + dir];
    if (i < 0 || !n) return;
    const url = await resolveMediaUrl(n.mediaUrl);
    setLightbox({ url, type: n.type, name: n.mediaUrl.split('/').pop(), key: n.mediaUrl });
  };

  // Escape closes whatever is on top
  useEffect(() => {
    const onKey = (e) => {
      if (lightbox && e.key === 'ArrowLeft') { stepLightbox(-1); return; }
      if (lightbox && e.key === 'ArrowRight') { stepLightbox(1); return; }
      if (e.key !== 'Escape') return;
      if (lightbox) setLightbox(null);
      else if (menu) setMenu(null);
      else if (showSettings) setShowSettings(false);
      else if (showStatus) setShowStatus(false);
      else if (showNew) setShowNew(false);
      else if (showInfo) setShowInfo(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox, activeId, menu, showSettings, showStatus, showNew, showInfo]);

  const visible = conversations.filter((c) => (showArchived ? c.isArchived : !c.isArchived));
  const archivedCount = conversations.filter((c) => c.isArchived).length;

  const filtered = search.trim()
    ? conversations.filter((c) =>
      (displayOf(c).name || '').toLowerCase().includes(search.trim().toLowerCase()))
    : visible;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="sidebar-head">
          <Avatar uri={me.avatar} name={me.name} size={38} />
          <div className="sidebar-title" title={me.name}>Chats</div>
          <button className="icon-btn" title="Planner" onClick={() => setShowPlanner(true)}>📅</button>
          <button className="icon-btn" title="Family cookbook" onClick={() => setShowCookbook(true)}>🍳</button>
          <button className="icon-btn" title="Boards (dreams and whiteboards)" onClick={() => setShowBoards(true)}>🖼️</button>
          <button className="icon-btn" title="Money and budget" onClick={() => setShowMoney(true)}>💰</button>
          {!me.isChild && <button className="icon-btn" title="Home: alarm, cameras, lights" onClick={() => setShowHome(true)}>🏠</button>}
          <button className="icon-btn" title="Status" onClick={() => setShowStatus(true)}>◔</button>
          <button className="icon-btn" title="New chat or group" onClick={() => setShowNew(true)}>＋</button>
          <button className="icon-btn" title="Settings" onClick={() => setShowSettings(true)}>⚙</button>
          <button className="icon-btn" title="Sign out" onClick={onSignOut}>⏻</button>
        </div>
        <div className="search-wrap">
          <input
            className="search"
            placeholder="Search chats"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="conv-list">
          {filtered.length === 0 && <div className="empty" style={{ padding: 24 }}>{showArchived ? 'No archived chats' : 'No chats'}</div>}
          {filtered.map((c) => {
            const { name, avatar } = displayOf(c);
            return (
              <div
                key={c.id}
                className={`conv${c.id === activeId ? ' active' : ''}`}
                onClick={() => openConversation(c.id)}
                onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, conv: c }); }}
              >
                <Avatar uri={avatar} name={name} size={46} />
                <div className="conv-body">
                  <div className="conv-row">
                    <span className="conv-name">{name}</span>
                    <span className="conv-time">{formatConversationTime(c.lastMessageAt)}</span>
                  </div>
                  <div className="conv-row">
                    <span className="conv-preview">{getMessagePreview(c.lastMessage) || 'Start chatting'}</span>
                    {c.isMuted && <span title="Muted">🔕</span>}
                    {c.unreadCount > 0 && <span className={c.isMuted ? 'badge muted' : 'badge'}>{c.unreadCount}</span>}
                    <button className="conv-more" title="More" onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom, conv: c }); }}>⋯</button>
                  </div>
                </div>
              </div>
            );
          })}
          {!search.trim() && (archivedCount > 0 || showArchived) && (
            <div className="conv archived-row" onClick={() => setShowArchived((v) => !v)}>
              <span>{showArchived ? '← Back to chats' : `📥 Archived (${archivedCount})`}</span>
            </div>
          )}
        </div>
      </aside>

      <main className="chat">
        {!active ? (
          <div className="empty">
            <div style={{ fontSize: 40 }}>💬</div>
            <div>Select a chat to start messaging</div>
          </div>
        ) : (
          <>
            <div className="chat-head clickable" title="Chat info" onClick={() => setShowInfo(true)}>
              <Avatar {...{ uri: displayOf(active).avatar, name: displayOf(active).name }} size={40} />
              <div>
                <div className="chat-title">{displayOf(active).name}</div>
                <div className="chat-sub">
                  {active.isGroup ? (active.participants?.length === 1 && active.name === 'Saved messages' ? 'Just you · private notes' : `${active.participants?.length || 0} members`) : ((active.participants || []).some((p) => p.user?.isBot) ? 'bot' : '')}
                </div>
              </div>
            </div>

            {pinned.length > 0 && (
              <div className="pin-bar" onClick={handleUnpin} title="Click to unpin">
                <span>📌</span>
                <span className="pin-text">{getMessagePreview(pinned[0]) || `[${(pinned[0].type || 'message').toLowerCase()}]`}</span>
                {pinned.length > 1 && <span className="info-dim">{pinned.length}</span>}
              </div>
            )}

            <MessageList
              messages={activeMessages}
              me={me}
              isGroup={!!active.isGroup}
              loading={loadingMsgs}
              quickReactions={QUICK_REACTIONS}
              onReact={handleReact}
              onEdit={handleEdit}
              onDelete={handleDelete}
              onOpenMedia={setLightbox}
              onReply={setReplyTo}
              onStar={handleStar}
              onPin={handlePin}
              onRetry={handleRetry}
              onDiscard={handleDiscard}
              hasMore={!!hasMore[activeId]}
              loadingOlder={loadingOlder}
              onLoadOlder={loadOlder}
            />

            {scheduled.length > 0 && (
              <div className="pin-bar" onClick={() => setShowScheduled(true)} title="View or cancel scheduled messages">
                <span>⏰</span>
                <span className="pin-text">{scheduled.length} scheduled · next {formatWhen(new Date(scheduled[0].scheduledFor))}</span>
              </div>
            )}
            <Composer onSend={handleSend} replyTo={replyTo} onCancelReply={() => setReplyTo(null)}
              onSchedule={async (text, when) => { await scheduleMessage(activeId, text, when, replyTo?.id); setReplyTo(null); await loadScheduled(activeId); }} />
            {showScheduled && (
              <ScheduledListModal items={scheduled} onClose={() => setShowScheduled(false)}
                onCancel={async (it) => {
                  if (!window.confirm('Cancel this scheduled message?\n\n' + it.content)) return;
                  try { await cancelScheduledMessage(it.id); } catch (e) { flash(e.message || 'Could not cancel'); }
                  loadScheduled(activeId);
                }} />
            )}
          </>
        )}
      </main>

      {showSettings && (
        <Settings me={me} onClose={() => setShowSettings(false)} onMeChange={onMeChange}
          groups={conversations.filter((c) => c.isGroup && c.name !== 'Saved messages' && (c.participants || []).some((p) => p.userId === me.id && p.role === 'ADMIN'))}
          onOpenChat={async (id) => { setShowSettings(false); await loadConversations(); openConversation(id); }} />
      )}
      {showPlanner && <Planner me={me} onClose={() => setShowPlanner(false)} />}
      {showHome && <Home onClose={() => setShowHome(false)} />}
      {showCookbook && <Cookbook onClose={() => setShowCookbook(false)} />}
      {showBoards && <Boards onClose={() => setShowBoards(false)} />}
      {showMoney && <Money onClose={() => setShowMoney(false)} />}
      {showStatus && <Status me={me} onClose={() => setShowStatus(false)} />}

      {menu && (
        <div className="menu-backdrop" onClick={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null); }}>
          <div className="ctx-menu" style={{ left: Math.min(menu.x, window.innerWidth - 210), top: Math.min(menu.y, window.innerHeight - 280) }}
            onClick={(e) => e.stopPropagation()}>
            <button onClick={() => chatAction(menu.conv, 'mute')}>{menu.conv.isMuted ? '🔔 Unmute notifications' : '🔕 Mute notifications'}</button>
            {!search.trim() && <button onClick={() => chatAction(menu.conv, 'up')}>⬆ Move up</button>}
            {!search.trim() && <button onClick={() => chatAction(menu.conv, 'down')}>⬇ Move down</button>}
            <button onClick={() => chatAction(menu.conv, 'reset-order')}>↺ Reset chat order</button>
            <button onClick={() => chatAction(menu.conv, 'archive')}>{menu.conv.isArchived ? '📤 Unarchive chat' : '📥 Archive chat'}</button>
            {!menu.conv.isGroup && <button onClick={() => chatAction(menu.conv, 'block')}>⛔ Block {displayOf(menu.conv).name}</button>}
            <button className="danger" onClick={() => chatAction(menu.conv, 'exit')}>{menu.conv.isGroup ? '🚪 Exit group' : '🗑 Delete chat'}</button>
          </div>
        </div>
      )}

      {showNew && (
        <NewChat
          onClose={() => setShowNew(false)}
          onOpened={async (id) => { setShowNew(false); await loadConversations(); await openConversation(id); }}
        />
      )}

      {toast && <div className="toast">{toast}</div>}

      {showInfo && active && (
        <GroupInfo
          conv={active}
          me={me}
          onClose={() => setShowInfo(false)}
          onChanged={loadConversations}
          onLeft={async () => { setShowInfo(false); setActiveId(null); await loadConversations(); }}
        />
      )}

      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox(null)}>
          <div className="lightbox-bar" onClick={(e) => e.stopPropagation()}>
            <button className="info-btn" onClick={() => saveMedia(lightbox.url, lightbox.name).catch(() => window.alert('Could not save this file. Please try again.'))}>
              ⬇ Save
            </button>
            <button className="icon-btn" title="Close" onClick={() => setLightbox(null)}>✕</button>
          </div>
          <button className="lb-nav lb-prev" onClick={(e) => { e.stopPropagation(); stepLightbox(-1); }}>‹</button>
          <button className="lb-nav lb-next" onClick={(e) => { e.stopPropagation(); stepLightbox(1); }}>›</button>
          {lightbox.type === 'VIDEO'
            ? <video src={lightbox.url} controls autoPlay onClick={(e) => e.stopPropagation()} />
            : <img src={lightbox.url} alt="" onClick={(e) => e.stopPropagation()} />}
        </div>
      )}
    </div>
  );
}
