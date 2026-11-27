import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getStatuses, createStatus, viewStatus, getStatusViews, deleteStatus } from '../api/status.api';
import { useSignedUrl } from '../utils/media';
import { toDate } from '../utils/formatters';
import { formatDistanceToNow } from 'date-fns';
import Avatar from './Avatar';

const STATUS_MS = 5000;

// One status shown full-size. Text statuses use their background colour; photos wait to load before the timer runs.
function StatusSlide({ status }) {
  const url = useSignedUrl(status.mediaUrl || null);
  if (status.type === 'IMAGE') {
    return url ? <img className="status-img" src={url} alt="" /> : <div className="empty">Loading…</div>;
  }
  return (
    <div className="status-text" style={{ background: status.bgColor || '#075e54' }}>
      {status.content}
    </div>
  );
}

// Status updates (24h): see the family's, post your own (text or photo), delete yours, see who viewed.
export default function Status({ me, onClose }) {
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [viewer, setViewer] = useState(null); // { userId, index }
  const [composing, setComposing] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [viewers, setViewers] = useState(null);
  const fileRef = useRef(null);
  const timer = useRef(null);

  const load = useCallback(async () => {
    try { const g = await getStatuses(); setGroups(Array.isArray(g) ? g : []); setError(''); }
    catch (e) { setError(e.message || 'Could not load status updates'); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const group = viewer ? groups.find((g) => g.userId === viewer.userId) : null;
  const status = group?.statuses?.[viewer.index];
  const isMine = group?.userId === me.id;
  const mediaReady = useSignedUrl(status?.type === 'IMAGE' ? status.mediaUrl : null);

  const next = useCallback(() => {
    setViewer((v) => {
      if (!v) return v;
      const g = groups.find((x) => x.userId === v.userId);
      return g && v.index < g.statuses.length - 1 ? { ...v, index: v.index + 1 } : null;
    });
  }, [groups]);
  const prev = () => setViewer((v) => (v && v.index > 0 ? { ...v, index: v.index - 1 } : v));

  // mark as viewed + auto-advance (only once a photo has actually loaded)
  useEffect(() => {
    clearTimeout(timer.current);
    if (!status || viewers) return undefined;
    if (!isMine) viewStatus(status.id).catch(() => {});
    if (status.type === 'IMAGE' && !mediaReady) return undefined;
    timer.current = setTimeout(next, STATUS_MS);
    return () => clearTimeout(timer.current);
  }, [status?.id, mediaReady, viewers]);

  const postText = async () => {
    if (!text.trim() || busy) return;
    setBusy(true); setError('');
    try { await createStatus({ type: 'TEXT', content: text.trim(), bgColor: '#25D366' }); setText(''); setComposing(false); await load(); }
    catch (e) { setError(e.message || 'Could not post'); }
    setBusy(false);
  };

  const postPhoto = async (file) => {
    if (!file || busy) return;
    setBusy(true); setError('');
    try { await createStatus({ type: 'IMAGE', media: file }); await load(); }
    catch (e) { setError(e.message || 'Could not post'); }
    setBusy(false);
    if (fileRef.current) fileRef.current.value = '';
  };

  const showViewers = async () => {
    try { setViewers(await getStatusViews(status.id)); } catch (e) { setError(e.message || 'Could not load viewers'); }
  };

  const remove = async () => {
    if (!window.confirm('Delete this status update?')) return;
    try { await deleteStatus(status.id); setViewer(null); await load(); } catch (e) { setError(e.message || 'Could not delete'); }
  };

  const mine = groups.find((g) => g.userId === me.id);
  const others = groups.filter((g) => g.userId !== me.id);

  if (viewer && status) {
    return (
      <div className="modal-backdrop status-viewer" onClick={() => { setViewer(null); setViewers(null); }}>
        <div className="status-stage" onClick={(e) => e.stopPropagation()}>
          <div className="status-bars">
            {group.statuses.map((s, i) => (
              <div key={s.id} className="status-bar"><div className={i < viewer.index ? 'fill done' : i === viewer.index ? 'fill run' : 'fill'}
                style={i === viewer.index && (status.type !== 'IMAGE' || mediaReady) && !viewers ? { animationDuration: STATUS_MS + 'ms' } : undefined} /></div>
            ))}
          </div>
          <div className="status-head">
            <Avatar uri={group.user?.avatar} name={group.user?.name} size={34} />
            <div className="info-grow"><b>{isMine ? 'My status' : group.user?.name}</b>
              <div className="info-dim" style={{ textAlign: 'left' }}>{formatDistanceToNow(toDate(status.createdAt), { addSuffix: true })}</div></div>
            <button className="icon-btn" onClick={() => { setViewer(null); setViewers(null); }}>✕</button>
          </div>
          <div className="status-body">
            <StatusSlide status={status} />
            <button className="status-nav left" onClick={prev} aria-label="Previous">‹</button>
            <button className="status-nav right" onClick={next} aria-label="Next">›</button>
          </div>
          {isMine && (
            <div className="status-owner">
              <button className="info-btn small ghost" onClick={showViewers}>👁 {status.viewCount || 0}</button>
              <button className="info-btn small danger" onClick={remove}>Delete</button>
            </div>
          )}
          {viewers && (
            <div className="status-viewers">
              <div className="info-label">Viewed by {viewers.length}</div>
              {viewers.length === 0 && <div className="info-dim">No one has viewed this yet.</div>}
              {viewers.map((v) => <div key={v.userId} className="info-row"><Avatar uri={v.user?.avatar} name={v.user?.name} size={28} /><div>{v.user?.name}</div></div>)}
              <button className="info-btn small" onClick={() => setViewers(null)}>Close</button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="info-head" style={{ background: 'transparent' }}>
          <div className="info-title" style={{ flex: 1 }}>Status</div>
          <button className="icon-btn" title="Close" onClick={onClose}>✕</button>
        </div>
        {error && <div className="info-error" style={{ margin: '0 16px 8px' }}>{error}</div>}

        <div className="modal-list">
          <div className="info-row modal-row" onClick={() => mine && setViewer({ userId: me.id, index: 0 })}>
            <Avatar uri={me.avatar} name={me.name} size={44} />
            <div className="info-grow"><b>My status</b>
              <div className="info-dim" style={{ textAlign: 'left' }}>{mine ? `${mine.statuses.length} update${mine.statuses.length > 1 ? 's' : ''}` : 'No updates yet'}</div></div>
          </div>

          {composing ? (
            <div style={{ padding: '4px 8px 12px' }}>
              <textarea className="info-input" rows={3} maxLength={300} autoFocus placeholder="What's on your mind?"
                value={text} onChange={(e) => setText(e.target.value)} />
              <div style={{ display: 'flex', gap: 8, marginTop: 8, justifyContent: 'flex-end' }}>
                <button className="info-btn small ghost" onClick={() => setComposing(false)}>Cancel</button>
                <button className="info-btn small" disabled={busy || !text.trim()} onClick={postText}>{busy ? 'Posting…' : 'Post'}</button>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', gap: 8, padding: '0 8px 12px' }}>
              <button className="info-btn small" onClick={() => setComposing(true)}>＋ Text update</button>
              <button className="info-btn small" disabled={busy} onClick={() => fileRef.current?.click()}>{busy ? 'Posting…' : '📷 Photo update'}</button>
              <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => postPhoto(e.target.files?.[0])} />
            </div>
          )}

          {others.length > 0 && <div className="info-label" style={{ padding: '4px 8px' }}>Recent updates</div>}
          {others.map((g) => (
            <div key={g.userId} className="info-row modal-row" onClick={() => setViewer({ userId: g.userId, index: 0 })}>
              <Avatar uri={g.user?.avatar} name={g.user?.name} size={44} />
              <div className="info-grow">{g.user?.name}
                <div className="info-dim" style={{ textAlign: 'left' }}>{formatDistanceToNow(toDate(g.statuses[g.statuses.length - 1]?.createdAt), { addSuffix: true })}</div></div>
              {g.statuses.some((s) => !s.viewedByMe) && <span className="badge">new</span>}
            </div>
          ))}
          {!loading && others.length === 0 && <div className="empty" style={{ padding: 20 }}>Status updates from your family will appear here</div>}
        </div>
      </div>
    </div>
  );
}
