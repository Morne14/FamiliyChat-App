import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  homeOverview, homeCommand, homeCommandResult, homeRequestSnapshot, homeSnapshot, homeAutomations, homeRunScene, homeHistory,
} from '../api/home.api';

// Home panel for the desktop app: the same house as the phone's Home tab (adults only, enforced by the server).
// Setting up hubs, PINs, scenes and schedules stays on the phone; here you watch and control.
const ALARM = {
  disarmed: { label: 'Disarmed', color: 'var(--text-dim)', icon: '🔓' },
  arming: { label: 'Arming…', color: 'var(--accent)', icon: '⏳' },
  armed_home: { label: 'Armed (stay)', color: '#4cc38a', icon: '🛡️' },
  armed_away: { label: 'Armed (away)', color: '#4cc38a', icon: '🛡️' },
  pending: { label: 'Entry delay', color: 'var(--accent)', icon: '⏳' },
  triggered: { label: 'ALARM', color: 'var(--danger)', icon: '🚨' },
};
const ago = (iso) => {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : new Date(iso).toLocaleDateString();
};
const card = { background: 'var(--panel-2)', borderRadius: 12, padding: 14, marginBottom: 12 };
const section = { color: 'var(--text-dim)', fontSize: 12, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.5, margin: '18px 0 8px' };
const pill = (on) => ({ padding: '7px 14px', borderRadius: 16, border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}`, background: on ? 'var(--accent)' : 'transparent', color: on ? '#111' : 'var(--text)', cursor: 'pointer', fontWeight: 600 });

export default function Home({ onClose }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [scenes, setScenes] = useState([]);
  const [pinFor, setPinFor] = useState(null);       // {device, action}
  const [notice, setNotice] = useState('');
  const [history, setHistory] = useState(false);
  const fastUntil = useRef(0);

  const load = useCallback(async () => {
    try { setData(await homeOverview()); setErr(''); }
    catch (e) { setErr(/adults/.test(e.message) ? 'Home is only for the adults in the family.' : e.message || 'Could not load'); }
  }, []);
  useEffect(() => {
    let alive = true, t;
    const tick = async () => { await load(); if (alive) t = setTimeout(tick, Date.now() < fastUntil.current ? 1000 : 3000); };
    tick();
    homeAutomations().then((a) => alive && setScenes(a.scenes)).catch(() => {});
    const esc = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => { alive = false; clearTimeout(t); window.removeEventListener('keydown', esc); };
  }, [load, onClose]);

  const say = (m) => { setNotice(m); setTimeout(() => setNotice((x) => (x === m ? '' : x)), 6000); };
  const watch = async (device, action, id) => {
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      try {
        const r = await homeCommandResult(id);
        if (r.status === 'done') return;
        if (r.status === 'failed') return say(`${device.name}: ${action.replace('_', ' ')} didn’t work${r.error ? `: ${r.error}` : ''}`);
        if (r.status === 'expired') return say(`${device.name}: the house didn’t answer in time. Nothing was changed.`);
      } catch { return; }
    }
  };
  const send = async (device, action, params = {}, pin = null) => {
    try {
      const r = await homeCommand(device.id, action, params, pin);
      if (r?.error) { say(r.error === 'Set your security PIN first' ? 'Set your security PIN in the Home tab on your phone first.' : `${device.name}: ${r.error}`); return false; }
      fastUntil.current = Date.now() + 10000; load(); watch(device, action, r.id);
      return true;
    } catch (e) { say(e.message || 'Could not send'); return false; }
  };
  const runScene = async (sc) => {
    try {
      const r = await homeRunScene(sc.id);
      fastUntil.current = Date.now() + 10000; load();
      say(r.skipped.length ? `${sc.name}: skipped ${r.skipped.join(', ')}` : `${sc.name}: sent ${r.queued} to the house`);
    } catch (e) { say(e.message); }
  };

  const shell = (body) => (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ width: 820, height: '86vh' }} onClick={(e) => e.stopPropagation()}>
        <div className="info-head" style={{ background: 'transparent' }}>
          <div className="info-title" style={{ flex: 1 }}>Home</div>
          {data?.hubs?.length > 0 && (() => {
            const hub = data.hubs.find((h) => h.online) || data.hubs[0];
            return <span style={{ fontSize: 13, color: hub.online ? '#4cc38a' : 'var(--danger)', marginRight: 12 }}>● {hub.online ? hub.name : `Offline · ${ago(hub.lastSeenAt)}`}</span>;
          })()}
          <button className="icon-btn" title="Close (Esc)" onClick={onClose}>✕</button>
        </div>
        {notice && <div style={{ margin: '0 16px', padding: '8px 12px', borderRadius: 8, background: 'var(--accent-dim)' }}>{notice}</div>}
        <div style={{ flex: 1, overflowY: 'auto', padding: '4px 16px 16px' }}>{body}</div>
      </div>
      {pinFor && <PinPrompt title={pinFor.action === 'unlock' ? `Unlock ${pinFor.device.name}` : 'Disarm the alarm'} onCancel={() => setPinFor(null)}
        onSubmit={async (pin) => { if (await send(pinFor.device, pinFor.action, {}, pin)) setPinFor(null); }} />}
    </div>
  );

  if (history) return shell(<History onBack={() => setHistory(false)} />);
  if (!data) return shell(<div className="empty" style={{ height: 200 }}>{err || 'Loading…'}</div>);
  const dev = data.devices;
  const hub = data.hubs.find((h) => h.online) || data.hubs[0];
  if (!hub) return shell(<div className="empty" style={{ height: 240, flexDirection: 'column', gap: 8 }}><div style={{ fontSize: 40 }}>🏠</div>No home hub yet. Set it up from the Home tab on your phone.</div>);
  const offline = !hub.online;
  const alarm = dev.find((d) => d.kind === 'alarm');
  const zones = dev.filter((d) => d.kind === 'zone');
  const cams = dev.filter((d) => d.kind === 'camera');
  const climates = dev.filter((d) => d.kind === 'climate');
  const toggles = dev.filter((d) => ['light', 'switch', 'lock'].includes(d.kind));
  const rooms = [...new Set(toggles.map((d) => d.room || 'Other'))];
  const arm = (mode) => {
    const open = zones.filter((z) => z.state.open && !z.state.unavailable);
    if (!open.length) return send(alarm, mode);
    if (window.confirm(`${open.map((z) => z.name).join(', ')} ${open.length === 1 ? 'is' : 'are'} open.

Arm anyway and bypass ${open.length === 1 ? 'it' : 'them'}? A bypassed zone isn’t watched until the next disarm.`)) send(alarm, mode, { bypass: open.map((z) => z.id) });
  };
  const needPin = (device, action) => (data.pinLockedUntil ? say('PIN locked for a few minutes after wrong tries.') : data.hasPin ? setPinFor({ device, action }) : say('Set your security PIN in the Home tab on your phone first.'));

  return shell(
    <>
      {offline && <div style={{ ...card, border: '1px solid var(--danger)', color: 'var(--danger)' }}>Can’t reach the house. Showing the last known state. The alarm keeps working on its own.</div>}

      {alarm && (() => {
        const a = ALARM[alarm.state.state] || { label: alarm.state.state || 'Unknown', color: 'var(--text-dim)', icon: '❔' };
        const armed = ['armed_home', 'armed_away', 'arming', 'pending', 'triggered'].includes(alarm.state.state);
        return (
          <div style={{ ...card, border: `1.5px solid ${a.color}`, display: 'flex', alignItems: 'center', gap: 16 }}>
            <div style={{ fontSize: 40 }}>{a.icon}</div>
            <div style={{ flex: 1 }}>
              <div style={{ fontFamily: 'var(--serif)', fontSize: 28, color: a.color }}>{a.label}</div>
              <div style={{ color: 'var(--text-dim)', fontSize: 13 }}>{alarm.name}{alarm.pending ? ` · sending ${alarm.pending.replace('_', ' ')}…` : ''}</div>
            </div>
            {armed
              ? <button style={pill(true)} disabled={offline} onClick={() => needPin(alarm, 'disarm')}>Disarm…</button>
              : <>
                  <button style={pill(false)} disabled={offline} onClick={() => arm('arm_home')}>Arm stay</button>
                  <button style={pill(true)} disabled={offline} onClick={() => arm('arm_away')}>Arm away</button>
                </>}
          </div>
        );
      })()}

      {scenes.length > 0 && (
        <>
          <div style={section}>Scenes</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {scenes.map((sc) => <button key={sc.id} style={{ ...pill(false), opacity: offline ? 0.5 : 1 }} disabled={offline} onClick={() => runScene(sc)}>▶ {sc.name}</button>)}
          </div>
        </>
      )}

      {zones.length > 0 && (
        <>
          <div style={section}>Doors, windows & motion</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
            {zones.map((z) => (
              <div key={z.id} style={{ ...card, marginBottom: 0, padding: 10, border: `1px solid ${z.state.open ? 'var(--danger)' : 'transparent'}`, display: 'flex', gap: 6 }}>
                <span>{z.state.unavailable ? '❔' : z.state.open ? '🔴' : '🟢'}</span>
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={z.name}>{z.name}</span>
                <b style={{ fontSize: 12, color: z.state.open ? 'var(--danger)' : 'var(--text-dim)' }}>{z.state.bypassed ? 'Bypassed' : z.state.open ? 'Open' : 'OK'}</b>
              </div>
            ))}
          </div>
        </>
      )}

      {cams.length > 0 && (
        <>
          <div style={section}>Cameras</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10 }}>
            {cams.map((cam) => <Camera key={cam.id} cam={cam} offline={offline} />)}
          </div>
        </>
      )}

      {climates.map((c) => (
        <div key={c.id}>
          <div style={section}>{c.name}</div>
          <div style={{ ...card, display: 'flex', alignItems: 'center', gap: 18 }}>
            {c.state.error && c.state.current == null
              ? <div style={{ color: 'var(--danger)' }}>⚠ {c.state.error}</div>
              : <>
                  <div style={{ fontFamily: 'var(--serif)', fontSize: 44 }}>{c.state.current ?? '–'}°</div>
                  <div style={{ color: 'var(--text-dim)', flex: 1 }}>{c.state.action || c.state.mode} · set to <b style={{ color: 'var(--accent)' }}>{c.state.target}°</b>{c.pending ? ' · sending…' : ''}</div>
                  <button style={pill(false)} disabled={offline} onClick={() => send(c, 'set_temperature', { target: Number(c.state.target) - 0.5 })}>−</button>
                  <button style={pill(false)} disabled={offline} onClick={() => send(c, 'set_temperature', { target: Number(c.state.target) + 0.5 })}>+</button>
                  {['heat', 'cool', 'auto', 'off'].map((m) => <button key={m} style={pill(c.state.mode === m)} disabled={offline} onClick={() => send(c, 'set_mode', { mode: m })}>{m}</button>)}
                </>}
          </div>
        </div>
      ))}

      {rooms.map((room) => (
        <div key={room}>
          <div style={section}>{room}</div>
          <div style={card}>
            {toggles.filter((d) => (d.room || 'Other') === room).map((d) => {
              const on = d.kind === 'lock' ? d.state.locked : d.state.on;
              return (
                <div key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0' }}>
                  <span>{d.kind === 'lock' ? (on ? '🔒' : '🔓') : on ? '💡' : '⚫'}</span>
                  <span style={{ flex: 1 }}>{d.name}{d.state.unavailable ? <span style={{ color: 'var(--text-dim)' }}> · unavailable</span> : ''}{d.state.brightness && on ? <span style={{ color: 'var(--text-dim)' }}> · {d.state.brightness}%</span> : ''}</span>
                  {d.pending && <span style={{ color: 'var(--text-dim)', fontSize: 12 }}>sending…</span>}
                  <button style={pill(on)} disabled={offline || d.state.unavailable}
                    onClick={() => (d.kind === 'lock' ? (on ? needPin(d, 'unlock') : send(d, 'lock')) : send(d, on ? 'turn_off' : 'turn_on'))}>
                    {d.kind === 'lock' ? (on ? 'Locked' : 'Unlocked') : on ? 'On' : 'Off'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {data.events.length > 0 && (
        <>
          <div style={{ ...section, display: 'flex' }}><span style={{ flex: 1 }}>Activity</span><a href="#" onClick={(e) => { e.preventDefault(); setHistory(true); }} style={{ color: 'var(--accent)', textTransform: 'none' }}>Full history & search →</a></div>
          <div style={card}>
            {data.events.slice(0, 15).map((e) => (
              <div key={e.id} style={{ display: 'flex', gap: 10, padding: '5px 0', borderBottom: '1px solid var(--border)' }}>
                <span style={{ flex: 1 }}>{e.message}{e.by ? <span style={{ color: 'var(--text-dim)' }}> · {e.by.split(' ')[0]}</span> : ''}</span>
                <span style={{ color: 'var(--text-dim)', fontSize: 12 }}>{ago(e.at)}</span>
              </div>
            ))}
          </div>
        </>
      )}
      <div style={{ color: 'var(--text-dim)', fontSize: 12, textAlign: 'center', marginTop: 10 }}>Hubs, PINs, scenes and schedules are set up in the Home tab on your phone.</div>
    </>
  );
}

// latest picture; "Refresh" asks the house for a new one and shows it when it arrives
function Camera({ cam, offline }) {
  const [img, setImg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [big, setBig] = useState(false);
  const fetchIt = useCallback(async () => { try { const s = await homeSnapshot(cam.id); if (s) setImg(s); } catch { /* keep old */ } }, [cam.id]);
  const refresh = useCallback(async () => {
    if (offline || cam.state.unavailable) return;
    setBusy(true);
    try {
      const before = img?.takenAt;
      await homeRequestSnapshot(cam.id);
      for (let i = 0; i < 12; i++) { await new Promise((r) => setTimeout(r, 1000)); const s = await homeSnapshot(cam.id); if (s && s.takenAt !== before) { setImg(s); break; } }
    } catch { /* shown as old picture */ } finally { setBusy(false); }
  }, [cam.id, cam.state.unavailable, img, offline]);
  useEffect(() => { fetchIt().then(() => refresh()); const t = setInterval(() => refresh(), 30000); return () => clearInterval(t); /* eslint-disable-next-line */ }, [cam.id]);
  const src = img ? `data:image/jpeg;base64,${img.jpeg}` : null;
  return (
    <div style={{ ...card, padding: 0, overflow: 'hidden', marginBottom: 0, position: 'relative' }}>
      {src ? <img src={src} alt={cam.name} onClick={() => setBig(true)} style={{ width: '100%', aspectRatio: '16/9', objectFit: 'cover', display: 'block', cursor: 'zoom-in' }} />
           : <div style={{ aspectRatio: '16/9', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-dim)' }}>{cam.state.unavailable ? 'Camera offline' : cam.state.error ? `No picture: ${cam.state.error}` : 'No picture yet'}</div>}
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, display: 'flex', gap: 8, alignItems: 'center', padding: '6px 10px', background: 'rgba(0,0,0,.5)' }}>
        <b style={{ flex: 1 }}>{cam.name}</b>
        <span style={{ fontSize: 12, color: '#ddd' }}>{img ? ago(img.takenAt) : ''}</span>
        <button className="icon-btn" title="New picture" disabled={busy || offline} onClick={refresh}>{busy ? '…' : '⟳'}</button>
      </div>
      {big && src && (
        <div onClick={() => setBig(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.92)', zIndex: 100, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', cursor: 'zoom-out' }}>
          <img src={src} alt="" style={{ maxWidth: '94vw', maxHeight: '84vh' }} />
          <div style={{ color: '#fff', marginTop: 10 }}>{cam.name} · {new Date(img.takenAt).toLocaleString()}</div>
        </div>
      )}
    </div>
  );
}

function PinPrompt({ title, onCancel, onSubmit }) {
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => { if (pin.length !== 6) return; setBusy(true); await onSubmit(pin); setBusy(false); setPin(''); };
  return (
    <div className="modal-backdrop" style={{ zIndex: 80 }} onClick={(e) => { e.stopPropagation(); onCancel(); }}>
      <div className="modal" style={{ width: 320, padding: 20, gap: 12 }} onClick={(e) => e.stopPropagation()}>
        <div className="info-title">{title}</div>
        <div style={{ color: 'var(--text-dim)', fontSize: 13 }}>Your 6-digit security PIN</div>
        <input autoFocus type="password" inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          onKeyDown={(e) => e.key === 'Enter' && go()} style={{ fontSize: 24, letterSpacing: 8, textAlign: 'center', padding: 10, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--panel-2)', color: 'var(--text)' }} />
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button className="info-btn ghost" onClick={onCancel}>Cancel</button>
          <button className="info-btn" disabled={busy || pin.length !== 6} onClick={go}>{busy ? '…' : 'OK'}</button>
        </div>
      </div>
    </div>
  );
}

// a year of activity, filtered and searchable
const GROUPS = [['', 'All'], ['alarm', 'Alarm'], ['doors', 'Doors'], ['commands', 'Controls'], ['problems', 'Problems']];
function History({ onBack }) {
  const [f, setF] = useState({ group: '', user: '', day: '', search: '' });
  const [rows, setRows] = useState(null);
  const [next, setNext] = useState(null);
  const [people, setPeople] = useState([]);
  const [err, setErr] = useState('');
  const req = useRef(0);
  const load = useCallback(async (before = null) => {
    const id = ++req.current;
    try {
      const r = await homeHistory({ before, group: f.group || null, user: f.user || null, day: f.day || null, search: f.search.trim() || null });
      if (id !== req.current) return;
      setRows((o) => (before ? [...(o || []), ...r.events] : r.events)); setNext(r.nextBefore); setPeople(r.people); setErr('');
    } catch (e) { if (id === req.current) setErr(e.message || 'Could not load'); }
  }, [f]);
  useEffect(() => { const t = setTimeout(() => load(), f.search ? 350 : 0); return () => clearTimeout(t); }, [load, f.search]);
  const input = { padding: '7px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--panel-2)', color: 'var(--text)' };
  let lastDay = null;
  return (
    <>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '4px 0 10px', flexWrap: 'wrap' }}>
        <button className="icon-btn" title="Back" onClick={onBack}>←</button>
        <input autoFocus placeholder="Search, e.g. disarm, back door" value={f.search} onChange={(e) => setF({ ...f, search: e.target.value })} style={{ ...input, flex: 1, minWidth: 200 }} />
        <select value={f.user} onChange={(e) => setF({ ...f, user: e.target.value })} style={input}>
          <option value="">Everyone</option>
          {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <input type="date" value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} style={input} />
        {f.day && <button className="info-btn small ghost" onClick={() => setF({ ...f, day: '' })}>Any day</button>}
      </div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
        {GROUPS.map(([g, label]) => <button key={label} style={pill(f.group === g)} onClick={() => setF({ ...f, group: g })}>{label}</button>)}
      </div>
      {rows === null ? <div className="empty" style={{ height: 160 }}>{err || 'Loading…'}</div>
        : rows.length === 0 ? <div className="empty" style={{ height: 160 }}>Nothing matches.</div>
        : (
          <div style={card}>
            {rows.map((e) => {
              const d = new Date(e.at).toDateString();
              const head = d !== lastDay ? (lastDay = d, <div style={{ ...section, margin: '12px 0 4px' }}>{new Date(e.at).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })}</div>) : null;
              return (
                <React.Fragment key={e.id}>
                  {head}
                  <div style={{ display: 'flex', gap: 10, padding: '5px 0', borderBottom: '1px solid var(--border)' }}>
                    <span style={{ flex: 1, color: e.kind === 'error' || e.kind === 'security' ? 'var(--danger)' : 'inherit' }}>{e.message}{e.by ? <span style={{ color: 'var(--text-dim)' }}> · {e.by.split(' ')[0]}</span> : ''}</span>
                    <span style={{ color: 'var(--text-dim)', fontSize: 12 }}>{new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                  </div>
                </React.Fragment>
              );
            })}
            {next && <button className="info-btn small ghost" style={{ marginTop: 10 }} onClick={() => load(next)}>Load older</button>}
          </div>
        )}
    </>
  );
}
