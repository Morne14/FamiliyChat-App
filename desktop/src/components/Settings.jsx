import React, { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import {
  updateProfile, updatePrivacy, updateNotificationSettings,
  adminListUsers, adminSetRole, adminSetActive,
} from '../api/user.api';
import { getPlannerPrefs, setPlannerPrefs } from '../api/chat.api';
import { getFeedUrl, setFeedUrl, normaliseFeedUrl, googleEvents } from '../utils/googleFeed';
import Avatar from './Avatar';
import Bots from './Bots';
import { PALETTES, PALETTE_ORDER, getPalette, applyPalette } from '../utils/theme';

const PRIVACY = ['everyone', 'contacts', 'nobody'];

// Profile, privacy, notifications, password — and for family admins, Manage Family (approve/disable/promote).
export default function Settings({ me, onClose, onMeChange, groups = [], onOpenChat = () => {} }) {
  const isAdmin = me.role === 'ADMIN';
  const [tab, setTab] = useState('profile');
  const [msg, setMsg] = useState({ type: '', text: '' });
  const [busy, setBusy] = useState(false);
  const say = (type, text) => setMsg({ type, text });

  // profile
  const [name, setName] = useState(me.name || '');
  const [about, setAbout] = useState(me.about || '');
  const [photo, setPhoto] = useState(null);
  const [preview, setPreview] = useState(null);
  const fileRef = useRef(null);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  // privacy / notifications
  const [privacy, setPrivacy] = useState({
    privacyLastSeen: me.privacyLastSeen || 'everyone',
    privacyAvatar: me.privacyAvatar || 'everyone',
    privacyStatus: me.privacyStatus || 'everyone',
  });
  const [notif, setNotif] = useState({
    notifyMessages: me.notifyMessages ?? true,
    notifyCalls: me.notifyCalls ?? true,
    notifyGroups: me.notifyGroups ?? true,
  });

  // task reminders (hour in your own time zone; '' = off)
  const [remindHour, setRemindHour] = useState('');
  useEffect(() => { getPlannerPrefs().then((p) => setRemindHour(p?.taskRemindHour == null ? '' : String(p.taskRemindHour))).catch(() => {}); }, []);
  const saveReminder = () => run(async () => {
    const off = remindHour === '';
    await setPlannerPrefs({ timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, remindHour: off ? null : Number(remindHour), clearHour: off });
  }, 'Task reminder saved');

  // Google Calendar link (kept on the account, so the phone shows the same one)
  const [gUrl, setGUrl] = useState('');
  const [gInput, setGInput] = useState('');
  useEffect(() => { if (tab === 'google') getFeedUrl(true).then((u) => { setGUrl(u); setGInput(u); }); }, [tab]);
  const saveGoogle = () => run(async () => {
    const url = normaliseFeedUrl(gInput);
    await setFeedUrl(url);
    const r = await googleEvents(new Date(), new Date(Date.now() + 90 * 864e5), { force: true });
    if (r.error) { await setFeedUrl(''); setGUrl(''); throw new Error('Couldn’t read that link: ' + r.error); }
    setGUrl(url); setGInput(url);
  }, 'Google Calendar linked. It now shows in blue in the Planner, on your phone too.');
  const removeGoogle = () => run(async () => { await setFeedUrl(''); setGUrl(''); setGInput(''); }, 'Google Calendar unlinked on all your devices');

  // colour theme
  const [palette, setPalette] = useState(getPalette());

  // password
  const [cur, setCur] = useState('');
  const [pw1, setPw1] = useState('');
  const [pw2, setPw2] = useState('');

  // admin
  const [users, setUsers] = useState([]);
  const loadUsers = useCallback(async () => {
    try {
      const u = await adminListUsers();
      setUsers((Array.isArray(u) ? u : []).sort((a, b) => Number(a.isActive) - Number(b.isActive))); // waiting ones first
    } catch (e) { say('error', e.message || 'Could not load members'); }
  }, []);
  useEffect(() => { if (tab === 'family') loadUsers(); }, [tab, loadUsers]);

  const run = async (fn, okText) => {
    setBusy(true); say('', '');
    try { await fn(); if (okText) say('ok', okText); } catch (e) { say('error', e.message || 'Something went wrong'); }
    setBusy(false);
  };

  const saveProfile = () => run(async () => {
    if (!name.trim()) throw new Error('Please enter your name.');
    const updated = await updateProfile({ name: name.trim(), about, avatar: photo ? { file: photo } : undefined });
    setPhoto(null);
    onMeChange(updated);
  }, 'Profile saved');

  const savePrivacy = () => run(async () => { onMeChange(await updatePrivacy(privacy)); }, 'Privacy settings saved');
  const saveNotif = () => run(async () => { onMeChange(await updateNotificationSettings(notif)); }, 'Notification settings saved');

  const savePassword = () => run(async () => {
    if (pw1.length < 8) throw new Error('The new password must be at least 8 characters.');
    if (pw1 !== pw2) throw new Error('The new passwords don’t match.');
    // prove it's really you before changing it
    const { error: bad } = await supabase.auth.signInWithPassword({ email: me.email, password: cur });
    if (bad) throw new Error('Your current password is wrong.');
    const { error } = await supabase.auth.updateUser({ password: pw1 });
    if (error) throw error;
    setCur(''); setPw1(''); setPw2('');
  }, 'Password changed');

  const toggleActive = (u) => {
    if (!window.confirm(u.isActive ? `Disable ${u.name}? They will be blocked from FamilyChat.` : `Approve ${u.name}? They will be able to use FamilyChat.`)) return;
    run(async () => { await adminSetActive(u.id, !u.isActive); await loadUsers(); });
  };
  const toggleRole = (u) => {
    const next = u.role === 'ADMIN' ? 'MEMBER' : 'ADMIN';
    if (!window.confirm(next === 'ADMIN' ? `Make ${u.name} a family admin?` : `Remove admin from ${u.name}?`)) return;
    run(async () => { await adminSetRole(u.id, next); await loadUsers(); });
  };

  const Toggle = ({ label, k }) => (
    <label className="set-row">
      <span>{label}</span>
      <input type="checkbox" checked={!!notif[k]} onChange={() => setNotif((n) => ({ ...n, [k]: !n[k] }))} />
    </label>
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal settings" onClick={(e) => e.stopPropagation()}>
        <div className="info-head" style={{ background: 'transparent' }}>
          <div className="info-title" style={{ flex: 1 }}>Settings</div>
          <button className="icon-btn" title="Close" onClick={onClose}>✕</button>
        </div>
        <div className="tabs" style={{ flexWrap: 'wrap' }}>
          {[['profile', 'Profile'], ['privacy', 'Privacy'], ['notifications', 'Notifications'], ['google', 'Google Calendar'], ['theme', 'Theme'], ['password', 'Password'],
            ...(isAdmin ? [['family', 'Manage Family'], ['bots', 'Bots']] : [])].map(([k, l]) => (
            <button key={k} className={tab === k ? 'tab on' : 'tab'} onClick={() => { setTab(k); say('', ''); }}>{l}</button>
          ))}
        </div>
        {msg.text && <div className={msg.type === 'ok' ? 'info-ok' : 'info-error'} style={{ margin: '0 16px 8px' }}>{msg.text}</div>}

        <div className="modal-list" style={{ padding: '0 16px 16px' }}>
          {tab === 'profile' && (
            <div className="info-section">
              <div className="info-hero">
                {preview ? <img className="avatar" src={preview} alt="" style={{ width: 90, height: 90 }} /> : <Avatar uri={me.avatar} name={me.name} size={90} />}
                <button className="info-link" onClick={() => fileRef.current?.click()}>Change photo</button>
                <input ref={fileRef} type="file" accept="image/*" hidden
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) { setPhoto(f); setPreview(URL.createObjectURL(f)); } }} />
              </div>
              <div className="info-label">Name</div>
              <input className="info-input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
              <div className="info-label">About</div>
              <textarea className="info-input" rows={3} maxLength={139} value={about} onChange={(e) => setAbout(e.target.value)} />
              <button className="info-btn" disabled={busy} onClick={saveProfile}>Save</button>
            </div>
          )}

          {tab === 'privacy' && (
            <div className="info-section">
              {[['privacyLastSeen', 'Last seen'], ['privacyAvatar', 'Profile photo'], ['privacyStatus', 'Status']].map(([k, l]) => (
                <label className="set-row" key={k}>
                  <span>{l}</span>
                  <select className="info-input" style={{ width: 150 }} value={privacy[k]} onChange={(e) => setPrivacy((p) => ({ ...p, [k]: e.target.value }))}>
                    {PRIVACY.map((o) => <option key={o} value={o}>{o[0].toUpperCase() + o.slice(1)}</option>)}
                  </select>
                </label>
              ))}
              <div className="info-dim" style={{ textAlign: 'left' }}>“Contacts” means people you share a chat with.</div>
              <button className="info-btn" disabled={busy} onClick={savePrivacy}>Save</button>
            </div>
          )}

          {tab === 'notifications' && (
            <div className="info-section">
              <Toggle label="Message notifications" k="notifyMessages" />
              <Toggle label="Group notifications" k="notifyGroups" />
              <button className="info-btn" disabled={busy} onClick={saveNotif}>Save</button>
              <div className="info-label" style={{ marginTop: 16 }}>Task reminders</div>
              <label className="set-row">
                <span>Remind me about tasks due today at</span>
                <select className="info-input" style={{ width: 120 }} value={remindHour} onChange={(e) => setRemindHour(e.target.value)}>
                  <option value="">Off</option>
                  {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{`${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`}</option>)}
                </select>
              </label>
              <div className="info-dim" style={{ textAlign: 'left' }}>Uses this computer’s time zone. The reminder arrives on your phone.</div>
              <button className="info-btn" disabled={busy} onClick={saveReminder}>Save reminder</button>
            </div>
          )}

          {tab === 'google' && (
            <div className="info-section">
              <div className="info-dim" style={{ textAlign: 'left' }}>
                In Google Calendar on a computer: Settings → your calendar → “Secret address in iCal format”. Paste that link below. Events appear read-only, in blue,
                in the Planner on every device you sign in on. Keep the link private: anyone with it can see your calendar.
              </div>
              <input className="info-input" placeholder="https://calendar.google.com/calendar/ical/…" value={gInput} onChange={(e) => setGInput(e.target.value)} />
              <button className="info-btn" disabled={busy || !gInput.trim()} onClick={saveGoogle}>{gUrl ? 'Update link' : 'Link calendar'}</button>
              {gUrl && <button className="info-btn danger" disabled={busy} onClick={removeGoogle}>Remove link</button>}
            </div>
          )}

          {tab === 'theme' && (
            <div className="info-section">
              {PALETTE_ORDER.map((id) => (
                <div className="info-row modal-row" key={id} style={{ cursor: 'pointer' }}
                  onClick={() => { setPalette(id); applyPalette(id); }}>
                  <span style={{ width: 22, height: 22, borderRadius: '50%', background: PALETTES[id].swatch, display: 'inline-block' }} />
                  <div className="info-grow">{PALETTES[id].name}</div>
                  <span>{palette === id ? '●' : '○'}</span>
                </div>
              ))}
              <div className="info-dim" style={{ textAlign: 'left' }}>Applies instantly and is remembered on this computer.</div>
            </div>
          )}

          {tab === 'bots' && isAdmin && <Bots groups={groups} onOpenChat={onOpenChat} />}

          {tab === 'password' && (
            <div className="info-section">
              <input className="info-input" type="password" placeholder="Current password" value={cur} onChange={(e) => setCur(e.target.value)} />
              <input className="info-input" type="password" placeholder="New password (8+ characters)" value={pw1} onChange={(e) => setPw1(e.target.value)} />
              <input className="info-input" type="password" placeholder="Repeat new password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
              <button className="info-btn" disabled={busy || !cur || !pw1} onClick={savePassword}>Change password</button>
            </div>
          )}

          {tab === 'family' && (
            <div className="info-section">
              <div className="info-dim" style={{ textAlign: 'left' }}>New sign-ups wait here until you approve them.</div>
              {users.map((u) => (
                <div className="info-row" key={u.id}>
                  <Avatar uri={u.avatar} name={u.name} size={34} />
                  <div className="info-grow">{u.name}{u.id === me.id ? ' (you)' : ''}
                    <div className="info-dim" style={{ textAlign: 'left' }}>{u.email}</div></div>
                  {u.role === 'ADMIN' && <span className="info-badge">Admin</span>}
                  {!u.isActive && <span className="info-badge" style={{ color: '#f15c6d', background: 'rgba(241,92,109,.15)' }}>Not approved</span>}
                  {u.id !== me.id && (
                    <>
                      <button className="info-btn small ghost" disabled={busy} onClick={() => toggleRole(u)}>{u.role === 'ADMIN' ? 'Remove admin' : 'Make admin'}</button>
                      <button className={u.isActive ? 'info-btn small danger' : 'info-btn small'} disabled={busy} onClick={() => toggleActive(u)}>{u.isActive ? 'Disable' : 'Approve'}</button>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
