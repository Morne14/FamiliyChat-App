import React, { useCallback, useEffect, useState } from 'react';
import { listBots, createBot, regenerateBotToken, revokeBot, updateBot, startBotChat, addBotToChat } from '../api/chat.api';

const when = (iso) => {
  if (!iso) return 'never';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 1440) return `${Math.round(mins / 60)} h ago`;
  return `${Math.round(mins / 1440)} d ago`;
};

// Settings > Bots (family admins): create bots, see/replace tokens, put a bot in a group, open a chat with it.
export default function Bots({ groups, onOpenChat }) {
  const [bots, setBots] = useState([]);
  const [msg, setMsg] = useState('');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [token, setToken] = useState(null);   // { name, token } shown once
  const [pick, setPick] = useState(null);     // bot being added to a group
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setBots((await listBots()).filter((b) => !b.revokedAt)); } catch (e) { setMsg(e.message || 'Could not load bots'); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const run = async (fn) => { setBusy(true); setMsg(''); try { await fn(); } catch (e) { setMsg(e.message || 'Something went wrong'); } setBusy(false); };

  return (
    <div className="info-section">
      <div className="info-dim" style={{ textAlign: 'left' }}>A bot is an account your scripts or servers use to post into FamilyChat and read what people write to it, with a secret token. Add it to a group like a member.</div>
      {msg && <div className="info-error">{msg}</div>}

      {token && (
        <div className="info-ok" style={{ padding: 10, borderRadius: 8 }}>
          <b>Token for {token.name}</b>: copy it now, it is shown only once. Anyone with it can post as this bot.
          <input className="info-input" readOnly value={token.token} onFocus={(e) => e.target.select()} style={{ marginTop: 6, fontFamily: 'monospace', fontSize: 11 }} />
          <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
            <button className="info-btn" onClick={() => { navigator.clipboard?.writeText(token.token); }}>Copy</button>
            <button className="info-btn" onClick={() => setToken(null)}>Done</button>
          </div>
        </div>
      )}

      {bots.map((b) => (
        <div key={b.id} className="info-row" style={{ alignItems: 'flex-start', borderBottom: '1px solid var(--border)', padding: '10px 0', flexWrap: 'wrap' }}>
          <div className="info-grow">
            <div style={{ fontWeight: 600 }}>🤖 {b.name} <span className="info-dim">@{b.username}</span></div>
            <div className="info-dim" style={{ textAlign: 'left' }}>in {b.chats} chat{b.chats === 1 ? '' : 's'} · last used {when(b.lastUsedAt)} · token ends …{b.tokenHint}</div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button className="info-btn" disabled={busy} onClick={() => run(async () => { const r = await startBotChat(b.id); onOpenChat(r.id); })}>Chat</button>
            <button className="info-btn" disabled={busy} onClick={() => setPick(pick === b.id ? null : b.id)}>Add to group</button>
            <button className="info-btn" disabled={busy} onClick={() => { const n = window.prompt('Bot name', b.name); if (n && n.trim() && n.trim() !== b.name) run(async () => { await updateBot(b.id, n.trim(), b.description); load(); }); }}>Rename</button>
            <button className="info-btn" disabled={busy} onClick={() => { if (window.confirm(`Make a new token for ${b.name}? The current one stops working straight away.`)) run(async () => { const r = await regenerateBotToken(b.id); setToken({ name: b.name, token: r.token }); load(); }); }}>New token</button>
            <button className="info-btn danger" disabled={busy} onClick={() => { if (window.confirm(`Delete ${b.name}? It leaves all its chats, its private chat disappears from your list, and its token stops working.`)) run(async () => { await revokeBot(b.id); load(); }); }}>Delete</button>
          </div>
          {pick === b.id && (
            <div style={{ width: '100%', marginTop: 8 }}>
              {groups.length === 0 && <div className="info-dim">You aren’t the admin of any group yet.</div>}
              {groups.map((g) => (
                <div key={g.id} className="info-row modal-row" style={{ cursor: 'pointer' }}
                  onClick={() => run(async () => { await addBotToChat(b.id, g.id); setPick(null); setMsg(`${b.name} added to "${g.name}"`); load(); })}>{g.name}</div>
              ))}
            </div>
          )}
        </div>
      ))}
      {bots.length === 0 && <div className="info-dim">No bots yet.</div>}

      <div className="info-label">New bot</div>
      <input className="info-input" placeholder="Name (e.g. JP225 Alerts)" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
      <input className="info-input" placeholder="username (letters, numbers, underscore)" value={username} maxLength={32} onChange={(e) => setUsername(e.target.value)} />
      <button className="info-btn" disabled={busy || !name.trim() || username.trim().length < 3}
        onClick={() => run(async () => { const r = await createBot(name.trim(), username.trim().toLowerCase().replace(/^@/, ''), null); setName(''); setUsername(''); setToken({ name: r.name, token: r.token }); load(); })}>Create bot</button>
    </div>
  );
}
