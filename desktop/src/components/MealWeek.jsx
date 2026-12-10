import React, { useCallback, useEffect, useState } from 'react';
import { mealWeek, mealSet, mealDelete, mealToGroceries, recipeList } from '../api/cookbook.api';
import { minutesLabel } from '../utils/recipe';

// Desktop meal planner: drag a recipe from the left onto a day (or click a recipe, then a day's ＋).
// Drag a meal to another day to move it. Notes ("Takeaway") go in the box under each day.
const SLOT = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner' };
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const wd = (iso) => new Date(iso + 'T12:00:00Z').toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' });
const dm = (iso) => new Date(iso + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
const btn = { padding: '8px 14px', borderRadius: 8, border: 'none', background: 'var(--accent)', color: '#111', fontWeight: 700, cursor: 'pointer' };
const input = { width: '100%', boxSizing: 'border-box', padding: '6px 8px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--panel-2)', color: 'var(--text)', font: 'inherit', fontSize: 12 };

export default function MealWeek({ onOpen }) {
  const [from, setFrom] = useState(null);
  const [week, setWeek] = useState(null);
  const [recipes, setRecipes] = useState([]);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState(null);     // recipe chosen by click (instead of drag)
  const [slot, setSlot] = useState('dinner');
  const [over, setOver] = useState(null);
  const [msg, setMsg] = useState('');
  const say = (m) => { setMsg(m); setTimeout(() => setMsg((x) => (x === m ? '' : x)), 4000); };

  const load = useCallback(() => mealWeek(from, 7).then(setWeek).catch((e) => say(e.message)), [from]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const t = setTimeout(() => recipeList({ search: q.trim() }).then((r) => setRecipes(r.recipes || [])).catch(() => {}), q ? 250 : 0); return () => clearTimeout(t); }, [q]);

  const run = async (fn) => { try { await fn(); load(); } catch (e) { say(e.message); } };
  const drop = (day, e) => {
    e.preventDefault(); setOver(null);
    const raw = e.dataTransfer.getData('text/plain'); if (!raw) return;
    const x = JSON.parse(raw);
    if (x.recipeId) run(() => mealSet(null, { day, slot, recipeId: x.recipeId }));
    else if (x.mealId) run(() => mealSet(x.mealId, { day }));
  };
  const shop = async () => {
    const start = week.from < week.today ? week.today : week.from;
    try { const r = await mealToGroceries(start, addDays(week.from, 6)); say(`🛒 ${r.added} added to Groceries for ${r.meals} meals${r.alreadyThere ? ` · ${r.alreadyThere} already there` : ''}`); }
    catch (e) { say(e.message); }
  };
  if (!week) return <div className="info-dim" style={{ padding: 20 }}>{msg || 'Loading…'}</div>;
  const can = week.canPlan;
  return (
    <div style={{ display: 'flex', flex: 1, minHeight: 0, gap: 12, padding: '0 16px 16px' }}>
      {can && (
        <div style={{ width: 210, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 6, minHeight: 0 }}>
          <input style={input} placeholder="Search recipes" value={q} onChange={(e) => setQ(e.target.value)} />
          <div style={{ display: 'flex', gap: 4 }}>{Object.entries(SLOT).map(([k, l]) => (
            <button key={k} onClick={() => setSlot(k)} style={{ flex: 1, padding: '4px 0', borderRadius: 8, fontSize: 11, fontWeight: 700, cursor: 'pointer',
              border: `1px solid ${slot === k ? 'var(--accent)' : 'var(--border)'}`, background: slot === k ? 'var(--accent)' : 'transparent', color: slot === k ? '#111' : 'var(--text)' }}>{l}</button>))}</div>
          <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Drag onto a day, or click then ＋ on a day.</div>
          <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
            {recipes.map((r) => (
              <div key={r.id} draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', JSON.stringify({ recipeId: r.id }))}
                onClick={() => setPicked(picked?.id === r.id ? null : r)}
                style={{ padding: '7px 9px', borderRadius: 8, cursor: 'grab', background: picked?.id === r.id ? 'var(--accent)' : 'var(--panel-2)', color: picked?.id === r.id ? '#111' : 'var(--text)' }}>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{r.title}</div>
                <div style={{ fontSize: 11, opacity: 0.7 }}>{[minutesLabel(r.totalMin), r.rating ? `★ ${r.rating}` : null].filter(Boolean).join(' · ')}</div>
              </div>
            ))}
            {!recipes.length && <div className="info-dim" style={{ fontSize: 12 }}>{q ? 'No match.' : 'No recipes yet.'}</div>}
          </div>
        </div>
      )}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <button className="icon-btn" onClick={() => setFrom(addDays(week.from, -7))}>‹</button>
          <b style={{ cursor: from ? 'pointer' : 'default' }} title={from ? 'Back to this week' : ''} onClick={() => setFrom(null)}>{from ? `${dm(week.from)} – ${dm(addDays(week.from, 6))}` : 'This week'}</b>
          <button className="icon-btn" onClick={() => setFrom(addDays(week.from, 7))}>›</button>
          <div style={{ flex: 1, fontSize: 12, color: 'var(--text-dim)', textAlign: 'right' }}>{msg}</div>
          {can && week.days.some((d) => d.meals.some((m) => m.recipeId)) && <button style={btn} onClick={shop}>🛒 Add {from ? 'week' : 'rest of week'} to Groceries</button>}
        </div>
        <div style={{ flex: 1, display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 6, minHeight: 0 }}>
          {week.days.map((d) => {
            const past = d.day < week.today, today = d.day === week.today;
            return (
              <div key={d.day} onDragOver={(e) => { if (can) { e.preventDefault(); setOver(d.day); } }} onDragLeave={() => setOver(null)} onDrop={(e) => can && drop(d.day, e)}
                style={{ background: over === d.day ? 'var(--hover)' : 'var(--panel-2)', borderRadius: 10, padding: 6, display: 'flex', flexDirection: 'column', gap: 5, overflowY: 'auto',
                  outline: today ? '2px solid var(--accent)' : 'none', opacity: past ? 0.55 : 1 }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 4 }}>
                  <b style={{ fontSize: 13 }}>{today ? 'Today' : wd(d.day)}</b><span style={{ fontSize: 11, color: 'var(--text-dim)', flex: 1 }}>{dm(d.day)}</span>
                  {can && picked && <button className="icon-btn" title={`Add ${picked.title}`} onClick={() => run(() => mealSet(null, { day: d.day, slot, recipeId: picked.id }))}>＋</button>}
                </div>
                {d.meals.map((m) => (
                  <div key={m.id} draggable={can} onDragStart={(e) => e.dataTransfer.setData('text/plain', JSON.stringify({ mealId: m.id }))}
                    style={{ background: 'var(--panel)', borderRadius: 8, padding: '5px 6px', fontSize: 12, cursor: can ? 'grab' : 'default' }}>
                    {m.slot !== 'dinner' && <div style={{ fontSize: 10, color: 'var(--text-dim)', fontWeight: 700, textTransform: 'uppercase' }}>{SLOT[m.slot]}</div>}
                    <div style={{ fontWeight: 700, cursor: m.recipeId ? 'pointer' : 'default' }} onClick={() => m.recipeId && onOpen(m.recipeId)}>{m.title}</div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 3, color: 'var(--text-dim)', fontSize: 11 }}>
                      {m.recipeId && <>
                        {can && <button className="icon-btn" style={{ padding: 0, width: 18 }} onClick={() => run(() => mealSet(m.id, { servings: Math.max(1, (+m.servings || 1) - 1) }))}>−</button>}
                        <span>👥 {+m.servings || '?'}</span>
                        {can && <button className="icon-btn" style={{ padding: 0, width: 18 }} onClick={() => run(() => mealSet(m.id, { servings: (+m.servings || 0) + 1 }))}>+</button>}
                      </>}
                      <span style={{ flex: 1 }}>{minutesLabel(m.totalMin)}</span>
                      {can && <button className="icon-btn" style={{ padding: 0, width: 18 }} title="Remove" onClick={() => run(() => mealDelete(m.id))}>✕</button>}
                    </div>
                  </div>
                ))}
                {!d.meals.length && <div style={{ fontSize: 11, color: 'var(--text-dim)', textAlign: 'center', padding: '8px 0' }}>{can && !past ? 'Drop a recipe' : '—'}</div>}
                {can && !past && <input style={{ ...input, marginTop: 'auto' }} placeholder="Note ↵" maxLength={200}
                  onKeyDown={(e) => { if (e.key === 'Enter' && e.target.value.trim()) { const v = e.target.value.trim(); e.target.value = ''; run(() => mealSet(null, { day: d.day, slot, note: v })); } }} />}
              </div>
            );
          })}
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-dim)', paddingTop: 6 }}>Tip: ask Jarvis “plan our dinners for next week”.</div>
      </div>
    </div>
  );
}
