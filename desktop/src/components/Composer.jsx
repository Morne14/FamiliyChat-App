import React, { useRef, useState } from 'react';
import { supabase, uploadFile } from '../lib/supabase';
import { getMessagePreview } from '../utils/formatters';
import { ScheduleModal } from './Scheduled';

const EMOJIS = ['😀', '😂', '🥰', '😎', '🤔', '👍', '🙏', '❤️', '🎉', '🔥', '😢', '😮'];

export default function Composer({ onSend, replyTo, onCancelReply, onSchedule }) {
  const [showSchedule, setShowSchedule] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [showEmoji, setShowEmoji] = useState(false);
  const fileRef = useRef(null);
  const areaRef = useRef(null);

  const send = async () => {
    const body = text.trim();
    if (!body) return;
    // The message shows in the chat straight away and the box clears; sending continues behind it
    setText('');
    onSend({ text: body, type: 'TEXT' });
    areaRef.current?.focus();
  };

  const onKeyDown = (e) => {
    // Enter sends, Shift+Enter makes a new line — standard chat behaviour
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  const typeFor = (file) => {
    if (file.type.startsWith('image/')) return 'IMAGE';
    if (file.type.startsWith('video/')) return 'VIDEO';
    if (file.type.startsWith('audio/')) return 'AUDIO';
    return 'FILE';
  };

  // Supabase enforces a project-wide upload cap that sits below the bucket's own
  // file_size_limit and cannot be changed from here (it's a Dashboard → Storage
  // setting, not a database column). Measured live: 50MB succeeds, 89MB is
  // rejected after the full transfer completes — i.e. the user waits out a long
  // upload only to be told "no" at the very end. This stops that: anything above
  // a safe threshold is rejected immediately, before a single byte is sent.
  const MAX_UPLOAD_BYTES = 45 * 1024 * 1024;

  const upload = async (file) => {
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      const mb = (file.size / 1024 / 1024).toFixed(1);
      alert(
        `"${file.name}" is ${mb} MB — too large to send.\n\n` +
        `Files over 45 MB are blocked by the server (Supabase's project upload limit), ` +
        `not by this app. Raising it needs a one-time change in the Supabase dashboard ` +
        `under Project Settings → Storage → Upload file size limit.`
      );
      if (fileRef.current) fileRef.current.value = '';
      return;
    }
    // Instant bubble with a local preview; compress + upload + send happen in the background (Chat.handleSend)
    onSend({
      type: typeFor(file),
      file,
      mediaType: file.type,
      text: typeFor(file) === 'FILE' ? file.name : null,
    });
    if (fileRef.current) fileRef.current.value = '';
  };

  const onPaste = (e) => {
    // Only take over the paste for a real file with no text alongside it (copying from Word/web puts both on the clipboard)
    const file = Array.from(e.clipboardData?.files || [])[0];
    const hasText = !!e.clipboardData?.getData('text/plain');
    if (file && !hasText) { e.preventDefault(); upload(file); }
  };

  const onDrop = (e) => {
    e.preventDefault();
    Array.from(e.dataTransfer?.files || []).forEach((f) => upload(f));
  };

  return (
    <>
    {replyTo && (
      <div className="reply-bar">
        <div className="grow">
          <b>Replying to {replyTo.sender?.name || 'message'}</b>{' '}
          {getMessagePreview(replyTo) || `[${(replyTo.type || 'message').toLowerCase()}]`}
        </div>
        <button className="icon-btn" title="Cancel reply" onClick={onCancelReply}>✕</button>
      </div>
    )}
    <div className="composer" onDrop={onDrop} onDragOver={(e) => e.preventDefault()}>
      <input
        ref={fileRef}
        type="file"
        style={{ display: 'none' }}
        multiple
        onChange={(e) => { Array.from(e.target.files || []).forEach((f) => upload(f)); }}
      />

      <div style={{ position: 'relative' }}>
        <button className="icon-btn" title="Emoji" onClick={() => setShowEmoji((v) => !v)}>😊</button>
        {showEmoji && (
          <div style={{
            position: 'absolute', bottom: 46, left: 0, background: 'var(--panel)',
            border: '1px solid var(--border)', borderRadius: 10, padding: 8,
            display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 4, width: 220, zIndex: 20,
          }}>
            {EMOJIS.map((e) => (
              <button
                key={e}
                className="icon-btn"
                onClick={() => { setText((t) => t + e); setShowEmoji(false); areaRef.current?.focus(); }}
              >{e}</button>
            ))}
          </div>
        )}
      </div>

      <button className="icon-btn" title="Attach a file" onClick={() => fileRef.current?.click()}>📎</button>

      <textarea
        ref={areaRef}
        rows={1}
        placeholder="Type a message…  (Enter to send, Shift+Enter for a new line)"
        value={text}
        disabled={busy}
        onChange={(e) => {
          setText(e.target.value);
          e.target.style.height = 'auto';
          e.target.style.height = Math.min(e.target.scrollHeight, 140) + 'px';
        }}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
      />

      <button className="icon-btn" onClick={() => { if (text.trim()) setShowSchedule(true); }} title="Schedule message (pick a date and time)" style={{ opacity: text.trim() ? 1 : 0.4 }}>⏰</button>
      <button className="send-btn" onClick={send} disabled={busy || !text.trim()} title="Send">➤</button>
      {showSchedule && (
        <ScheduleModal text={text.trim()} onClose={() => setShowSchedule(false)}
          onConfirm={async (when) => { await onSchedule(text.trim(), when); setText(''); setShowSchedule(false); if (areaRef.current) areaRef.current.style.height = 'auto'; }} />
      )}
    </div>
    </>
  );
}
