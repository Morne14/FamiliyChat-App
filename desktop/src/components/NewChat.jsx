import React, { useEffect, useState } from 'react';
import { getOrCreateDM, createGroup, getOrCreateSaved } from '../api/chat.api';
import { searchUsers } from '../api/user.api';
import Avatar from './Avatar';

// Start a one-to-one chat or create a group. The desktop app could only show chats that already existed.
export default function NewChat({ onClose, onOpened }) {
  const [mode, setMode] = useState('dm'); // 'dm' | 'group'
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [picked, setPicked] = useState([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (query.trim().length < 2) { setResults([]); return undefined; }
    let cancelled = false;
    const t = setTimeout(() => {
      searchUsers(query.trim())
        .then((r) => { if (!cancelled) setResults(Array.isArray(r) ? r : []); })
        .catch((e) => { if (!cancelled) { setResults([]); setError(e.message || 'Search failed'); } });
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [query]);

  const toggle = (u) => setPicked((p) => (p.some((x) => x.id === u.id) ? p.filter((x) => x.id !== u.id) : [...p, u]));

  const startDM = async (u) => {
    setBusy(true); setError('');
    try {
      const conv = await getOrCreateDM(u.id);
      await onOpened(conv.id);
    } catch (e) { setError(e.message || 'Could not start the chat'); setBusy(false); }
  };

  const openSaved = async () => {
    setBusy(true); setError('');
    try {
      const conv = await getOrCreateSaved();
      await onOpened(conv.id);
    } catch (e) { setError(e.message || 'Could not open Saved messages'); setBusy(false); }
  };

  const makeGroup = async () => {
    if (!name.trim()) { setError('Give the group a name'); return; }
    if (!picked.length) { setError('Pick at least one person'); return; }
    setBusy(true); setError('');
    try {
      const conv = await createGroup({ name: name.trim(), participantIds: picked.map((u) => u.id) });
      await onOpened(conv.id);
    } catch (e) { setError(e.message || 'Could not create the group'); setBusy(false); }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="info-head" style={{ background: 'transparent' }}>
          <div className="info-title" style={{ flex: 1 }}>{mode === 'dm' ? 'New chat' : 'New group'}</div>
          <button className="icon-btn" title="Close" onClick={onClose}>✕</button>
        </div>

        <div className="tabs">
          <button className={mode === 'dm' ? 'tab on' : 'tab'} onClick={() => { setMode('dm'); setPicked([]); }}>Chat</button>
          <button className={mode === 'group' ? 'tab on' : 'tab'} onClick={() => setMode('group')}>Group</button>
        </div>

        {error && <div className="info-error" style={{ margin: '0 16px 8px' }}>{error}</div>}

        {mode === 'group' && (
          <input className="info-input" style={{ margin: '0 16px 8px', width: 'calc(100% - 32px)' }}
            placeholder="Group name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        )}

        {picked.length > 0 && (
          <div className="chips">
            {picked.map((u) => (
              <span key={u.id} className="chip" onClick={() => toggle(u)}>{u.name} ✕</span>
            ))}
          </div>
        )}

        <input className="info-input" style={{ margin: '0 16px 8px', width: 'calc(100% - 32px)' }} autoFocus
          placeholder="Search people by name or email (2+ letters)" value={query} onChange={(e) => setQuery(e.target.value)} />

        <div className="modal-list">
          {mode === 'dm' && (
            <div className="info-row modal-row" onClick={() => (busy ? null : openSaved())}>
              <div style={{ width: 36, height: 36, borderRadius: '50%', background: '#00a884', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff' }}>🔖</div>
              <div className="info-grow">Saved messages<div className="info-dim" style={{ textAlign: 'left' }}>Message yourself: links, photos, notes</div></div>
            </div>
          )}
          {query.trim().length >= 2 && results.length === 0 && <div className="empty" style={{ padding: 16 }}>No one found</div>}
          {results.map((u) => (
            <div className="info-row modal-row" key={u.id}
              onClick={() => (busy ? null : mode === 'dm' ? startDM(u) : toggle(u))}>
              <Avatar uri={u.avatar} name={u.name} size={36} />
              <div className="info-grow">{u.name}<div className="info-dim" style={{ textAlign: 'left' }}>{u.about || u.email}</div></div>
              {mode === 'group' && <span>{picked.some((x) => x.id === u.id) ? '☑' : '☐'}</span>}
            </div>
          ))}
        </div>

        {mode === 'group' && (
          <div style={{ padding: 16 }}>
            <button className="info-btn wide" disabled={busy} onClick={makeGroup}>{busy ? 'Creating…' : 'Create group'}</button>
          </div>
        )}
      </div>
    </div>
  );
}
