import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { finListBudgets, finMonth, finSaveCategory, finSaveTxn, finDeleteTxn, money, toCents } from '../api/finance.api';

// Money on the desktop: month view, plan vs spent by group, activity by day, quick add. Same budgets as the phone.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const GROUPS = [['NEEDS', '🏠 Needs'], ['WANTS', '🎈 Wants'], ['SAVINGS', '🐷 Savings & debt'], ['OTHER', '📦 Other']];
const NEEDS = /rent|mortgage|grocer|utilit|hydro|electric|water|heat|gas\b|insur|transport|fuel|phone|internet|medic|health|child|school|loan|tax|car\b|transit|kids/i;
const SAVE = /saving|invest|emergency|rrsp|tfsa|resp|retire|debt|pension/i;
const WANT = /dining|restaurant|eat|coffee|entertain|fun|shop|cloth|hobby|subscri|travel|holiday|gift|personal|pet|game/i;
const groupOf = (c) => c.group || (SAVE.test(c.name) ? 'SAVINGS' : NEEDS.test(c.name) ? 'NEEDS' : WANT.test(c.name) ? 'WANTS' : 'OTHER');
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const btn = { padding: '8px 14px', borderRadius: 8, border: 'none', background: 'var(--accent)', color: '#111', fontWeight: 700, cursor: 'pointer' };
const ghost = { ...btn, background: 'transparent', color: 'var(--text)', border: '1px solid var(--border)' };
const input = { boxSizing: 'border-box', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--panel-2)', color: 'var(--text)', fontSize: 14 };
const tab = (on) => ({ padding: '6px 16px', borderRadius: 16, border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}`, background: on ? 'var(--accent)' : 'transparent', color: on ? '#111' : 'var(--text)', fontWeight: 600, cursor: 'pointer' });

export default function Money({ onClose }) {
  const now = new Date();
  const [budgets, setBudgets] = useState(null);
  const [bid, setBid] = useState(null);
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() + 1 });
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [view, setView] = useState('budget');
  const [adding, setAdding] = useState(null);
  const [q, setQ] = useState('');
  const budget = (budgets || []).find((b) => b.id === bid) || (budgets || [])[0];

  useEffect(() => { finListBudgets().then(setBudgets).catch((e) => setErr(e.message)); }, []);
  const load = useCallback(() => {
    if (!budget) return;
    finMonth(budget.id, ym.y, ym.m).then((d) => { setData(d); setErr(''); }).catch((e) => setErr(e.message));
  }, [budget?.id, ym.y, ym.m]);
  useEffect(() => { setData(null); load(); }, [load]);
  useEffect(() => { const k = (e) => { if (e.key === 'Escape' && !adding) onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [adding, onClose]);

  const shift = (d) => { const t = new Date(ym.y, ym.m - 1 + d, 1); setYm({ y: t.getFullYear(), m: t.getMonth() + 1 }); };
  const cats = (data?.categories || []).filter((c) => c.kind === 'EXPENSE' && !c.archived);
  const catById = Object.fromEntries((data?.categories || []).map((c) => [c.id, c]));
  const planned = cats.reduce((a, c) => a + (c.limitCents || 0), 0);
  const left = planned ? planned - data.expenseCents : data ? data.incomeCents - data.expenseCents : 0;
  const days = useMemo(() => {
    const needle = q.trim().toLowerCase(), m = new Map();
    for (const t of data?.transactions || []) {
      if (needle && !`${t.note || ''} ${catById[t.categoryId]?.name || ''} ${t.userName}`.toLowerCase().includes(needle)) continue;
      if (!m.has(t.occurredOn)) m.set(t.occurredOn, []); m.get(t.occurredOn).push(t);
    }
    return [...m.entries()];
  }, [data, q]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ width: 'min(900px, 96vw)', height: '90vh', maxHeight: '90vh' }} onClick={(e) => e.stopPropagation()}>
        <div className="info-head" style={{ background: 'transparent', gap: 8, flexShrink: 0 }}>
          <div className="info-title" style={{ flex: 1 }}>💰 Money</div>
          {budgets && budgets.length > 1 && <select value={budget?.id} onChange={(e) => setBid(e.target.value)} style={input}>{budgets.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}
          <button className="icon-btn" onClick={() => shift(-1)}>←</button>
          <b style={{ minWidth: 130, textAlign: 'center' }}>{MONTHS[ym.m - 1]} {ym.y}</b>
          <button className="icon-btn" onClick={() => shift(1)}>→</button>
          <button style={btn} onClick={() => setAdding({})}>＋ Add</button>
          <button className="icon-btn" onClick={onClose}>✕</button>
        </div>
        {err && <div style={{ color: '#f87171', padding: 12 }}>{err}</div>}
        {budgets && !budgets.length && <div className="empty">No budget yet. Create one on your phone (Money tab).</div>}
        {data && (
          <div style={{ flex: 1, overflowY: 'auto', padding: '0 16px 16px' }}>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
              {[[planned ? (left >= 0 ? 'Left in your plan' : 'Over your plan') : 'Left this month', money(Math.abs(left)), left < 0 ? '#f87171' : 'var(--accent)'], ['In', money(data.incomeCents), '#7BE0A8'], ['Out', money(data.expenseCents)], planned ? ['Planned', money(planned)] : null].filter(Boolean).map(([l, v, c]) => (
                <div key={l} style={{ flex: '1 1 150px', background: 'var(--panel-2)', border: '1px solid var(--border)', borderRadius: 12, padding: 12 }}>
                  <div style={{ color: 'var(--text-dim)', fontSize: 12 }}>{l}</div><div style={{ fontSize: 24, fontFamily: 'Georgia, serif', color: c }}>{v}</div>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
              <button style={tab(view === 'budget')} onClick={() => setView('budget')}>Budget</button>
              <button style={tab(view === 'activity')} onClick={() => setView('activity')}>Activity</button>
              {view === 'activity' && <input style={{ ...input, marginLeft: 'auto', width: 240 }} placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />}
            </div>
            {view === 'budget' && GROUPS.map(([k, name]) => {
              const list = cats.filter((c) => groupOf(c) === k && (c.spentCents || c.limitCents)).sort((a, b) => b.spentCents - a.spentCents);
              if (!list.length) return null;
              return (
                <div key={k} style={{ marginBottom: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-dim)', fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 6 }}>
                    <span>{name}</span><span>{money(list.reduce((a, c) => a + c.spentCents, 0))}{list.some((c) => c.limitCents) ? ` of ${money(list.reduce((a, c) => a + (c.limitCents || 0), 0))}` : ''}</span>
                  </div>
                  <div style={{ background: 'var(--panel-2)', border: '1px solid var(--border)', borderRadius: 12 }}>
                    {list.map((c, i) => {
                      const over = c.limitCents && c.spentCents > c.limitCents, pct = c.limitCents ? Math.min(100, (c.spentCents / c.limitCents) * 100) : 0;
                      return (
                        <div key={c.id} style={{ padding: '10px 14px', borderTop: i ? '1px solid var(--border)' : 'none' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>{c.emoji} {c.name}</span><b>{money(c.spentCents)}{c.limitCents ? <span style={{ color: 'var(--text-dim)', fontWeight: 400 }}> / {money(c.limitCents)}</span> : null}</b></div>
                          {c.limitCents ? <div style={{ height: 6, borderRadius: 3, background: 'var(--hover)', marginTop: 6 }}><div style={{ width: `${Math.max(pct, c.spentCents ? 3 : 0)}%`, height: 6, borderRadius: 3, background: over ? '#f87171' : pct > 85 ? '#F5D76E' : 'var(--accent)' }} /></div> : null}
                          {c.limitCents ? <div style={{ fontSize: 12, color: over ? '#f87171' : 'var(--text-dim)', marginTop: 2 }}>{over ? `${money(c.spentCents - c.limitCents)} over` : `${money(c.limitCents - c.spentCents)} left`}</div> : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            {view === 'activity' && (days.length === 0 ? <div className="empty">Nothing here.</div> : days.map(([d, list]) => (
              <div key={d} style={{ marginBottom: 12 }}>
                <div style={{ color: 'var(--text-dim)', fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 4 }}>{new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</div>
                <div style={{ background: 'var(--panel-2)', border: '1px solid var(--border)', borderRadius: 12 }}>
                  {list.map((t, i) => (
                    <div key={t.id} onClick={() => setAdding({ txn: t })} style={{ display: 'flex', gap: 10, padding: '9px 14px', cursor: 'pointer', borderTop: i ? '1px solid var(--border)' : 'none', alignItems: 'center' }}>
                      <span style={{ width: 24 }}>{catById[t.categoryId]?.emoji || '•'}</span>
                      <span style={{ flex: 1 }}>{t.note || catById[t.categoryId]?.name || 'Uncategorised'}<span style={{ color: 'var(--text-dim)', fontSize: 12 }}> · {t.userName}</span></span>
                      <b style={{ color: t.kind === 'INCOME' ? '#7BE0A8' : 'inherit' }}>{t.kind === 'INCOME' ? '+' : '−'}{money(t.amountCents)}</b>
                    </div>
                  ))}
                </div>
              </div>
            )))}
          </div>
        )}
        {adding && <AddTxn budget={budget} data={data} initial={adding} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); load(); }} />}
      </div>
    </div>
  );
}

function AddTxn({ budget, data, initial, onClose, onSaved }) {
  const t = initial.txn;
  const [kind, setKind] = useState(t?.kind || 'EXPENSE');
  const [amount, setAmount] = useState(t ? String(t.amountCents / 100) : '');
  const [note, setNote] = useState(t?.note || '');
  const [cat, setCat] = useState(t?.categoryId || null);
  const [day, setDay] = useState(t?.occurredOn || iso(new Date()));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const cats = data.categories.filter((c) => c.kind === kind && !c.archived);
  const save = async () => {
    const cents = toCents(amount); if (!cents) { setErr('Enter an amount'); return; }
    setBusy(true);
    try { await finSaveTxn(budget.id, { id: t?.id, categoryId: cat, kind, amountCents: cents, note: note.trim(), occurredOn: day }); onSaved(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <div className="modal-backdrop" style={{ zIndex: 70 }} onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div className="modal" style={{ width: 440, padding: 18, gap: 10 }} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') onClose(); }}>
        <div style={{ display: 'flex', gap: 6 }}>{['EXPENSE', 'INCOME'].map((k) => <button key={k} style={tab(kind === k)} onClick={() => { setKind(k); setCat(null); }}>{k === 'EXPENSE' ? 'Expense' : 'Income'}</button>)}</div>
        <input style={{ ...input, fontSize: 28, textAlign: 'center' }} autoFocus placeholder="$0" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{cats.map((c) => <button key={c.id} style={tab(cat === c.id)} onClick={() => setCat(c.id)}>{c.emoji} {c.name}</button>)}</div>
        <input style={input} placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
        <input style={input} type="date" value={day} onChange={(e) => setDay(e.target.value)} />
        {err && <div style={{ color: '#f87171' }}>{err}</div>}
        <div style={{ display: 'flex', gap: 8 }}>
          <button style={{ ...btn, flex: 1, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={save}>{t ? 'Save' : 'Add'}</button>
          {t && <button style={{ ...ghost, color: '#f87171' }} onClick={async () => { if (window.confirm('Delete this?')) { try { await finDeleteTxn(budget.id, t.id); onSaved(); } catch (e) { setErr(e.message); } } }}>Delete</button>}
          <button style={ghost} onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
