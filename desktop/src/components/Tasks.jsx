import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { tasksView, taskUpsert, taskSetDone, taskDelete, taskCheck, taskLists, tasksClearOverdue, taskNudge } from '../api/chat.api';
import { searchUsers } from '../api/user.api';
import { parseTask, remindLabel, PRIORITY } from '../utils/taskParse';

// Desktop task board: the same Today view and one-line smart add as the phone, made for the keyboard.
//   N or /  add a task        ↑ ↓ (or J K)  move        Space / X  done        Enter / E  open        S  snooze to tomorrow
//   Delete  delete           Esc  close the editor / leave the add box
const SECTIONS = [['overdue', 'Overdue'], ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['week', 'Next 7 days'], ['later', 'Later'], ['someday', 'No date']];
const PCOLOR = [null, '#3B82F6', '#F59E0B', '#EF4444'];
const REPEATS = [['NONE', 'Never'], ['DAILY', 'Daily'], ['WEEKDAYS', 'Weekdays'], ['WEEKLY', 'Weekly'], ['MONTHLY', 'Monthly'], ['YEARLY', 'Yearly']];
const REMIND = [0, 10, 30, 60, 120, 1440, 2880, 10080];
const pill = (on, color) => ({ padding: '4px 10px', borderRadius: 14, border: `1px solid ${on ? (color || 'var(--accent)') : 'var(--border)'}`, background: on ? (color || 'var(--accent)') : 'transparent', color: on ? '#111' : 'var(--text)', cursor: 'pointer', fontSize: 12, fontWeight: 600 });
const input = { width: '100%', boxSizing: 'border-box', padding: '7px 9px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--panel-2)', color: 'var(--text)', font: 'inherit' };
const pad = (n) => String(n).padStart(2, '0');
const clock = (d) => `${d.getHours() % 12 || 12}:${pad(d.getMinutes())} ${d.getHours() >= 12 ? 'pm' : 'am'}`;
const dayTxt = (d) => d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
const toLocalInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export default function Tasks({ me }) {
  const [view, setView] = useState('mine');
  const [listId, setListId] = useState(null);
  const [data, setData] = useState(null);
  const [lists, setLists] = useState([]);
  const [people, setPeople] = useState([]);
  const [text, setText] = useState('');
  const [sel, setSel] = useState(null);           // selected task id (keyboard)
  const [edit, setEdit] = useState(null);         // task in the editor
  const [err, setErr] = useState('');
  const [toast, setToast] = useState(null);
  const addRef = useRef(null);
  const rootRef = useRef(null);

  const load = useCallback(async () => {
    try { setData(await tasksView(view, view === 'list' ? listId : null)); setErr(''); } catch (e) { setErr(e.message); }
  }, [view, listId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    taskLists().then((l) => setLists(l || [])).catch(() => {});
    searchUsers('').then((u) => setPeople([{ id: me.id, name: 'Me' }, ...((u || []).filter((x) => x.id !== me.id && !x.isBot).map((x) => ({ id: x.id, name: x.name })))])).catch(() => {});
  }, [me.id]);

  const parsed = useMemo(() => (text.trim() ? parseTask(text, { people: people.map((p) => (p.id === me.id ? { ...p, name: me.name || 'Me' } : p)), lists, meId: me.id }) : null), [text, people, lists, me]);
  const flat = useMemo(() => {
    if (!data) return [];
    if (view === 'done') return [{ key: 'done', title: 'Done', items: data.done || [] }];
    return SECTIONS.map(([k, title]) => ({ key: k, title, items: data.sections?.[k] || [] })).filter((x) => x.items.length);
  }, [data, view]);
  const order = flat.flatMap((sec) => sec.items);

  const say = (msg, undoFn) => { setToast({ msg, undoFn }); setTimeout(() => setToast((t) => (t?.msg === msg ? null : t)), 5000); };
  const quickAdd = async () => {
    if (!parsed?.title) return;
    const t = { ...parsed, listId: parsed.listId || (view === 'list' ? listId : undefined) };
    setText('');
    try { await taskUpsert(t); load(); } catch (e) { setText(text); setErr(e.message); }
  };
  const done = async (t) => {
    try {
      await taskSetDone(t.id, !t.doneAt); load();
      say(`${t.doneAt ? 'Not done' : 'Done'}: ${t.title}`, async () => { await taskSetDone(t.id, !!t.doneAt); load(); });
    } catch (e) { setErr(e.message); }
  };
  const snooze = async (t) => {
    const x = new Date(); x.setDate(x.getDate() + 1);
    if (t.dueAt && t.allDay === false) { const o = new Date(t.dueAt); x.setHours(o.getHours(), o.getMinutes(), 0, 0); } else x.setHours(0, 0, 0, 0);
    try { await taskUpsert({ id: t.id, dueAt: x, allDay: !(t.dueAt && t.allDay === false) }); load(); say(`Moved to tomorrow: ${t.title}`); } catch (e) { setErr(e.message); }
  };
  const remove = async (t) => {
    if (!window.confirm(`Delete "${t.title}"?`)) return;
    try { await taskDelete(t.id); setEdit(null); load(); } catch (e) { setErr(e.message); }
  };

  // keyboard
  useEffect(() => {
    const onKey = (e) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
      if (e.key === 'Escape') { if (edit) { setEdit(null); e.stopPropagation(); } else if (typing && rootRef.current?.contains(document.activeElement)) { document.activeElement.blur(); e.stopPropagation(); } return; }
      if (typing || edit || !rootRef.current?.isConnected) return;
      const i = order.findIndex((t) => t.id === sel);
      const cur = order[i];
      if (e.key === 'n' || e.key === '/') { e.preventDefault(); addRef.current?.focus(); }
      else if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); setSel(order[Math.min(order.length - 1, i + 1)]?.id ?? order[0]?.id); }
      else if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); setSel(order[Math.max(0, i - 1)]?.id ?? order[0]?.id); }
      else if (cur && (e.key === ' ' || e.key === 'x')) { e.preventDefault(); done(cur); }
      else if (cur && (e.key === 'Enter' || e.key === 'e')) { e.preventDefault(); setEdit(cur); }
      else if (cur && e.key === 's') { e.preventDefault(); snooze(cur); }
      else if (cur && e.key === 'Delete') { e.preventDefault(); remove(cur); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const Row = ({ t, sec }) => {
    const due = t.dueAt ? new Date(t.dueAt) : null;
    const when = !due ? '' : (sec === 'today' || sec === 'tomorrow') ? (t.allDay ? '' : clock(due)) : `${dayTxt(due)}${t.allDay ? '' : ` ${clock(due)}`}`;
    const bits = [when && `🕒 ${when}`, t.repeat !== 'NONE' && '🔁', t.remindMin?.length && '🔔', t.checklist?.length && `☑ ${t.checklist.filter((c) => c.done).length}/${t.checklist.length}`,
      t.notes && '📝', view !== 'list' && t.listName, t.assigneeId && t.assigneeId !== me.id && `→ ${t.assigneeName}`].filter(Boolean);
    return (
      <div onClick={() => setSel(t.id)} onDoubleClick={() => setEdit(t)} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '7px 10px', borderRadius: 8, cursor: 'default',
        background: sel === t.id ? 'var(--hover)' : 'transparent', outline: sel === t.id ? '1px solid var(--accent)' : 'none' }}>
        <input type="checkbox" checked={!!t.doneAt} onChange={() => done(t)} style={{ marginTop: 3, accentColor: PCOLOR[t.priority] || undefined }} title="Done (Space)" />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ textDecoration: t.doneAt ? 'line-through' : 'none', opacity: t.doneAt ? 0.55 : 1 }}>
            {t.priority ? <b style={{ color: PCOLOR[t.priority] }}>{'!'.repeat(t.priority)} </b> : null}{t.title}
          </div>
          {bits.length > 0 && <div style={{ fontSize: 12, color: sec === 'overdue' ? 'var(--danger)' : 'var(--text-dim)', display: 'flex', gap: 10, flexWrap: 'wrap' }}>{bits.map((b, i) => <span key={i}>{b}</span>)}</div>}
        </div>
        <button className="icon-btn" title="Open (Enter)" onClick={() => setEdit(t)}>›</button>
      </div>
    );
  };

  return (
    <div ref={rootRef} style={{ display: 'flex', gap: 12, padding: '0 16px 16px', flex: 1, minHeight: 0, position: 'relative' }}>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
          {[['mine', 'My tasks'], ['all', 'Everyone']].map(([k, l]) => <button key={k} style={pill(view === k)} onClick={() => setView(k)}>{l}</button>)}
          {lists.map((l) => <button key={l.id} style={pill(view === 'list' && listId === l.id)} onClick={() => { setView('list'); setListId(l.id); }}>{l.scope === 'PRIVATE' ? '🔒 ' : ''}{l.name}</button>)}
          <button style={pill(view === 'done')} onClick={() => setView('done')}>Done</button>
        </div>
        {view !== 'done' && <>
          <input ref={addRef} style={input} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); quickAdd(); } }}
            placeholder="Add a task (N)… e.g. “call mom fri 6pm !high @Chanel #Home remind 1h before”" />
          <div style={{ minHeight: 22, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 12, padding: '4px 2px' }}>
            {parsed && <><b>{parsed.title || '…'}</b>{parsed.chips.map((c) => <span key={c.key} style={{ background: 'var(--panel-2)', color: 'var(--accent)', borderRadius: 8, padding: '1px 7px', fontWeight: 700 }}>{c.label}</span>)}
              <span style={{ color: 'var(--text-dim)' }}>↵ to add · </span><a href="#" onClick={(e) => { e.preventDefault(); setEdit({ ...parsed, listId: parsed.listId || (view === 'list' ? listId : null) }); setText(''); }}>more options</a></>}
          </div>
        </>}
        {err && <div style={{ color: 'var(--danger)', fontSize: 13 }}>{err}</div>}
        <div style={{ flex: 1, overflowY: 'auto' }}>
          {data && view !== 'done' && data.doneToday > 0 && <div style={{ fontSize: 12, color: 'var(--text-dim)', margin: '2px 0 6px' }}>✅ {data.doneToday} done today</div>}
          {!data ? <div className="info-dim">Loading…</div> : flat.length === 0 ? <div className="info-dim" style={{ padding: 30, textAlign: 'center' }}>{view === 'done' ? 'Nothing done yet.' : '☀️ All clear. Press N to add a task.'}</div> :
            flat.map((sec) => (
              <div key={sec.key}>
                <div style={{ fontWeight: 800, margin: '12px 0 4px', color: sec.key === 'overdue' ? 'var(--danger)' : 'var(--text)', display: 'flex', gap: 8, alignItems: 'center' }}>{sec.title} <span style={{ color: 'var(--text-dim)', fontWeight: 600 }}>{sec.items.length}</span>
                  {sec.key === 'overdue' && view === 'mine' && <button className="info-btn small" onClick={async () => { try { const r = await tasksClearOverdue('today'); load(); say(`Moved ${r.moved} to today`); } catch (e) { setErr(e.message); } }}>Move all to today</button>}</div>
                {sec.items.map((t) => <Row key={t.id} t={t} sec={sec.key} />)}
              </div>
            ))}
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-dim)', paddingTop: 6 }}>N add · ↑↓ move · Space done · Enter open · S tomorrow · Del delete</div>
        {toast && <div style={{ position: 'absolute', bottom: 18, left: '50%', transform: 'translateX(-50%)', background: '#323232', color: '#fff', padding: '8px 14px', borderRadius: 8, display: 'flex', gap: 14 }}>
          {toast.msg}{toast.undoFn && <a href="#" style={{ color: '#8ED1FC', fontWeight: 800 }} onClick={(e) => { e.preventDefault(); toast.undoFn(); setToast(null); }}>UNDO</a>}</div>}
      </div>
      {edit && <Editor key={edit.id || 'new'} task={edit} lists={lists} people={people} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} onDelete={remove} />}
    </div>
  );
}

function Editor({ task, lists, people, onClose, onSaved, onDelete }) {
  const [t, setT] = useState(() => ({ title: '', notes: '', dueAt: null, allDay: true, remindMin: [], repeat: 'NONE', repeatEvery: 1, repeatFromDone: false,
    priority: 0, assigneeId: null, checklist: [], ...task, listId: task.listId || (lists.find((l) => l.scope === 'PRIVATE') || lists[0])?.id }));
  const [item, setItem] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setT((x) => ({ ...x, [k]: v }));
  const due = t.dueAt ? new Date(t.dueAt) : null;
  const save = async () => {
    if (!t.title.trim()) return;
    setBusy(true);
    try {
      await taskUpsert({ id: task.id, listId: t.listId, title: t.title.trim(), notes: t.notes || null, dueAt: t.dueAt, allDay: t.allDay, remindMin: t.dueAt ? t.remindMin : [],
        repeat: t.dueAt ? t.repeat : 'NONE', repeatEvery: t.repeatEvery || 1, repeatFromDone: !!t.repeatFromDone, priority: t.priority, assigneeId: t.assigneeId || null, checklist: t.checklist });
      onSaved();
    } catch (e) { alert(e.message); setBusy(false); }
  };
  const lbl = { fontSize: 11, fontWeight: 800, color: 'var(--text-dim)', textTransform: 'uppercase', margin: '10px 0 4px' };
  return (
    <div style={{ width: 340, flexShrink: 0, overflowY: 'auto', background: 'var(--panel-2)', borderRadius: 12, padding: 14 }}
      onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save(); }}>
      <input style={{ ...input, fontSize: 16, fontWeight: 700 }} autoFocus value={t.title} onChange={(e) => set('title', e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} placeholder="Task" />
      <textarea style={{ ...input, minHeight: 60, marginTop: 6 }} value={t.notes || ''} onChange={(e) => set('notes', e.target.value)} placeholder="Notes" />
      <div style={lbl}>When</div>
      <div style={{ display: 'flex', gap: 6 }}>
        <input type="date" style={input} value={due ? toLocalInput(due) : ''} onChange={(e) => {
          if (!e.target.value) { setT((x) => ({ ...x, dueAt: null, remindMin: [], repeat: 'NONE' })); return; }
          const [y, m, d] = e.target.value.split('-').map(Number); const n = new Date(y, m - 1, d, due && !t.allDay ? due.getHours() : 0, due && !t.allDay ? due.getMinutes() : 0); set('dueAt', n);
        }} />
        {due && <input type="time" style={{ ...input, width: 120 }} value={t.allDay ? '' : `${pad(due.getHours())}:${pad(due.getMinutes())}`} onChange={(e) => {
          const n = new Date(due);
          if (!e.target.value) { n.setHours(0, 0, 0, 0); setT((x) => ({ ...x, dueAt: n, allDay: true })); return; }
          const [h, mi] = e.target.value.split(':').map(Number); n.setHours(h, mi, 0, 0); setT((x) => ({ ...x, dueAt: n, allDay: false, remindMin: x.remindMin.length ? x.remindMin : [0] }));
        }} />}
      </div>
      {due && <>
        <div style={lbl}>Remind {t.allDay ? '(from 9am that day)' : ''}</div>
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>{REMIND.map((m) => <button key={m} style={pill(t.remindMin.includes(m))} onClick={() => set('remindMin', t.remindMin.includes(m) ? t.remindMin.filter((x) => x !== m) : [...t.remindMin, m].sort((a, b) => a - b))}>{remindLabel(m)}</button>)}</div>
        <div style={lbl}>Repeat</div>
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>{REPEATS.map(([v, l]) => <button key={v} style={pill(t.repeat === v)} onClick={() => set('repeat', v)}>{l}</button>)}</div>
        {t.repeat !== 'NONE' && <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, fontSize: 13 }}>
          {t.repeat !== 'WEEKDAYS' && <>every <input type="number" min="1" max="365" style={{ ...input, width: 60 }} value={t.repeatEvery || 1} onChange={(e) => set('repeatEvery', Math.max(1, Math.min(365, +e.target.value || 1)))} /></>}
          <label><input type="checkbox" checked={!!t.repeatFromDone} onChange={(e) => set('repeatFromDone', e.target.checked)} /> from when I finish</label>
        </div>}
      </>}
      <div style={lbl}>Priority</div>
      <div style={{ display: 'flex', gap: 4 }}>{[0, 1, 2, 3].map((p) => <button key={p} style={pill(t.priority === p, PCOLOR[p])} onClick={() => set('priority', p)}>{p ? `${'!'.repeat(p)} ${PRIORITY[p]}` : 'None'}</button>)}</div>
      <div style={lbl}>Who</div>
      <select style={input} value={t.assigneeId || ''} onChange={(e) => set('assigneeId', e.target.value || null)}>
        <option value="">Nobody</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <div style={lbl}>List</div>
      <select style={input} value={t.listId || ''} onChange={(e) => set('listId', e.target.value)}>{lists.map((l) => <option key={l.id} value={l.id}>{l.scope === 'PRIVATE' ? '🔒 ' : ''}{l.name}</option>)}</select>
      <div style={lbl}>Checklist</div>
      {t.checklist.map((c, i) => (
        <div key={i} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={!!c.done} onChange={async () => {
            const next = t.checklist.map((x, j) => (j === i ? { ...x, done: !x.done } : x)); set('checklist', next);
            if (task.id) taskCheck(task.id, i, !c.done).catch(() => {});
          }} />
          <span style={{ flex: 1, textDecoration: c.done ? 'line-through' : 'none' }}>{c.text}</span>
          <button className="icon-btn" onClick={() => set('checklist', t.checklist.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      <input style={{ ...input, marginTop: 4 }} value={item} placeholder="Add a step ↵" onChange={(e) => setItem(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && item.trim()) { e.preventDefault(); e.stopPropagation(); set('checklist', [...t.checklist, { text: item.trim(), done: false }]); setItem(''); } }} />
      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        <button className="info-btn" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        <button className="info-btn ghost" onClick={onClose}>Cancel</button>
        <div style={{ flex: 1 }} />
        {task.id && task.assigneeId && task.assigneeName && !task.doneAt && people.some((p) => p.id === task.assigneeId && p.name !== 'Me') &&
          <button className="info-btn ghost" title="Jarvis sends them a reminder" onClick={async () => { try { await taskNudge(task.id); alert(`Jarvis reminded ${task.assigneeName}.`); } catch (e) { alert(e.message); } }}>👋 Remind {task.assigneeName}</button>}
        {task.id && <button className="icon-btn" title="Delete" onClick={() => onDelete(task)}>🗑</button>}
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 6 }}>Ctrl+Enter save · Esc close{task.creatorName ? ` · added by ${task.creatorName}` : ''}</div>
    </div>
  );
}
