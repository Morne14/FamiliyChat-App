import React, { useEffect, useState } from 'react';
import {
  jarvisDecide, jarvisNote, jarvisActionStatus, jarvisActionLabel, jarvisEmailPreview, jarvisEmailPick,
  jarvisEmailTextEdit, jarvisRecapTasksSet, jarvisTaskSnooze,
} from '../api/chat.api';

// The buttons under a Jarvis message, the same as on the phone. The server checks who may decide.
// An email always shows from, to, Cc, subject and the text before it can be approved.
const DECIDED = { done: '✓ Approved', cancelled: 'Cancelled', expired: 'Expired', denied: 'Not allowed', failed: 'Didn’t work', other: 'Only the person who asked can approve this' };
const box = { border: '1px solid var(--border)', borderRadius: 12, padding: 10, marginTop: 8, maxWidth: 460 };
const meta = { fontSize: 12, color: 'var(--text-dim)', whiteSpace: 'pre-wrap', wordBreak: 'break-word' };
const field = { width: '100%', boxSizing: 'border-box', marginTop: 6, padding: 8, borderRadius: 10, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', font: 'inherit' };
const row = { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 };

function Recap({ r }) {
  const list = (title, items) => (items?.length ? <div style={{ marginTop: 6 }}><b>{title}</b>{items.map((x, i) => <div key={i}>• {x}</div>)}</div> : null);
  return (
    <div style={{ marginTop: 6 }}>
      <div style={{ fontWeight: 700 }}>{r.title}</div>
      {r.when && <div style={meta}>{r.when}</div>}
      {r.summary && <div style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>{r.summary}</div>}
      {list('Decisions', r.decisions)}
      {list('Actions', (r.actions || []).map((a) => `${a.text} · ${a.owner || 'Unassigned'}${a.due ? ` · ${a.due}` : ''}`))}
      {list('Open questions', r.questions)}
      {r.next_meeting && <div style={{ marginTop: 6 }}>Next meeting: {r.next_meeting}</div>}
    </div>
  );
}

export default function JarvisApproval({ actionId }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const [label, setLabel] = useState('');
  const [email, setEmail] = useState(null);
  const [check, setCheck] = useState('loading');   // Approve waits until we know whether this sends an email
  const [edit, setEdit] = useState(null);
  const [note, setNote] = useState(null);          // null = closed
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  const loadEmail = () => jarvisEmailPreview(actionId)
    .then((p) => { if (p?.recap || p?.body || p?.to) setEmail(p); setCheck('ok'); })
    .catch(() => setCheck((c) => (c === 'ok' ? c : 'error')));
  useEffect(() => {
    let on = true;
    jarvisActionStatus(actionId).then((v) => { if (on && v && v !== 'pending') setStatus(v); }).catch(() => {});
    jarvisActionLabel(actionId).then((v) => { if (on && v) setLabel(v); }).catch(() => {});
    loadEmail();
    return () => { on = false; };
  }, [actionId]); // eslint-disable-line

  const run = async (fn) => {
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(e.message || 'That didn’t work'); }
    setBusy(false);
  };
  const decide = async (approve) => {
    setBusy(true);
    try { const r = await jarvisDecide(actionId, approve); setStatus(r?.status || 'done'); }
    catch (e) { setStatus(/not found/i.test(e.message) ? 'other' : 'failed'); }
    setBusy(false);
  };
  const meeting = label === 'Add meeting notes';
  const sendNote = () => run(async () => {
    await jarvisNote(actionId, note.trim()); setNote(null); setSent(true);
    if (meeting) setStatus('done');
  });
  const snooze = () => run(async () => { const r = await jarvisTaskSnooze(actionId); setStatus(r?.status || 'done'); });
  const saveEdit = () => run(async () => { await jarvisEmailTextEdit(actionId, edit.to.trim(), edit.subject.trim(), edit.body); setEdit(null); await loadEmail(); });

  if (status) return <div className="forwarded" style={{ marginTop: 6 }}>{DECIDED[status] || status}{sent ? ' · ✏️ Sent to Jarvis' : ''}</div>;
  const pending = email && email.status === 'pending';
  return (
    <div>
      {pending && (
        <div style={box}>
          <div style={meta}>
            {email.account ? `From: ${email.account}\n` : ''}To: <b style={{ color: 'var(--text)' }}>{email.to}</b>
            {email.cc ? <>{'\n'}Cc: <b style={{ color: 'var(--text)' }}>{email.cc}</b></> : null}
            {'\n'}Subject: {email.subject || '(no subject)'}
          </div>
          {email.recap ? <Recap r={email.recap} /> : <div style={{ marginTop: 6, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{email.body}</div>}
          {!email.recap && email.options?.length > 0 && (
            <div style={row}>
              {email.options.map((o, i) => (
                <button key={i} className={`jarvis-btn${email.pick === i ? ' primary' : ''}`} disabled={busy} onClick={() => run(async () => { await jarvisEmailPick(actionId, i); await loadEmail(); })}>{o.label}</button>
              ))}
            </div>
          )}
          {email.recap && email.mineCount > 0 && (
            <label style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={email.makeTasks !== false} onChange={(e) => { const on = e.target.checked; setEmail({ ...email, makeTasks: on }); jarvisRecapTasksSet(actionId, on).catch(() => loadEmail()); }} />
              Also add my {email.mineCount} {email.mineCount === 1 ? 'action' : 'actions'} to my tasks when it’s sent
            </label>
          )}
          {!email.recap && !edit && (
            <div style={row}><button className="jarvis-btn" onClick={() => setEdit({ to: email.to || '', subject: email.subject || '', body: email.body || '' })}>✏️ Edit</button></div>
          )}
          {edit && (
            <div>
              <input style={field} aria-label="To" value={edit.to} onChange={(e) => setEdit({ ...edit, to: e.target.value })} />
              <input style={field} aria-label="Subject" value={edit.subject} onChange={(e) => setEdit({ ...edit, subject: e.target.value })} />
              <textarea style={field} aria-label="Message" rows={7} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} />
              <div style={row}>
                <button className="jarvis-btn primary" disabled={busy} onClick={saveEdit}>Save changes</button>
                <button className="jarvis-btn" onClick={() => setEdit(null)}>Discard</button>
              </div>
            </div>
          )}
        </div>
      )}
      {check === 'error' && <div style={{ ...row }}><button className="jarvis-btn" onClick={() => { setCheck('loading'); loadEmail(); }}>Couldn’t load the details. Try again</button></div>}
      <div style={row}>
        <button className="jarvis-btn primary" disabled={busy || check !== 'ok' || !!edit} onClick={() => (meeting ? setNote('') : decide(true))}>{label || 'Approve'}</button>
        {label === 'Mark done' && <button className="jarvis-btn" disabled={busy} onClick={snooze}>In 1 hour</button>}
        <button className="jarvis-btn" disabled={busy} onClick={() => decide(false)}>✕ Cancel</button>
        {!email && !meeting && check === 'ok' && <button className="jarvis-btn" disabled={busy} onClick={() => setNote(note === null ? '' : null)}>✏️ Something else</button>}
      </div>
      {note !== null && (
        <div style={{ maxWidth: 460 }}>
          <textarea style={field} autoFocus rows={meeting ? 8 : 3} maxLength={meeting ? 8000 : 1000} value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note for Jarvis"
            placeholder={meeting ? 'Paste or type your notes. Jarvis will turn the actions into tasks.' : 'e.g. reply saying yes · move it to Friday · archive it'} />
          <div style={row}><button className="jarvis-btn primary" disabled={busy || !note.trim()} onClick={sendNote}>Send to Jarvis</button></div>
        </div>
      )}
      {sent && <div className="forwarded" style={{ marginTop: 6 }}>✏️ Sent to Jarvis</div>}
      {error && <div style={{ marginTop: 6, color: '#FF7B7B', fontSize: 13 }}>{error}</div>}
    </div>
  );
}
