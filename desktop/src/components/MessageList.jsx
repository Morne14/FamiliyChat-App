import React, { useEffect, useRef, useState } from 'react';
import { formatMessageTime, formatDateSeparator, isSameDay } from '../utils/formatters';
import { useSignedUrl } from '../utils/media';
import { getMessagePreview } from '../utils/formatters';
import { parseBotHtml } from '../utils/richText';
import JarvisCard, { jarvisCardFor } from './JarvisCard';
import { saveMedia, fileNameFor } from '../utils/download';
import { jarvisAsk, jarvisDecide, splitJarvisMarkers, homeAlertPhoto, JARVIS_ID } from '../api/chat.api';

const DECIDED = { done: '✓ Approved', cancelled: 'Cancelled', expired: 'Expired', denied: 'Not allowed', failed: 'Didn’t work', other: 'Only the person who asked can approve this' };
// Approve / Cancel under a Jarvis reply that wants to do something. The server checks who may decide.
// camera picture attached to a home alert ([[jarvis-photo:ID]]); adults only, kept 30 days
function JarvisPhoto({ photoId }) {
  const [p, setP] = useState(null);
  const [err, setErr] = useState(null);
  const [big, setBig] = useState(false);
  useEffect(() => {
    let alive = true;
    homeAlertPhoto(photoId)
      .then((x) => { if (alive) (x ? setP(x) : setErr('Picture no longer kept (30 days)')); })
      .catch((e) => { if (alive) setErr(/adult/i.test(e.message) ? 'Only adults can see home pictures' : 'Couldn’t load the picture'); });
    return () => { alive = false; };
  }, [photoId]);
  if (err) return <div style={{ fontStyle: 'italic', opacity: 0.7, marginTop: 6 }}>📷 {err}</div>;
  if (!p) return <div style={{ width: 320, height: 180, marginTop: 6, borderRadius: 8, background: 'rgba(128,128,128,0.2)' }} />;
  const src = `data:image/jpeg;base64,${p.jpeg}`;
  return (
    <>
      <img src={src} alt={`Picture from ${p.camera}`} title="Click to enlarge" onClick={() => setBig(true)}
        style={{ width: 320, maxWidth: '100%', marginTop: 6, borderRadius: 8, cursor: 'zoom-in', display: 'block' }} />
      {big && (
        <div onClick={() => setBig(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.9)', zIndex: 1000, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', cursor: 'zoom-out' }}>
          <img src={src} alt="" style={{ maxWidth: '92vw', maxHeight: '80vh' }} />
          <div style={{ color: '#fff', marginTop: 10 }}>{p.camera} · {new Date(p.takenAt).toLocaleString()}{p.reason ? ` · when ${p.reason}` : ''}</div>
        </div>
      )}
    </>
  );
}

function JarvisApproval({ actionId }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const decide = async (approve) => {
    setBusy(true);
    try { const r = await jarvisDecide(actionId, approve); setStatus(r?.status || 'done'); }
    catch (e) { setStatus(/not found/i.test(e.message) ? 'other' : 'failed'); }
    setBusy(false);
  };
  if (status) return <div className="forwarded" style={{ marginTop: 6 }}>{DECIDED[status] || status}</div>;
  return (
    <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
      <button className="jarvis-btn primary" disabled={busy} onClick={() => decide(true)}>Approve</button>
      <button className="jarvis-btn" disabled={busy} onClick={() => decide(false)}>Cancel</button>
    </div>
  );
}

const SENDER_COLORS = ['#E542A3', '#53BDEB', '#E8A33D', '#20A779', '#B86BE0', '#F15C6D', '#17A2B8', '#7F9CF5'];
const senderColor = (id = '') => {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return SENDER_COLORS[h % SENDER_COLORS.length];
};

const URL_RE = /(https?:\/\/[^\s]+)/g;
// Message text with tappable links. Only http(s) is ever linked (the main process also refuses other schemes).
function LinkText({ text }) {
  const parts = String(text || '').split(URL_RE);
  return parts.map((part, i) => {
    if (i % 2 === 1) {
      const url = part.replace(/[),.!?]+$/, '');
      const rest = part.slice(url.length);
      return <React.Fragment key={i}><a href={url} target="_blank" rel="noreferrer">{url}</a>{rest}</React.Fragment>;
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

function Media({ message, onOpen }) {
  // Buckets are private — sign the stored value at render time
  const url = useSignedUrl(message.mediaUrl);
  const [saveError, setSaveError] = useState(false);
  if (!url) return <div className="conv-preview">Loading media…</div>;

  const name = message.type === 'FILE' && message.content ? message.content : fileNameFor(message.mediaUrl);
  const save = async (e) => {
    e.stopPropagation();
    setSaveError(false);
    try { await saveMedia(url, name); } catch { setSaveError(true); }
  };
  const SaveBtn = (
    <button className="media-save" title={saveError ? 'Save failed — click to retry' : 'Save'} onClick={save}>
      {saveError ? '⚠' : '⬇'}
    </button>
  );

  if (message.type === 'VIDEO') {
    return (
      <div className="media-wrap">
        <video className="media" src={url} onClick={() => onOpen({ url, type: 'VIDEO', name, key: message.mediaUrl })} muted />
        {SaveBtn}
      </div>
    );
  }
  if (message.type === 'IMAGE') {
    return (
      <div className="media-wrap">
        <img className="media" src={url} alt="" onClick={() => onOpen({ url, type: 'IMAGE', name, key: message.mediaUrl })} />
        {SaveBtn}
      </div>
    );
  }
  if (message.type === 'AUDIO' || message.type === 'VOICE') {
    return <audio src={url} controls style={{ maxWidth: 260 }} />;
  }
  return (
    <div className="file-row">
      <a href={url} target="_blank" rel="noreferrer">📎 {message.content || 'File'}</a>
      <button className="media-save inline" title="Save" onClick={save}>{saveError ? '⚠' : '⬇'}</button>
    </div>
  );
}

// Bot messages with simple formatting (bold, italic, code, links); built as React elements, never raw HTML
function RichBody({ html }) {
  return parseBotHtml(html).map((p, i) => {
    let el = p.text;
    if (p.code || p.pre) el = <code style={{ background: 'rgba(255,255,255,.08)', padding: '0 4px', borderRadius: 4, fontFamily: 'monospace', whiteSpace: 'pre-wrap' }}>{el}</code>;
    if (p.bold) el = <b>{el}</b>;
    if (p.italic) el = <i>{el}</i>;
    if (p.underline) el = <u>{el}</u>;
    if (p.strike) el = <s>{el}</s>;
    if (p.href) el = <a href={p.href} target="_blank" rel="noreferrer noopener">{el}</a>;
    return <React.Fragment key={i}>{el}</React.Fragment>;
  });
}

function Message({ message, me, isGroup, showSender, quickReactions, onReact, onEdit, onDelete, onOpenMedia, onReply, onStar, onPin, onRetry, onDiscard }) {
  const isOwn = message.senderId === me.id;
  const isDeleted = message.deletedForEveryone;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content || '');
  const [pickerOpen, setPickerOpen] = useState(false);

  const grouped = Object.values((message.reactions || []).reduce((acc, r) => {
    acc[r.emoji] = acc[r.emoji] || { emoji: r.emoji, count: 0, mine: false };
    acc[r.emoji].count += 1;
    if (r.userId === me.id) acc[r.emoji].mine = true;
    return acc;
  }, {}));

  const saveEdit = async () => {
    const t = draft.trim();
    if (!t || t === message.content) { setEditing(false); return; }
    try { await onEdit(message, t); } catch {}
    setEditing(false);
  };

  return (
    <div className={`row${isOwn ? ' own' : ''}`}>
      <div className="bubble">
        {!isDeleted && !message.status && (
          <div className="msg-actions">
            <button title="React" onClick={() => setPickerOpen((v) => !v)}>😊</button>
            <button title="Reply" onClick={() => onReply(message)}>↩️</button>
            <button title="Star" onClick={() => onStar(message)}>⭐</button>
            <button title="Pin" onClick={() => onPin(message)}>📌</button>
            {message.senderId !== JARVIS_ID && (
              <button title="Ask Jarvis" onClick={() => jarvisAsk(message.id).then(() => alert('Asked Jarvis. The answer will appear in this chat in a moment.')).catch((e) => alert(e.message || 'Could not ask Jarvis'))}>✨</button>
            )}
            {isOwn && message.type === 'TEXT' && (
              <button title="Edit" onClick={() => { setDraft(message.content || ''); setEditing(true); }}>✏️</button>
            )}
            {isOwn && <button title="Delete" onClick={() => onDelete(message)}>🗑</button>}
          </div>
        )}

        {pickerOpen && !isDeleted && (
          <div className="reactions" style={{ marginBottom: 4 }}>
            {quickReactions.map((e) => (
              <button
                key={e}
                className="reaction"
                onClick={() => { onReact(message, e); setPickerOpen(false); }}
              >{e}</button>
            ))}
          </div>
        )}

        {showSender && !isDeleted && (
          <div className="sender" style={{ color: senderColor(message.senderId) }}>
            {message.sender?.name || 'Unknown'}
            {message.sender?.isBot && <span className="bot-tag"> BOT</span>}
          </div>
        )}

        {message.isForwarded && !isDeleted && <div className="forwarded">↪ Forwarded</div>}

        {message.replyTo && !isDeleted && (
          <div className="quote">
            <b>{message.replyTo.sender?.name || 'Someone'}</b>
            {getMessagePreview(message.replyTo) || `[${(message.replyTo.type || 'message').toLowerCase()}]`}
          </div>
        )}

        {isDeleted ? (
          <div className="deleted">🚫 This message was deleted</div>
        ) : editing ? (
          <div>
            <textarea
              className="search"
              value={draft}
              autoFocus
              rows={2}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveEdit(); }
                if (e.key === 'Escape') setEditing(false);
              }}
            />
            <div style={{ display: 'flex', gap: 6, marginTop: 6, justifyContent: 'flex-end' }}>
              <button className="reaction" onClick={() => setEditing(false)}>Cancel</button>
              <button className="reaction mine" onClick={saveEdit}>Save</button>
            </div>
          </div>
        ) : message.type === 'TEXT' ? (
          (() => {
            const j = message.senderId === JARVIS_ID ? splitJarvisMarkers(message.content) : null;
            const jc = j && message.format !== 'html' ? jarvisCardFor(j.clean) : null;
            return (
              <div className="body">
                {jc ? <JarvisCard card={jc} /> : message.format === 'html' ? <RichBody html={message.content} /> : <LinkText text={j ? j.clean : message.content} />}
                {j?.photos.map((id) => <JarvisPhoto key={id} photoId={id} />)}
                {j?.actions.map((id) => <JarvisApproval key={id} actionId={id} />)}
              </div>
            );
          })()
        ) : (
          <>
            <Media message={message} onOpen={onOpenMedia} />
            {/* a voice message's content is its duration in seconds, not a caption */}
            {message.content && message.type !== 'FILE' && message.type !== 'AUDIO' && message.type !== 'VOICE'
              && <div className="body"><LinkText text={message.content} /></div>}
          </>
        )}

        {grouped.length > 0 && !isDeleted && (
          <div className="reactions">
            {grouped.map(({ emoji, count, mine }) => (
              <span
                key={emoji}
                className={`reaction${mine ? ' mine' : ''}`}
                onClick={() => onReact(message, emoji)}
              >
                {emoji}{count > 1 ? <b>{count}</b> : null}
              </span>
            ))}
          </div>
        )}

        <div className="meta">
          {message.updatedAt && message.createdAt
            && new Date(message.updatedAt) - new Date(message.createdAt) > 1000
            && !isDeleted && <span className="edited">edited</span>}
          <span>{formatMessageTime(message.createdAt)}</span>
          {/* fc_get_messages computes _read for the caller's own messages; desktop
              never rendered this at all before. */}
          {isOwn && !isDeleted && message.status === 'sending' && <span className="tick" title="Sending">🕒</span>}
          {isOwn && !isDeleted && message.status === 'failed' && (
            <span style={{ color: '#d33' }}>
              Not sent · <a href="#" onClick={(e) => { e.preventDefault(); onRetry?.(message); }}>Retry</a>
              {' · '}<a href="#" onClick={(e) => { e.preventDefault(); onDiscard?.(message); }}>Delete</a>
            </span>
          )}
          {isOwn && !isDeleted && !message.status && (
            <span className={`tick${message._read ? ' tick-read' : ''}`} title={message._read ? 'Read' : 'Sent'}>
              ✓✓
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export default function MessageList({
  messages, me, isGroup, loading, quickReactions,
  onReact, onEdit, onDelete, onOpenMedia, onReply, onStar, onPin, onRetry, onDiscard,
  hasMore, loadingOlder, onLoadOlder,
}) {
  const boxRef = useRef(null);
  const endRef = useRef(null);
  const atBottom = useRef(true);
  const userMoved = useRef(false);
  const prev = useRef({ first: null, last: null, height: 0 });
  const [showJump, setShowJump] = useState(false);
  const count = messages.length;

  // Auto-scroll only when you're already at the bottom or you just sent something — it used to yank the view
  // to the end on every change, even while you were reading older messages. When older messages are
  // prepended, keep the same message under your eyes instead of jumping.
  useEffect(() => {
    const box = boxRef.current;
    if (!box || !count) return;
    const first = messages[0].id;
    const last = messages[count - 1];
    const p = prev.current;
    if (p.first && first !== p.first && last.id !== p.last && !String(last.id).startsWith('tmp-')) {
      // a different conversation (or a big jump): start at the newest message again
      userMoved.current = false; atBottom.current = true;
      endRef.current?.scrollIntoView({ behavior: 'auto' });
    } else if (p.first && first !== p.first && last.id === p.last) {
      box.scrollTop += box.scrollHeight - p.height;           // older page prepended
    } else if (atBottom.current || last.senderId === me.id || p.first === null) {
      endRef.current?.scrollIntoView({ behavior: p.first === null || count > 40 ? 'auto' : 'smooth' });
    }
    prev.current = { first, last: last.id, height: box.scrollHeight };
  }, [count, messages[0]?.id]);

  // images finish loading after the list renders; keep the bottom pinned if that's where we are
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return undefined;
    const onLoad = () => { if (atBottom.current) endRef.current?.scrollIntoView({ behavior: 'auto' }); };
    box.addEventListener('load', onLoad, true);
    return () => box.removeEventListener('load', onLoad, true);
  }, [count]);

  const onScroll = () => {
    const box = boxRef.current;
    if (!box) return;
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    // Only trust "not at the bottom" once the user has really scrolled: while images/older pages are still laying out,
    // scroll events look "not at bottom" and used to stop the chat following the newest message.
    if (userMoved.current) atBottom.current = near;
    if (userMoved.current) setShowJump((v) => (v === near ? !near : v));
    if (box.scrollTop < 80 && hasMore && !loadingOlder) onLoadOlder();
  };

  if (loading) return <div className="empty">Loading messages…</div>;
  if (!count) return <div className="empty">No messages yet — say hello 👋</div>;

  return (
    <>
      <div className="messages" ref={boxRef} onScroll={onScroll}
        onWheel={() => { userMoved.current = true; }} onMouseDown={() => { userMoved.current = true; }}
        onTouchStart={() => { userMoved.current = true; }} onKeyDown={() => { userMoved.current = true; }}>
        {loadingOlder && <div className="older-loading">Loading older messages…</div>}
        {messages.map((m, i) => {
          const before = i > 0 ? messages[i - 1] : null;
          const showDay = !before || !isSameDay(before.createdAt, m.createdAt);
          const showSender = isGroup && m.senderId !== me.id
            && (showDay || !before || before.senderId !== m.senderId);
          return (
            <React.Fragment key={m.id}>
              {showDay && <div className="day">{formatDateSeparator(m.createdAt)}</div>}
              <Message
                message={m}
                me={me}
                isGroup={isGroup}
                showSender={showSender}
                quickReactions={quickReactions}
                onReact={onReact}
                onEdit={onEdit}
                onDelete={onDelete}
                onOpenMedia={onOpenMedia}
                onReply={onReply}
                onStar={onStar}
                onPin={onPin}
                onRetry={onRetry}
                onDiscard={onDiscard}
              />
            </React.Fragment>
          );
        })}
        <div ref={endRef} />
      </div>
      {showJump && (
        <button className="jump-btn" title="Jump to latest"
          onClick={() => { atBottom.current = true; userMoved.current = false; setShowJump(false); endRef.current?.scrollIntoView({ behavior: 'smooth' }); }}>⌄</button>
      )}
    </>
  );
}
