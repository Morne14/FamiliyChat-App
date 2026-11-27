import React, { useEffect, useRef, useState } from 'react';
import { updateGroup, addMembers, removeMember, setGroupAdmin, deleteConversation } from '../api/chat.api';
import { searchUsers } from '../api/user.api';
import Avatar from './Avatar';

// Side panel for a chat's details. Groups: members, admin rights, add/remove, edit, exit.
// One-to-one chats: just the contact. Admin-only actions are also enforced on the server
// (fc_* functions), so hiding them here is convenience, not security.
export default function GroupInfo({ conv, me, onClose, onChanged, onLeft }) {
  const isGroup = !!conv.isGroup;
  const participants = conv.participants || [];
  const mine = participants.find((p) => p.userId === me.id);
  const isAdmin = isGroup && mine?.role === 'ADMIN';
  const other = !isGroup ? participants.find((p) => p.userId !== me.id)?.user : null;

  const [name, setName] = useState(conv.name || '');
  const [description, setDescription] = useState(conv.description || '');
  const [iconFile, setIconFile] = useState(null);
  const [iconPreview, setIconPreview] = useState(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const fileRef = useRef(null);

  // keep the form in step if the group changes underneath us (e.g. after a save)
  useEffect(() => { setName(conv.name || ''); setDescription(conv.description || ''); }, [conv.id, conv.name, conv.description]);
  useEffect(() => () => { if (iconPreview) URL.revokeObjectURL(iconPreview); }, [iconPreview]);

  useEffect(() => {
    if (!isAdmin || query.trim().length < 2) { setResults([]); return undefined; }
    let cancelled = false;
    const t = setTimeout(() => {
      searchUsers(query.trim())
        .then((r) => { if (!cancelled) setResults((Array.isArray(r) ? r : []).filter((u) => !participants.some((p) => p.userId === u.id))); })
        .catch(() => { if (!cancelled) setResults([]); });
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [query, isAdmin, participants.length]);

  const run = async (fn) => {
    setBusy(true); setError('');
    try { await fn(); await onChanged(); }
    catch (e) { setError(e.message || 'Something went wrong. Please try again.'); }
    finally { setBusy(false); }
  };

  const dirty = name.trim() !== (conv.name || '') || description.trim() !== (conv.description || '') || !!iconFile;
  const save = async () => {
    if (!name.trim()) { setError('Group name cannot be empty'); return; }
    setSaving(true); setError('');
    try {
      await updateGroup(conv.id, { name: name.trim(), description: description.trim(), icon: iconFile || undefined });
      setIconFile(null); setIconPreview(null);
      await onChanged();
    } catch (e) { setError(e.message || 'Could not save changes'); }
    finally { setSaving(false); }
  };

  const pickIcon = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setIconFile(f);
    setIconPreview(URL.createObjectURL(f));
  };

  const exitGroup = async () => {
    const sole = isAdmin && participants.filter((p) => p.role === 'ADMIN').length === 1 && participants.length > 1;
    const extra = sole ? ' You are the only admin, so the longest-standing member will become admin.' : '';
    if (!window.confirm(`Exit "${conv.name}"? You will stop receiving its messages.${extra}`)) return;
    setBusy(true); setError('');
    try { await deleteConversation(conv.id); await onLeft(); }
    catch (e) { setError(e.message || 'Could not exit the group'); setBusy(false); }
  };

  const sorted = [...participants].sort((a, b) => {
    if ((a.role === 'ADMIN') !== (b.role === 'ADMIN')) return a.role === 'ADMIN' ? -1 : 1;
    return (a.user?.name || '').localeCompare(b.user?.name || '');
  });

  return (
    <aside className="info-panel">
      <div className="info-head">
        <button className="icon-btn" title="Close" onClick={onClose}>✕</button>
        <div className="info-title">{isGroup ? 'Group info' : 'Contact info'}</div>
      </div>

      <div className="info-body">
        {error && <div className="info-error">{error}</div>}

        {!isGroup && (
          <div className="info-hero">
            <Avatar uri={other?.avatar} name={other?.name} size={96} />
            <div className="info-name">{other?.name}</div>
            <div className="info-dim">{other?.about || ''}</div>
          </div>
        )}

        {isGroup && (
          <div className="info-hero">
            {iconPreview
              ? <img className="avatar" src={iconPreview} alt="" style={{ width: 96, height: 96 }} />
              : <Avatar uri={conv.icon} name={conv.name} size={96} />}
            {isAdmin && (
              <>
                <button className="info-link" onClick={() => fileRef.current?.click()}>Change photo</button>
                <input ref={fileRef} type="file" accept="image/*" hidden onChange={pickIcon} />
              </>
            )}
            {isAdmin ? (
              <>
                <input className="info-input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Group name" />
                <textarea className="info-input" rows={3} value={description} maxLength={300}
                  onChange={(e) => setDescription(e.target.value)} placeholder="What's this group about?" />
                <button className="info-btn" disabled={!dirty || saving} onClick={save}>{saving ? 'Saving…' : 'Save changes'}</button>
              </>
            ) : (
              <>
                <div className="info-name">{conv.name}</div>
                {conv.description && <div className="info-dim">{conv.description}</div>}
              </>
            )}
            <div className="info-dim">Group · {participants.length} members</div>
          </div>
        )}

        {isGroup && (
          <>
            {isAdmin && (
              <div className="info-section">
                <input className="info-input" placeholder="Add member — search by name or email" value={query}
                  onChange={(e) => setQuery(e.target.value)} />
                {results.map((u) => (
                  <div className="info-row" key={u.id}>
                    <Avatar uri={u.avatar} name={u.name} size={34} />
                    <div className="info-grow">{u.name}</div>
                    <button className="info-btn small" disabled={busy}
                      onClick={() => run(async () => { await addMembers(conv.id, [u.id]); setQuery(''); setResults([]); })}>Add</button>
                  </div>
                ))}
              </div>
            )}

            <div className="info-section">
              <div className="info-label">{participants.length} participants</div>
              {sorted.map((p) => {
                const isMe = p.userId === me.id;
                const manageable = isAdmin && !isMe;
                return (
                  <div className="info-row" key={p.userId}>
                    <Avatar uri={p.user?.avatar} name={p.user?.name} size={34} />
                    <div className="info-grow">{isMe ? 'You' : p.user?.name}</div>
                    {p.role === 'ADMIN' && <span className="info-badge">Admin</span>}
                    {manageable && (
                      <>
                        <button className="info-btn small ghost" disabled={busy}
                          onClick={() => run(() => setGroupAdmin(conv.id, p.userId, p.role !== 'ADMIN'))}>
                          {p.role === 'ADMIN' ? 'Remove admin' : 'Make admin'}
                        </button>
                        <button className="info-btn small danger" disabled={busy}
                          onClick={() => { if (window.confirm(`Remove ${p.user?.name} from this group?`)) run(() => removeMember(conv.id, p.userId)); }}>
                          Remove
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            <button className="info-btn danger wide" disabled={busy} onClick={exitGroup}>Exit group</button>
          </>
        )}
      </div>
    </aside>
  );
}
