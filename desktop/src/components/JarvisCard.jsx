import React from 'react';
import { parseBrief, parseNotice, parseSystemLine } from '../utils/brief';

// Jarvis messages in a fixed layout (morning brief, weekly review, reminders…) drawn as cards, like on the phone.
const TONE = { schedule: '#8AB4FF', todo: '#7BE0A8', overdue: '#FF7B7B', reminders: '#FFB86B', dinner: '#F5D76E', tomorrow: '#C9A7FF' };
const card = { background: 'var(--panel-2)', border: '1px solid var(--border)', borderRadius: 14, padding: 14, maxWidth: 420, boxSizing: 'border-box' };

function Rows({ rows, color }) {
  const wide = rows.some((r) => (r.when || '').length > 7);
  return rows.map((r, i) => (
    <div key={i} style={{ display: 'flex', gap: 10, padding: '5px 0', borderTop: i ? '1px solid var(--border)' : 'none', alignItems: 'baseline' }}>
      <span style={{ width: wide ? 92 : 56, flexShrink: 0, color, fontWeight: 700, fontSize: 13, whiteSpace: 'nowrap' }}>{r.when}</span>
      <span style={{ flex: 1 }}>{r.title}{r.prio ? <span style={{ color: r.prio === 3 ? '#FF7B7B' : r.prio === 2 ? '#FFB86B' : '#8AB4FF' }}> ●</span> : null}</span>
    </div>
  ));
}

export function jarvisCardFor(text) {
  const brief = parseBrief(text);
  if (brief) return { brief };
  const notice = parseNotice(text);
  if (notice) return { notice };
  const sys = parseSystemLine(text);
  return sys ? { sys } : null;
}

export default function JarvisCard({ card: c }) {
  if (c.sys) return <div style={{ color: 'var(--text-dim)', fontStyle: 'italic' }}>{c.sys}</div>;
  if (c.notice) {
    const n = c.notice, col = TONE[n.tone] || '#8AB4FF';
    return (
      <div style={{ ...card, borderLeft: `4px solid ${col}` }}>
        <div style={{ fontWeight: 700, marginBottom: 4 }}>{n.icon} {n.title}</div>
        {n.body.map((b, i) => <div key={i}>{b}</div>)}
        {n.rows.length > 0 && <div style={{ marginTop: 6 }}><Rows rows={n.rows} color={col} /></div>}
        {n.paras.map((p, i) => <div key={i} style={{ color: 'var(--text-dim)', marginTop: 6, fontSize: 13 }}>{p}</div>)}
      </div>
    );
  }
  const b = c.brief;
  return (
    <div style={card}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingBottom: 10, borderBottom: '1px solid var(--border)' }}>
        <span style={{ fontSize: 30 }}>{b.week ? '📊' : '☀️'}</span>
        <div>
          <div style={{ fontFamily: 'Georgia, serif', fontSize: 20 }}>{b.week ? `Your week, ${b.name}` : `Good morning, ${b.name}`}</div>
          <div style={{ color: 'var(--text-dim)', fontSize: 13 }}>{b.date}</div>
        </div>
      </div>
      {b.chips.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '10px 0' }}>
          {b.chips.map((x, i) => <span key={i} style={{ padding: '3px 10px', borderRadius: 12, background: /overdue/.test(x) ? 'rgba(255,123,123,.18)' : 'var(--hover)', color: /overdue/.test(x) ? '#FF7B7B' : 'inherit', fontWeight: 600, fontSize: 12 }}>{x}</span>)}
        </div>
      )}
      {b.quote && <div style={{ fontStyle: 'italic', borderLeft: '3px solid var(--accent)', paddingLeft: 10, margin: '8px 0', color: 'var(--text-dim)' }}>{b.quote}</div>}
      {b.empty && <div style={{ margin: '8px 0' }}>{b.empty}</div>}
      {b.sections.map((sec, i) => {
        const col = TONE[sec.kind] || '#8AB4FF';
        return (
          <div key={i} style={{ marginTop: 12 }}>
            <div style={{ fontWeight: 700, fontSize: 12, letterSpacing: 0.8, textTransform: 'uppercase', color: col }}>{sec.icon} {sec.title}{sec.count != null ? ` · ${sec.count}` : ''}</div>
            <Rows rows={sec.rows} color={col} />
            {sec.notes.map((n, k) => <div key={k} style={{ color: 'var(--text-dim)', fontSize: 12, marginTop: 4 }}>{n}</div>)}
          </div>
        );
      })}
    </div>
  );
}
