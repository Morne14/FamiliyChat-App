import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { boardList, boardGet, boardSave, boardDelete, boardPut, boardRemove, boardRestore, goalTasks, goalStep, newId, boardUpload } from '../api/boards.api';
import { useSignedUrl } from '../utils/media';
import { compressImage } from '../utils/imageCompress';
import { INK, NOTE_COLORS, BACKGROUNDS, parsePts, smoothPath, strokeHit, strokeItem, bgStyle } from '../utils/boardDraw';

// Boards on the desktop: the same vision boards and whiteboards as the phones, shared live.
// Mouse / pen drawing, notes, boxes, photos, goals. The server decides who may see and change what.
const btn = { padding: '8px 14px', borderRadius: 8, border: 'none', background: 'var(--accent)', color: '#111', fontWeight: 700, cursor: 'pointer' };
const ghost = { ...btn, background: 'transparent', color: 'var(--text)', border: '1px solid var(--border)' };
const tabStyle = (on) => ({ padding: '6px 16px', borderRadius: 16, border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}`, background: on ? 'var(--accent)' : 'transparent', color: on ? '#111' : 'var(--text)', fontWeight: 600, cursor: 'pointer' });
const input = { boxSizing: 'border-box', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--panel-2)', color: 'var(--text)', fontSize: 14 };

export default function Boards({ onClose }) {
  const [view, setView] = useState({ kind: 'list' });
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape' && view.kind === 'list' && !(e.target instanceof HTMLInputElement)) onClose(); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [view, onClose]);
  return (
    <div className="modal-backdrop" onClick={view.kind === 'list' ? onClose : undefined}>
      <div className="modal" style={{ width: 'min(1200px, 96vw)', height: '90vh', maxHeight: '90vh' }} onClick={(e) => e.stopPropagation()}>
        {view.kind === 'list'
          ? <List onOpen={(id) => setView({ kind: 'board', id })} onClose={onClose} />
          : <BoardView id={view.id} onBack={() => setView({ kind: 'list' })} onClose={onClose} />}
      </div>
    </div>
  );
}

function Head({ title, onBack, onClose, children }) {
  return (
    <div className="info-head" style={{ background: 'transparent', gap: 6, flexShrink: 0 }}>
      {onBack && <button className="icon-btn" title="Back" onClick={onBack}>←</button>}
      <div className="info-title" style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</div>
      {children}
      {onClose && <button className="icon-btn" title="Close (Esc)" onClick={onClose}>✕</button>}
    </div>
  );
}

function List({ onOpen, onClose }) {
  const [kind, setKind] = useState('vision');
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [making, setMaking] = useState(false);
  const [title, setTitle] = useState('');
  const [bg, setBg] = useState(0);
  const load = useCallback(() => { setData(null); setErr(''); boardList(kind).then(setData).catch((e) => setErr(e.message || 'Could not load')); }, [kind]);
  useEffect(() => { load(); }, [load]);
  const create = async () => {
    try {
      const b = await boardSave(null, { title: title.trim() || (kind === 'whiteboard' ? 'New whiteboard' : 'New board'), kind, template: kind === 'vision' ? 'blank' : undefined, background: BACKGROUNDS[kind === 'whiteboard' ? [1, 8, 9, 0][bg % 4] : bg] });
      onOpen(b.id);
    } catch (e) { setErr(e.message); }
  };
  const boards = data?.boards || [];
  const sub = (b) => [b.goals ? `${b.goals} goal${b.goals === 1 ? '' : 's'}` : null, b.achieved ? `${b.achieved} achieved` : null, !b.goals && b.items ? `${b.items} thing${b.items === 1 ? '' : 's'}` : null, b.role !== 'owner' && !b.familyBoard ? 'shared' : null].filter(Boolean).join(' · ') || 'Empty';
  return (
    <>
      <Head title="🖼️ Boards" onClose={onClose}>
        <button style={tabStyle(kind === 'vision')} onClick={() => setKind('vision')}>Dreams</button>
        <button style={tabStyle(kind === 'whiteboard')} onClick={() => setKind('whiteboard')}>Whiteboards</button>
        <button style={btn} onClick={() => setMaking((m) => !m)}>＋ New</button>
      </Head>
      {making && (
        <div style={{ display: 'flex', gap: 8, padding: '0 16px 12px', alignItems: 'center', flexWrap: 'wrap' }}>
          <input style={{ ...input, flex: 1, minWidth: 200 }} autoFocus placeholder={kind === 'whiteboard' ? 'Whiteboard name' : 'Board name'} value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create()} />
          {(kind === 'whiteboard' ? [1, 8, 9, 0] : [0, 6, 7, 4]).map((bi, n) => (
            <button key={bi} title={BACKGROUNDS[bi].name} onClick={() => setBg(n)} style={{ width: 34, height: 34, borderRadius: 8, cursor: 'pointer', border: bg % 4 === n ? '2px solid var(--accent)' : '1px solid var(--border)', ...bgStyle(BACKGROUNDS[bi]) }} />
          ))}
          <button style={btn} onClick={create}>Create</button>
        </div>
      )}
      <div style={{ flex: 1, overflowY: 'auto', padding: '0 16px 16px' }}>
        {err && <div style={{ color: '#f87171', padding: 8 }}>{err}</div>}
        {!data && !err && <div className="empty">Loading…</div>}
        {data && boards.length === 0 && <div className="empty" style={{ textAlign: 'center' }}>{kind === 'whiteboard' ? 'No whiteboards yet. Create one to draw plans and sticky notes.' : 'No boards yet. Create one for your dreams and goals.'}</div>}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 14 }}>
          {boards.map((b) => (
            <div key={b.id} onClick={() => onOpen(b.id)} style={{ cursor: 'pointer', borderRadius: 14, overflow: 'hidden', border: '1px solid var(--border)', background: 'var(--panel-2)' }}>
              <div style={{ height: 130, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 38, ...bgStyle(b.background) }}>{b.familyBoard ? '🏡' : '✨'}</div>
              <div style={{ padding: '10px 12px' }}>
                <div style={{ fontWeight: 700 }}>{b.title}</div>
                <div style={{ color: 'var(--text-dim)', fontSize: 13 }}>{sub(b)}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

// ---------- items ----------
function Item({ it, editing, onEditDone }) {
  const d = it.data || {};
  const photo = useSignedUrl(it.type === 'photo' ? d.url : it.type === 'goal' ? d.photo : null);
  const box = { position: 'absolute', left: it.x, top: it.y, width: it.w, height: it.h, transform: it.rot ? `rotate(${it.rot}deg)` : undefined, zIndex: it.z || 0 };
  const W = it.w, H = it.h;
  let body = null;
  if (it.type === 'stroke') {
    body = <svg width={W} height={H} viewBox={`0 0 ${d.vw || W} ${d.vh || H}`} preserveAspectRatio="none" style={{ overflow: 'visible' }}><path d={smoothPath(parsePts(d.pts))} stroke={d.color || '#1d1d1f'} strokeWidth={d.sw || 4} strokeLinecap="round" strokeLinejoin="round" fill="none" opacity={d.alpha || 1} /></svg>;
  } else if (it.type === 'shape') {
    const sw = d.sw || 4, i = sw / 2, stroke = d.stroke || '#1d1d1f', fill = d.fill || 'none';
    let s;
    if (d.kind === 'ellipse') s = <ellipse cx={W / 2} cy={H / 2} rx={Math.max(1, W / 2 - i)} ry={Math.max(1, H / 2 - i)} stroke={stroke} strokeWidth={sw} fill={fill} />;
    else if (d.kind === 'diamond') s = <polygon points={`${W / 2},${i} ${W - i},${H / 2} ${W / 2},${H - i} ${i},${H / 2}`} stroke={stroke} strokeWidth={sw} fill={fill} strokeLinejoin="round" />;
    else if (d.kind === 'triangle') s = <polygon points={`${W / 2},${i} ${W - i},${H - i} ${i},${H - i}`} stroke={stroke} strokeWidth={sw} fill={fill} strokeLinejoin="round" />;
    else s = <rect x={i} y={i} width={Math.max(1, W - sw)} height={Math.max(1, H - sw)} rx={d.kind === 'round' ? Math.min(36, W / 4, H / 4) : 4} stroke={stroke} strokeWidth={sw} fill={fill} />;
    body = (
      <>
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>{s}</svg>
        {editing
          ? <TextEdit value={d.text || ''} onDone={onEditDone} style={{ position: 'absolute', inset: '10% 8%', textAlign: 'center', fontSize: d.size || 22 }} />
          : !!d.text && <div style={{ position: 'absolute', left: '8%', right: '8%', top: 0, bottom: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', fontSize: d.size || 22, color: d.tcolor || stroke, fontFamily: '"Segoe Print", "Comic Sans MS", cursive', pointerEvents: 'none' }}>{d.text}</div>}
      </>
    );
  } else if (it.type === 'arrow') {
    const sw = d.sw || 5, y = H / 2, hs = Math.max(sw * 3.2, 16), c = d.color || '#1d1d1f', two = d.kind === 'double', arrow = d.kind !== 'line';
    body = <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}><path d={`M${two ? hs * 0.8 : sw / 2} ${y} L${arrow ? W - hs * 0.8 : W - sw / 2} ${y}`} stroke={c} strokeWidth={sw} strokeLinecap="round" />
      {arrow && <polygon points={`${W - 1},${y} ${W - hs},${y - hs * 0.55} ${W - hs},${y + hs * 0.55}`} fill={c} />}{two && <polygon points={`1,${y} ${hs},${y - hs * 0.55} ${hs},${y + hs * 0.55}`} fill={c} />}</svg>;
  } else if (it.type === 'note') {
    const size = Math.max(11, Math.round(W * (d.size ? d.size / 220 : 0.105)));
    body = (
      <div style={{ width: W, height: H, background: d.color || NOTE_COLORS[0], padding: W * 0.08, boxSizing: 'border-box', boxShadow: '0 6px 14px rgba(0,0,0,.35)', overflow: 'hidden' }}>
        {editing
          ? <TextEdit value={d.text || ''} onDone={onEditDone} style={{ width: '100%', height: '100%', fontSize: size }} />
          : <div style={{ fontFamily: '"Segoe Print", "Comic Sans MS", cursive', fontSize: size, lineHeight: 1.2, color: '#33302a', whiteSpace: 'pre-wrap' }}>{d.text || 'Double-click to write'}</div>}
      </div>
    );
  } else if (it.type === 'text') {
    body = editing
      ? <TextEdit value={d.text || ''} onDone={onEditDone} style={{ width: '100%', height: '100%', fontSize: d.size || 40, color: d.color || '#fff', textAlign: d.align || 'center' }} />
      : <div style={{ width: W, height: H, display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: d.align || 'center', color: d.color || '#fff', fontSize: d.size || 40, lineHeight: 1.18, fontFamily: d.font === 'bold' ? 'Impact, sans-serif' : d.font === 'hand' ? '"Segoe Print", cursive' : 'Georgia, serif', fontStyle: d.italic ? 'italic' : 'normal', textShadow: d.shadow ? '0 2px 6px rgba(0,0,0,.5)' : 'none' }}>{d.text || 'Double-click to write'}</div>;
  } else if (it.type === 'sticker') {
    body = <div style={{ width: W, height: H, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: Math.min(W, H) * 0.8 }}>{d.emoji || '⭐'}</div>;
  } else if (it.type === 'photo') {
    const frame = d.frame || 'none', pol = frame === 'polaroid', pad = pol ? W * 0.045 : 0, padB = pol ? Math.max(W * 0.16, 30) : 0;
    const crop = d.crop && d.crop.w > 0 && d.crop.h > 0 ? d.crop : { x: 0, y: 0, w: 1, h: 1 };
    const iw = Math.max(4, W - 2 * pad), ih = Math.max(4, H - pad - padB);
    body = (
      <div style={{ width: W, height: H, position: 'relative', background: pol ? '#fbfaf6' : 'transparent', borderRadius: pol ? 3 : 0, boxShadow: frame !== 'none' && frame !== 'round' ? '0 6px 14px rgba(0,0,0,.35)' : 'none' }}>
        <div style={{ position: 'absolute', left: pad, top: pad, width: iw, height: ih, overflow: 'hidden', background: '#2a2f3a', borderRadius: frame === 'round' ? '50%' : frame === 'shadow' ? 14 : 0 }}>
          {photo && <img alt="" draggable={false} src={photo} style={{ position: 'absolute', width: iw / crop.w, height: ih / crop.h, left: (-crop.x * iw) / crop.w, top: (-crop.y * ih) / crop.h }} />}
          {!pol && !!d.caption && <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: '4px 8px', background: 'rgba(0,0,0,.5)', color: '#fff', fontSize: 13 }}>{d.caption}</div>}
        </div>
        {pol && <div style={{ position: 'absolute', left: pad, right: pad, bottom: 0, height: padB, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#333', fontFamily: 'cursive', fontSize: Math.max(13, W * 0.07) }}>{d.caption || ''}</div>}
      </div>
    );
  } else if (it.type === 'goal') {
    const pct = Math.round(d.progress || 0), achieved = !!it.achievedAt, m = d.money, k = Math.max(0.55, Math.min(W / 300, 2));
    body = (
      <div style={{ width: W, height: H, borderRadius: 22 * k, overflow: 'hidden', background: d.color || '#1d2536', position: 'relative', boxShadow: '0 6px 14px rgba(0,0,0,.35)', border: achieved ? '3px solid #ffd54a' : 'none', boxSizing: 'border-box' }}>
        {photo && <img alt="" draggable={false} src={photo} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />}
        <div style={{ position: 'absolute', inset: 0, background: `linear-gradient(transparent, rgba(0,0,0,${photo ? 0.78 : 0.35}))` }} />
        {!photo && !!d.emoji && <div style={{ position: 'absolute', right: 14 * k, bottom: 10 * k, fontSize: 92 * k, opacity: 0.22 }}>{d.emoji}</div>}
        <div style={{ position: 'absolute', top: 14 * k, right: 14 * k, width: 52 * k, height: 52 * k, borderRadius: '50%', background: `conic-gradient(${achieved ? '#ffd54a' : '#4ade80'} ${(achieved ? 100 : pct) * 3.6}deg, rgba(255,255,255,.2) 0)`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ width: 40 * k, height: 40 * k, borderRadius: '50%', background: '#1d2536', color: '#fff', fontWeight: 700, fontSize: 13 * k, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{achieved ? '✓' : pct + '%'}</div>
        </div>
        <div style={{ position: 'absolute', left: 16 * k, right: 16 * k, bottom: 14 * k, color: '#fff' }}>
          {editing
            ? <TextEdit value={d.title || ''} onDone={onEditDone} single style={{ width: '100%', fontSize: 24 * k }} />
            : <div style={{ fontFamily: 'Georgia, serif', fontSize: 26 * k, lineHeight: 1.1, textShadow: '0 1px 5px rgba(0,0,0,.5)' }}>{!photo && d.emoji ? d.emoji + '  ' : ''}{d.title || 'My goal'}</div>}
          {d.stepsTotal > 0 && <div style={{ fontSize: 13 * k, opacity: 0.85 }}>{d.stepsDone} of {d.stepsTotal} steps done</div>}
          {d.due && <div style={{ fontSize: 13 * k, opacity: 0.85 }}>By {d.due}</div>}
          {m && m.pct !== undefined && (
            <div style={{ marginTop: 6 * k }}>
              <div style={{ height: 7 * k, borderRadius: 4, background: 'rgba(255,255,255,.25)', overflow: 'hidden' }}><div style={{ width: `${Math.max(0, Math.min(100, m.pct || 0))}%`, height: '100%', background: '#ffd54a' }} /></div>
              <div style={{ fontSize: 12 * k, opacity: 0.85, marginTop: 3 }}>{m.savedCents !== undefined ? `$${Math.round(m.savedCents / 100).toLocaleString()} of $${Math.round(m.targetCents / 100).toLocaleString()}` : `${m.pct || 0}% saved`}</div>
            </div>
          )}
        </div>
      </div>
    );
  }
  return <div data-item={it.id} style={box}>{body}</div>;
}

function TextEdit({ value, onDone, style, single }) {
  const [v, setV] = useState(value);
  const ref = useRef(null);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const done = (save) => onDone(save ? v : null);
  return (
    <textarea ref={ref} value={v} rows={single ? 1 : undefined} onChange={(e) => setV(e.target.value)} onBlur={() => done(true)}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') done(false); if (e.key === 'Enter' && (single || e.ctrlKey)) { e.preventDefault(); done(true); } }}
      style={{ ...style, background: 'rgba(255,255,255,.92)', color: '#222', border: '2px solid var(--accent)', borderRadius: 6, resize: 'none', fontFamily: 'inherit', boxSizing: 'border-box', padding: 4 }} />
  );
}

// ---------- one board ----------
function BoardView({ id, onBack, onClose }) {
  const [board, setBoard] = useState(null);
  const [items, setItems] = useState([]);
  const [err, setErr] = useState('');
  const [tool, setTool] = useState('select');
  const [color, setColor] = useState(INK[0]);
  const [sw, setSw] = useState(4);
  const [sel, setSel] = useState(null);
  const [edit, setEdit] = useState(null);
  const [vp, setVp] = useState({ x: 0, y: 0, k: 1 });
  const [undo, setUndo] = useState(null);
  const [live, setLive] = useState(null);       // stroke being drawn (world points)
  const [notice, setNotice] = useState('');
  const wrap = useRef(null), pending = useRef(new Map()), timer = useRef(null), drag = useRef(null), fitted = useRef(false);
  const vpRef = useRef(vp); vpRef.current = vp;
  const itemsRef = useRef(items); itemsRef.current = items;
  const canEdit = board && (board.role === 'owner' || board.role === 'edit');
  const wb = board?.kind === 'whiteboard';

  const fit = useCallback((list) => {
    const el = wrap.current; if (!el) return;
    const its = (list || itemsRef.current).filter((i) => i.type !== 'stroke' || true);
    const { width, height } = el.getBoundingClientRect();
    if (!its.length) { setVp({ x: width / 2, y: height / 2, k: 1 }); return; }
    const x0 = Math.min(...its.map((i) => i.x)), y0 = Math.min(...its.map((i) => i.y)), x1 = Math.max(...its.map((i) => i.x + i.w)), y1 = Math.max(...its.map((i) => i.y + i.h));
    const k = Math.max(0.15, Math.min(1.2, Math.min((width - 120) / Math.max(1, x1 - x0), (height - 120) / Math.max(1, y1 - y0))));
    setVp({ k, x: width / 2 - ((x0 + x1) / 2) * k, y: height / 2 - ((y0 + y1) / 2) * k });
  }, []);

  const load = useCallback(async (first) => {
    if (pending.current.size && !first) return;
    try {
      const b = await boardGet(id);
      setBoard(b); setItems(b.items || []);
      if (first || !fitted.current) { fitted.current = true; setTimeout(() => fit(b.items || []), 0); }
    } catch (e) { setErr(e.message || 'Could not open this board'); }
  }, [id, fit]);
  useEffect(() => { fitted.current = false; load(true); }, [load]);
  useEffect(() => {
    let t; const later = () => { clearTimeout(t); t = setTimeout(() => load(false), 350); };
    const me = supabase.auth.getUser().then((r) => r.data?.user?.id);
    const ch = supabase.channel(`dboard-${id}`)
      .on('postgres_changes', { event: '*', schema: 'familychat', table: 'BoardItem', filter: `boardId=eq.${id}` }, async (p) => { if (p.new?.updatedBy !== (await me)) later(); })
      .on('postgres_changes', { event: 'UPDATE', schema: 'familychat', table: 'Board', filter: `id=eq.${id}` }, later)
      .subscribe();
    const poll = setInterval(() => { if (!pending.current.size) load(false); }, 45000);
    return () => { clearTimeout(t); clearInterval(poll); supabase.removeChannel(ch); };
  }, [id, load]);

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    const batch = [...pending.current.values()]; pending.current.clear();
    if (!batch.length) return;
    try { await boardPut(id, batch); } catch (e) { setNotice(e.message || 'Could not save'); load(true); }
  }, [id, load]);
  const queue = (patch, delay = 300) => {
    const cur = pending.current.get(patch.id) || { id: patch.id };
    pending.current.set(patch.id, { ...cur, ...patch });
    clearTimeout(timer.current); timer.current = setTimeout(flush, delay);
  };
  useEffect(() => () => { flush(); }, [flush]);
  useEffect(() => { if (!notice) return undefined; const t = setTimeout(() => setNotice(''), 4000); return () => clearTimeout(t); }, [notice]);

  const patchLocal = (iid, patch) => setItems((l) => l.map((i) => (i.id === iid ? { ...i, ...patch } : i)));
  const zTop = () => (itemsRef.current.reduce((m, i) => Math.max(m, i.z || 0), 0) || 0) + 1;
  const add = (it) => { setItems((l) => [...l, it]); queue({ id: it.id, type: it.type, x: it.x, y: it.y, w: it.w, h: it.h, rot: it.rot || 0, z: it.z, data: it.data }, 120); };
  const toWorld = (cx, cy) => { const r = wrap.current.getBoundingClientRect(), v = vpRef.current; return [(cx - r.left - v.x) / v.k, (cy - r.top - v.y) / v.k]; };
  const centerWorld = () => { const r = wrap.current.getBoundingClientRect(); return toWorld(r.left + r.width / 2, r.top + r.height / 2); };

  const remove = async (ids) => {
    if (!ids.length || !canEdit) return;
    try { await flush(); await boardRemove(id, ids); setItems((l) => l.filter((i) => !ids.includes(i.id))); setSel(null); setUndo({ ids }); setTimeout(() => setUndo((u) => (u?.ids === ids ? null : u)), 8000); }
    catch (e) { setNotice(e.message); }
  };
  const restore = async () => { if (!undo) return; try { await boardRestore(id, undo.ids); setUndo(null); load(true); } catch (e) { setNotice(e.message); } };

  // ----- pointer handling -----
  const target = (e) => e.target.closest?.('[data-item]')?.getAttribute('data-item');
  const down = (e) => {
    if (e.button !== 0 || edit) return;
    wrap.current.setPointerCapture?.(e.pointerId);
    const [wx, wy] = toWorld(e.clientX, e.clientY);
    const handle = e.target.closest?.('[data-handle]');
    if (canEdit && tool === 'pen') { drag.current = { mode: 'pen', pts: [[wx, wy]] }; setLive([[wx, wy]]); return; }
    if (canEdit && tool === 'eraser') { drag.current = { mode: 'erase', hit: new Set() }; eraseAt(wx, wy); return; }
    if (canEdit && ['note', 'box', 'circle', 'text'].includes(tool)) { place(tool, wx, wy); return; }
    if (handle && canEdit && sel) { const it = itemsRef.current.find((i) => i.id === sel); if (it) drag.current = { mode: 'resize', id: sel, sx: e.clientX, sy: e.clientY, w: it.w, h: it.h }; return; }
    const tid = target(e);
    if (tid) {
      setSel(tid);
      const it = itemsRef.current.find((i) => i.id === tid);
      if (canEdit && it) drag.current = { mode: 'move', id: tid, sx: e.clientX, sy: e.clientY, ox: it.x, oy: it.y, moved: false };
      return;
    }
    setSel(null);
    drag.current = { mode: 'pan', sx: e.clientX, sy: e.clientY, ox: vpRef.current.x, oy: vpRef.current.y };
  };
  const eraseAt = (wx, wy) => {
    const r = 10 / vpRef.current.k, d = drag.current;
    for (const it of itemsRef.current) if (it.type === 'stroke' && !d.hit.has(it.id) && strokeHit(it, wx, wy, r)) d.hit.add(it.id);
    if (d.hit.size) setItems((l) => l.map((i) => (d.hit.has(i.id) ? { ...i, _gone: true } : i)));
  };
  const move = (e) => {
    const d = drag.current; if (!d) return;
    const k = vpRef.current.k;
    if (d.mode === 'pan') setVp({ ...vpRef.current, x: d.ox + e.clientX - d.sx, y: d.oy + e.clientY - d.sy });
    else if (d.mode === 'move') { const nx = Math.round(d.ox + (e.clientX - d.sx) / k), ny = Math.round(d.oy + (e.clientY - d.sy) / k); d.moved = d.moved || Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) > 3; if (d.moved) patchLocal(d.id, { x: nx, y: ny }); }
    else if (d.mode === 'resize') patchLocal(d.id, { w: Math.max(20, Math.round(d.w + (e.clientX - d.sx) / k)), h: Math.max(12, Math.round(d.h + (e.clientY - d.sy) / k)) });
    else if (d.mode === 'pen') { const [wx, wy] = toWorld(e.clientX, e.clientY), l = d.pts[d.pts.length - 1]; if (Math.hypot(wx - l[0], wy - l[1]) * k > 2) { d.pts.push([wx, wy]); setLive([...d.pts]); } }
    else if (d.mode === 'erase') { const [wx, wy] = toWorld(e.clientX, e.clientY); eraseAt(wx, wy); }
  };
  const up = () => {
    const d = drag.current; drag.current = null; if (!d) return;
    if (d.mode === 'move' && d.moved) { const it = itemsRef.current.find((i) => i.id === d.id); if (it) queue({ id: d.id, x: it.x, y: it.y }); }
    if (d.mode === 'resize') { const it = itemsRef.current.find((i) => i.id === d.id); if (it) queue({ id: d.id, w: it.w, h: it.h }); }
    if (d.mode === 'pen') {
      setLive(null);
      const pts = d.pts.length === 1 ? [d.pts[0], [d.pts[0][0] + 0.1, d.pts[0][1]]] : d.pts;
      add(strokeItem(newId(), pts, color, sw, zTop()));
    }
    if (d.mode === 'erase' && d.hit.size) { const ids = [...d.hit]; setItems((l) => l.filter((i) => !i._gone)); remove(ids); }
  };
  const place = (t, wx, wy) => {
    const z = zTop(), base = { id: newId(), rot: 0, z };
    let it;
    if (t === 'note') it = { ...base, type: 'note', x: Math.round(wx - 100), y: Math.round(wy - 100), w: 200, h: 200, data: { text: '', color: NOTE_COLORS[Math.floor(Math.random() * NOTE_COLORS.length)] } };
    else if (t === 'box') it = { ...base, type: 'shape', x: Math.round(wx - 110), y: Math.round(wy - 70), w: 220, h: 140, data: { kind: 'rect', stroke: color, fill: '', sw: 4, text: '' } };
    else if (t === 'circle') it = { ...base, type: 'shape', x: Math.round(wx - 100), y: Math.round(wy - 100), w: 200, h: 200, data: { kind: 'ellipse', stroke: color, fill: '', sw: 4, text: '' } };
    else it = { ...base, type: 'text', x: Math.round(wx - 200), y: Math.round(wy - 40), w: 400, h: 80, data: { text: '', font: 'elegant', size: 40, color: '#ffffff', align: 'center' } };
    add(it); setTool('select'); setSel(it.id); setEdit(it.id);
  };
  const addFree = (type, w, h, data) => { const [cx, cy] = centerWorld(); const it = { id: newId(), type, x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w, h, rot: 0, z: zTop(), data }; add(it); setSel(it.id); return it; };

  useEffect(() => {
    const el = wrap.current; if (!el) return undefined;
    const wheel = (e) => {
      e.preventDefault();
      const r = el.getBoundingClientRect(), v = vpRef.current, f = Math.exp(-e.deltaY * 0.0015), k = Math.max(0.1, Math.min(3, v.k * f));
      const cx = e.clientX - r.left, cy = e.clientY - r.top;
      setVp({ k, x: cx - ((cx - v.x) / v.k) * k, y: cy - ((cy - v.y) / v.k) * k });
    };
    el.addEventListener('wheel', wheel, { passive: false }); return () => el.removeEventListener('wheel', wheel);
  }, [board]);
  useEffect(() => {
    const key = (e) => {
      if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); remove([sel]); }
      else if (e.key === 'Escape') { if (edit) setEdit(null); else if (tool !== 'select') setTool('select'); else if (sel) setSel(null); else onBack(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); restore(); }
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  });

  const commitText = (it, v) => {
    setEdit(null); if (v === null) { if (!(it.data?.text || it.data?.title)) remove([it.id]); return; }
    const data = { ...it.data, [it.type === 'goal' ? 'title' : 'text']: v };
    patchLocal(it.id, { data }); queue({ id: it.id, data }, 100);
  };
  const addPhoto = async (file) => {
    try {
      setNotice('Adding picture…');
      const blob = await compressImage(file, { maxEdge: 1600, quality: 0.8 });
      const dims = await new Promise((ok) => { const u = URL.createObjectURL(blob); const im = new Image(); im.onload = () => { URL.revokeObjectURL(u); ok({ w: im.width, h: im.height }); }; im.onerror = () => ok({ w: 4, h: 3 }); im.src = u; });
      const url = await boardUpload(blob, 'image/jpeg');
      const w = 380, h = Math.round((w * dims.h) / dims.w);
      addFree('photo', w, h, { url, frame: 'none', crop: { x: 0, y: 0, w: 1, h: 1 }, caption: '' }); setNotice('');
    } catch (e) { setNotice(e.message || 'Could not add that picture'); }
  };
  const fileRef = useRef(null);
  const setBackground = async (bg) => { try { await boardSave(id, { title: board.title, background: bg }); setBoard((b) => ({ ...b, background: bg })); } catch (e) { setNotice(e.message); } };
  const removeBoard = async () => { if (window.confirm(`Delete "${board.title}" for everyone it is shared with?`)) { try { await boardDelete(id); onBack(); } catch (e) { setNotice(e.message); } } };

  const selItem = items.find((i) => i.id === sel);
  const shown = useMemo(() => [...items].filter((i) => !i._gone).sort((a, b) => (a.z || 0) - (b.z || 0)), [items]);
  const tools = wb
    ? [['select', '🖱️ Select'], ['pen', '✏️ Pen'], ['eraser', '🧽 Eraser'], ['note', '🗒️ Note'], ['box', '▭ Box'], ['circle', '◯ Circle'], ['text', '🔤 Text']]
    : [['select', '🖱️ Select'], ['text', '🔤 Words']];

  if (err) return <><Head title="Board" onBack={onBack} onClose={onClose} /><div className="empty">{err}</div></>;
  if (!board) return <><Head title="Board" onBack={onBack} onClose={onClose} /><div className="empty">Opening…</div></>;
  const stepsOpen = selItem?.type === 'goal' ? (selItem.data?.steps || []) : null;
  return (
    <>
      <Head title={board.title + (board.role === 'view' ? ' · view only' : '')} onBack={onBack} onClose={onClose}>
        {canEdit && <select value="" onChange={(e) => e.target.value !== '' && setBackground(BACKGROUNDS[+e.target.value])} style={{ ...input, padding: '6px 8px' }} title="Background">
          <option value="">Background…</option>{BACKGROUNDS.map((b, i) => <option key={b.name} value={i}>{b.name}</option>)}</select>}
        <button style={ghost} onClick={() => fit()}>⤢ Fit all</button>
        {board.role === 'owner' && !board.familyBoard && <button style={{ ...ghost, color: '#f87171' }} onClick={removeBoard}>🗑</button>}
      </Head>
      {canEdit && (
        <div style={{ display: 'flex', gap: 6, padding: '0 16px 10px', alignItems: 'center', flexWrap: 'wrap', flexShrink: 0 }}>
          {tools.map(([k, n]) => <button key={k} style={tabStyle(tool === k)} onClick={() => setTool(k)}>{n}</button>)}
          {!wb && <>
            <button style={ghost} onClick={() => fileRef.current?.click()}>🖼️ Photo</button>
            <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) addPhoto(f); }} />
            <button style={ghost} onClick={() => addFree('goal', 300, 250, { title: 'My goal', emoji: '🎯', steps: [] })}>🎯 Goal</button>
            {['⭐', '❤️', '🌴', '🏡', '✈️', '🎉'].map((e) => <button key={e} style={{ ...ghost, padding: '6px 9px' }} onClick={() => addFree('sticker', 90, 90, { emoji: e })}>{e}</button>)}
          </>}
          {(tool === 'pen' || tool === 'box' || tool === 'circle') && <>
            <span style={{ width: 8 }} />
            {INK.map((c) => <button key={c} onClick={() => setColor(c)} style={{ width: 24, height: 24, borderRadius: '50%', background: c, cursor: 'pointer', border: color === c ? '3px solid var(--accent)' : '1px solid var(--border)' }} />)}
            {tool === 'pen' && [3, 6, 12].map((n) => <button key={n} onClick={() => setSw(n)} style={{ ...tabStyle(sw === n), padding: '4px 10px' }}>{n === 3 ? '—' : n === 6 ? '▬' : '█'}</button>)}
          </>}
          {sel && <button style={{ ...ghost, marginLeft: 'auto' }} onClick={() => setEdit(sel)}>✏️ Edit text</button>}
          {sel && <button style={{ ...ghost, color: '#f87171' }} onClick={() => remove([sel])}>Delete</button>}
        </div>
      )}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', position: 'relative' }}>
        <div ref={wrap} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
          onDoubleClick={(e) => { const tid = target(e); const it = items.find((i) => i.id === tid); if (canEdit && it && ['note', 'text', 'shape', 'goal'].includes(it.type)) setEdit(it.id); }}
          style={{ flex: 1, position: 'relative', overflow: 'hidden', touchAction: 'none', userSelect: 'none', cursor: tool === 'pen' ? 'crosshair' : tool === 'eraser' ? 'cell' : drag.current?.mode === 'pan' ? 'grabbing' : 'default', ...bgStyle(board.background), backgroundSize: wb || board.background?.type === 'grid' || board.background?.type === 'dots' ? `${(board.background?.type === 'dots' ? 40 : 48) * vp.k}px ${(board.background?.type === 'dots' ? 40 : 48) * vp.k}px` : undefined, backgroundPosition: `${vp.x}px ${vp.y}px` }}>
          <div style={{ position: 'absolute', left: 0, top: 0, transformOrigin: '0 0', transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.k})` }}>
            {shown.map((it) => <Item key={it.id} it={it} editing={edit === it.id} onEditDone={(v) => commitText(it, v)} />)}
            {selItem && !edit && (
              <div style={{ position: 'absolute', left: selItem.x, top: selItem.y, width: selItem.w, height: selItem.h, border: `${2 / vp.k}px solid #4aa3ff`, transform: selItem.rot ? `rotate(${selItem.rot}deg)` : undefined, pointerEvents: 'none', zIndex: 99999 }}>
                {canEdit && <div data-handle="se" style={{ position: 'absolute', right: -9 / vp.k, bottom: -9 / vp.k, width: 18 / vp.k, height: 18 / vp.k, borderRadius: '50%', background: '#fff', border: `${2 / vp.k}px solid #4aa3ff`, cursor: 'nwse-resize', pointerEvents: 'auto' }} />}
              </div>
            )}
            {live && <svg style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible', pointerEvents: 'none', zIndex: 99999 }} width="1" height="1"><path d={smoothPath(live)} stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" fill="none" /></svg>}
          </div>
          {items.length === 0 && <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'rgba(128,128,128,.8)', fontSize: 18, pointerEvents: 'none' }}>{canEdit ? (wb ? 'Pick a tool and start drawing' : 'Add a photo, a goal or a few big words') : 'Nothing here yet'}</div>}
          {notice && <div style={{ position: 'absolute', top: 12, left: '50%', transform: 'translateX(-50%)', background: 'rgba(0,0,0,.8)', color: '#fff', padding: '8px 14px', borderRadius: 8 }}>{notice}</div>}
          {undo && <div style={{ position: 'absolute', bottom: 16, left: '50%', transform: 'translateX(-50%)', background: 'rgba(30,30,34,.95)', color: '#fff', padding: '10px 16px', borderRadius: 10, display: 'flex', gap: 16, alignItems: 'center' }}>Removed <button onClick={restore} style={{ background: 'none', border: 'none', color: '#4ade80', fontWeight: 700, cursor: 'pointer' }}>UNDO (Ctrl+Z)</button></div>}
        </div>
        {stepsOpen && (
          <div style={{ width: 260, borderLeft: '1px solid var(--border)', padding: 12, overflowY: 'auto', background: 'var(--panel)' }}>
            <div style={{ fontWeight: 700, marginBottom: 8 }}>{selItem.data?.emoji} {selItem.data?.title || 'Goal'}</div>
            {stepsOpen.length === 0 && <div style={{ color: 'var(--text-dim)', fontSize: 13 }}>No steps yet. Add steps on the phone for now.</div>}
            {stepsOpen.map((s) => (
              <label key={s.id} style={{ display: 'flex', gap: 8, padding: '5px 0', alignItems: 'flex-start', cursor: canEdit ? 'pointer' : 'default' }}>
                <input type="checkbox" checked={!!s.done} disabled={!canEdit} onChange={async (e) => { try { await goalStep(selItem.id, s.id, e.target.checked); load(true); } catch (er) { setNotice(er.message); } }} />
                <span style={{ textDecoration: s.done ? 'line-through' : 'none', opacity: s.done ? 0.6 : 1 }}>{s.text}</span>
              </label>
            ))}
            {canEdit && stepsOpen.some((s) => !s.done) && <button style={{ ...ghost, marginTop: 10, width: '100%' }} onClick={async () => { try { const r = await goalTasks(selItem.id); setNotice(r?.created ? `${r.created} step${r.created === 1 ? '' : 's'} added to your Planner` : 'Already in your Planner'); load(true); } catch (er) { setNotice(er.message); } }}>Put open steps in my Planner</button>}
          </div>
        )}
      </div>
    </>
  );
}
