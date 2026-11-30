import React, { useEffect, useState } from 'react';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const pad = (n) => String(n).padStart(2, '0');

export const formatWhen = (d) => {
  const now = new Date();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const day = sameDay(d, now) ? 'Today' : sameDay(d, tomorrow) ? 'Tomorrow' : `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  const h = d.getHours() % 12 || 12;
  return `${day}, ${h}:${pad(d.getMinutes())} ${d.getHours() >= 12 ? 'pm' : 'am'}`;
};

// <input type="datetime-local"> wants "YYYY-MM-DDTHH:mm" in LOCAL time
const toLocalInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const defaultWhen = () => { const d = new Date(Date.now() + 3600e3); d.setSeconds(0, 0); d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5); return d; };
const at = (offset, hour) => { const d = new Date(); d.setDate(d.getDate() + offset); d.setHours(hour, 0, 0, 0); return d; };

export function ScheduleModal({ text, onClose, onConfirm }) {
  const [value, setValue] = useState(toLocalInput(defaultWhen()));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const when = new Date(value);
  const ok = !Number.isNaN(when.getTime());
  const go = async () => {
    if (!ok || when.getTime() < Date.now() + 30000) { setError('Pick a time in the future'); return; }
    setBusy(true);
    try { await onConfirm(when); } catch (e) { setError(e.message || 'Could not schedule'); setBusy(false); }
  };
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="info-head" style={{ background: 'transparent' }}>
          <div className="info-title" style={{ flex: 1 }}>Schedule message</div>
          <button className="icon-btn" title="Close" onClick={onClose}>✕</button>
        </div>
        <div style={{ padding: '0 16px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="info-dim" style={{ textAlign: 'left' }}>{text}</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button className="reaction" onClick={() => { setValue(toLocalInput(defaultWhen())); setError(''); }}>In 1 hour</button>
            <button className="reaction" onClick={() => { const d = at(0, 18); setValue(toLocalInput(d.getTime() > Date.now() ? d : at(1, 18))); setError(''); }}>This evening</button>
            <button className="reaction" onClick={() => { setValue(toLocalInput(at(1, 8))); setError(''); }}>Tomorrow 8 am</button>
          </div>
          <input className="info-input" type="datetime-local" value={value} min={toLocalInput(new Date())}
            onChange={(e) => { setValue(e.target.value); setError(''); }} />
          {ok && <div style={{ fontWeight: 600 }}>Will be sent {formatWhen(when)}</div>}
          {error && <div className="info-error">{error}</div>}
          <button className="info-btn wide" disabled={busy} onClick={go}>{busy ? 'Scheduling…' : '⏰ Schedule'}</button>
        </div>
      </div>
    </div>
  );
}

export function ScheduledListModal({ items, onClose, onCancel }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="info-head" style={{ background: 'transparent' }}>
          <div className="info-title" style={{ flex: 1 }}>Scheduled messages</div>
          <button className="icon-btn" title="Close" onClick={onClose}>✕</button>
        </div>
        <div className="modal-list" style={{ padding: '0 16px 16px' }}>
          {items.length === 0 && <div className="info-dim">Nothing scheduled in this chat.</div>}
          {items.map((it) => (
            <div className="info-row" key={it.id} style={{ alignItems: 'flex-start', borderBottom: '1px solid var(--border)', padding: '10px 0' }}>
              <div className="info-grow">
                <div style={{ color: 'var(--accent)', fontWeight: 600, fontSize: 13 }}>{formatWhen(new Date(it.scheduledFor))}</div>
                <div>{it.content}</div>
              </div>
              <button className="info-btn danger" onClick={() => onCancel(it)}>Cancel</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
