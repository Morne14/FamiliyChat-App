import React, { useCallback, useEffect, useState } from 'react';
import { googleEvents } from '../utils/googleFeed';
import { calList, calSave, calDelete, taskLists, taskListSave, getTasks, taskSave, taskSetDone, taskDelete } from '../api/chat.api';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad = (n) => String(n).padStart(2, '0');
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const dayInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeLabel = (d) => `${d.getHours() % 12 || 12}:${pad(d.getMinutes())} ${d.getHours() >= 12 ? 'pm' : 'am'}`;
const parseDay = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };

export default function Planner({ onClose }) {
  const [tab, setTab] = useState('cal');
  const [month, setMonth] = useState(() => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), 1); });
  const [sel, setSel] = useState(() => new Date());
  const [events, setEvents] = useState([]);
  const [google, setGoogle] = useState({ events: [], error: null, linked: false });
  const [lists, setLists] = useState([]);
  const [listId, setListId] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [remind, setRemind] = useState('10');   // minutes before, '' = none
  const [time, setTime] = useState('');      // '' = all day
  const [scope, setScope] = useState('PRIVATE');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDue, setTaskDue] = useState('');

  const gridStart = new Date(month.getFullYear(), month.getMonth(), 1 - month.getDay());
  const gridEnd = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + 42);

  const loadCal = useCallback(async () => {
    try { const r = await calList(gridStart, gridEnd); setEvents((r?.events || []).map((e) => ({ ...e, s: new Date(e.startsAt), e: new Date(e.endsAt) }))); setError(''); }
    catch (e) { setError(e.message || 'Could not load calendar'); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month]);
  useEffect(() => { loadCal(); }, [loadCal]);
  useEffect(() => { googleEvents(gridStart, gridEnd).then((r) => setGoogle({ ...r, events: r.events.map((e) => ({ ...e, s: new Date(e.startsAt), e: new Date(e.endsAt) })) })); /* eslint-disable-next-line */ }, [month]);

  useEffect(() => { taskLists().then((l) => { setLists(l || []); if (l?.length) setListId((x) => x || l[0].id); }).catch((e) => setError(e.message)); }, []);
  const loadTasks = useCallback(async () => { if (!listId) return; try { setTasks(await getTasks(listId, true)); } catch (e) { setError(e.message); } }, [listId]);
  useEffect(() => { loadTasks(); }, [loadTasks]);

  const onDay = (d) => [...events, ...google.events].filter((e) => { const end = e.allDay ? new Date(e.e.getFullYear(), e.e.getMonth(), e.e.getDate() + 1) : e.e; const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()); const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1); return e.s < next && end > start; }).sort((a, b) => a.s - b.s);
  const dayEvents = onDay(sel);

  const addEvent = async () => {
    if (!title.trim()) return;
    const base = new Date(sel.getFullYear(), sel.getMonth(), sel.getDate());
    let startsAt = base, endsAt = base, allDay = true;
    if (time) { const [h, m] = time.split(':').map(Number); startsAt = new Date(base.getFullYear(), base.getMonth(), base.getDate(), h, m); endsAt = new Date(startsAt.getTime() + 3600e3); allDay = false; }
    try { await calSave({ title: title.trim(), startsAt, endsAt, allDay, scope, remindMin: !allDay && remind !== '' ? Number(remind) : null }); setTitle(''); setTime(''); await loadCal(); } catch (e) { setError(e.message || 'Could not save'); }
  };
  const delEvent = async (ev) => { if (!window.confirm(`Delete "${ev.title}"?`)) return; try { await calDelete(ev.id); await loadCal(); } catch (e) { setError(e.message); } };

  const addTask = async () => {
    if (!taskTitle.trim()) return;
    try {
      let lid = listId;
      if (!lid) { // first task: make a personal list to put it in
        const made = await taskListSave(null, 'My tasks', 'PRIVATE');
        const l = await taskLists(); setLists(l || []); lid = made?.id || l?.[0]?.id; setListId(lid);
      }
      await taskSave({ listId: lid, title: taskTitle.trim(), dueAt: taskDue ? parseDay(taskDue) : null, allDay: true }); setTaskTitle(''); setTaskDue(''); setTasks(await getTasks(lid, true)); } catch (e) { setError(e.message || 'Could not save'); }
  };
  const toggle = async (t) => { try { await taskSetDone(t.id, !t.doneAt); await loadTasks(); } catch (e) { setError(e.message); } };
  const delTask = async (t) => { try { await taskDelete(t.id); await loadTasks(); } catch (e) { setError(e.message); } };

  const cells = Array.from({ length: 42 }, (_, i) => new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i));
  const today = new Date();

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ width: 760, height: '82vh' }} onClick={(e) => e.stopPropagation()}>
        <div className="info-head" style={{ background: 'transparent' }}>
          <div className="info-title" style={{ flex: 1 }}>Planner</div>
          <button className={`info-btn small ${tab === 'cal' ? '' : 'ghost'}`} onClick={() => setTab('cal')}>Calendar</button>
          <button className={`info-btn small ${tab === 'tasks' ? '' : 'ghost'}`} style={{ marginLeft: 6 }} onClick={() => setTab('tasks')}>Tasks</button>
          <button className="icon-btn" title="Close" onClick={onClose}>✕</button>
        </div>
        {google.error && <div className="info-error" style={{ padding: '0 16px' }}>Google Calendar: can’t read the link ({google.error})</div>}
        {error && <div className="info-error" style={{ padding: '0 16px' }}>{error}</div>}
        {tab === 'cal' ? (
          <div style={{ display: 'flex', gap: 16, padding: '0 16px 16px', flex: 1, minHeight: 0 }}>
            <div style={{ flex: 1.3 }}>
              <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}>
                <button className="icon-btn" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>‹</button>
                <div style={{ flex: 1, textAlign: 'center', fontWeight: 700 }}>{MONTHS[month.getMonth()]} {month.getFullYear()}</div>
                <button className="icon-btn" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>›</button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2, textAlign: 'center' }}>
                {DAYS.map((d) => <div key={d} className="info-dim" style={{ fontSize: 11 }}>{d}</div>)}
                {cells.map((d) => {
                  const n = onDay(d).length; const isSel = sameDay(d, sel); const isToday = sameDay(d, today);
                  return (
                    <div key={d.getTime()} onClick={() => setSel(d)} style={{ padding: '8px 0', borderRadius: 8, cursor: 'pointer', opacity: d.getMonth() === month.getMonth() ? 1 : .4, background: isSel ? 'var(--accent)' : 'transparent', color: isSel ? '#fff' : 'inherit', border: isToday && !isSel ? '1px solid var(--accent)' : '1px solid transparent' }}>
                      <div>{d.getDate()}</div>
                      <div style={{ height: 6, fontSize: 8, lineHeight: '6px' }}>{n ? '●'.repeat(Math.min(n, 3)) : ''}</div>
                    </div>
                  );
                })}
              </div>
            </div>
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
              <div style={{ fontWeight: 700, marginBottom: 8 }}>{DAYS[sel.getDay()]} {sel.getDate()} {MONTHS[sel.getMonth()]}</div>
              <div style={{ flex: 1, overflowY: 'auto' }}>
                {dayEvents.length === 0 && <div className="info-dim">Nothing planned.</div>}
                {dayEvents.map((ev) => (
                  <div key={ev.id + ev.startsAt} className="modal-row" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 600, color: ev.scope === 'GOOGLE' ? '#4285F4' : 'inherit' }}>{ev.title}</div>
                      <div className="info-dim" style={{ textAlign: 'left' }}>{ev.allDay ? 'All day' : timeLabel(ev.s)} · {ev.scope === 'GOOGLE' ? 'Google' : ev.scope === 'PRIVATE' ? 'Just me' : 'Family'}</div>
                    </div>
                    {ev.canEdit !== false && <button className="icon-btn" title="Delete" onClick={() => delEvent(ev)}>🗑</button>}
                  </div>
                ))}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 8 }}>
                <input className="info-input" placeholder="New event…" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addEvent()} />
                <div style={{ display: 'flex', gap: 6 }}>
                  <input className="info-input" type="time" value={time} onChange={(e) => setTime(e.target.value)} title="Leave empty for all day" style={{ flex: 1 }} />
                  <select className="info-input" value={scope} onChange={(e) => setScope(e.target.value)} style={{ flex: 1 }}>
                    <option value="PRIVATE">Just me</option><option value="FAMILY">Family</option>
                  </select>
                </div>
                <select className="info-input" value={remind} onChange={(e) => setRemind(e.target.value)} title="Reminder (timed events only)">
                  <option value="">No reminder</option><option value="0">Remind at the time</option><option value="10">Remind 10 min before</option><option value="60">Remind 1 hour before</option><option value="1440">Remind 1 day before</option>
                </select>
                <button className="info-btn wide" onClick={addEvent}>Add to {DAYS[sel.getDay()]} {sel.getDate()}</button>
              </div>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '0 16px 16px', flex: 1, minHeight: 0 }}>
            <select className="info-input" value={listId || ''} onChange={(e) => setListId(e.target.value)}>
              {lists.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.scope === 'PRIVATE' ? 'just me' : 'family'})</option>)}
            </select>
            <div style={{ flex: 1, overflowY: 'auto' }}>
              {tasks.length === 0 && <div className="info-dim">No tasks.</div>}
              {tasks.map((t) => (
                <div key={t.id} className="modal-row" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input type="checkbox" checked={!!t.doneAt} onChange={() => toggle(t)} />
                  <div style={{ flex: 1, textDecoration: t.doneAt ? 'line-through' : 'none', opacity: t.doneAt ? .6 : 1 }}>
                    {t.title}
                    {t.dueAt && <span className="info-dim"> · due {new Date(t.dueAt).getDate()} {MONTHS[new Date(t.dueAt).getMonth()].slice(0, 3)}</span>}
                    {t.assigneeName && <span className="info-dim"> · {t.assigneeName}</span>}
                  </div>
                  <button className="icon-btn" title="Delete" onClick={() => delTask(t)}>🗑</button>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input className="info-input" style={{ flex: 2 }} placeholder="New task…" value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addTask()} />
              <input className="info-input" style={{ flex: 1 }} type="date" value={taskDue} onChange={(e) => setTaskDue(e.target.value)} />
              <button className="info-btn" onClick={addTask}>Add</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
