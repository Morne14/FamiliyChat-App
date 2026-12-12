import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Alert, ScrollView, TextInput, Dimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSharedValue, withTiming, Easing, cancelAnimation } from 'react-native-reanimated';
import BoardCanvas, { boundsOf, fitBox } from '../../components/boards/BoardCanvas';
import { Confetti } from '../../components/boards/BoardItems';
import { isLightBg } from '../../components/boards/templates';
import AddPhotoSheet from '../../components/boards/AddPhotoSheet';
import GoalSheet from '../../components/boards/GoalSheet';
import Sheet, { Btn } from '../../components/boards/Sheet';
import { NoteSheet, ShapeSheet, ShapeEditSheet } from '../../components/boards/WhiteSheets';
import { INK, NOTE_COLORS } from '../../components/boards/WhiteItems';
import { TextSheet, StickerSheet, BackgroundSheet, FrameSheet, ShareSheet, CropModal } from '../../components/boards/Sheets';
import { boardGet, boardSave, boardPut, boardRemove, boardRestore, boardDelete, boardLeave, newId } from '../../api/boards.api';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { logError } from '../../utils/logger';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const byZ = (a, b) => (a.z - b.z) || String(a.id).localeCompare(String(b.id));
const merge = (it, patch) => ({ ...it, ...patch, data: patch.data ? { ...it.data, ...patch.data } : it.data });
const toBoard = (b) => ({ id: b.id, title: b.title, bg: b.background, role: b.role, familyBoard: b.familyBoard, members: b.members || [], mine: b.mine, ownerId: b.ownerId, kind: b.kind });

export default function BoardScreen({ navigation, route }) {
  const { id: boardId } = route.params;
  const { user } = useAuth();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const tx = useSharedValue(0), ty = useSharedValue(0), sc = useSharedValue(1);
  const [board, setBoard] = useState(null);
  const [items, setItems] = useState([]);
  const [err, setErr] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [save, setSave] = useState('saved');           // saved | saving | retry
  const [sheet, setSheet] = useState(null);            // 'photo' | 'goal' | 'text' | 'sticker' | 'bg' | 'frame' | 'share' | 'menu' | 'rename' | 'crop'
  const [photoFor, setPhotoFor] = useState('canvas');  // canvas | goal | bg
  const [editId, setEditId] = useState(null);
  const [confetti, setConfetti] = useState(0);
  const [undo, setUndo] = useState(null);
  const [playing, setPlaying] = useState(null);        // null | { i, paused }
  const [title, setTitle] = useState('');
  const [pen, setPen] = useState(null);                // null | { mode: 'pen'|'erase', color, px, hl }  (whiteboards)
  const eraseBuf = useRef([]);

  const itemsRef = useRef(items); itemsRef.current = items;
  const boardRef = useRef(board); boardRef.current = board;
  const sizeRef = useRef(size); sizeRef.current = size;
  const pending = useRef(new Map());
  const timer = useRef(null), retry = useRef(null), fitted = useRef(false), alive = useRef(true);
  const canEdit = board?.role === 'owner' || board?.role === 'edit';
  const sel = items.find((i) => i.id === selectedId) || null;
  const editItem = items.find((i) => i.id === editId) || null;
  const light = isLightBg(board?.bg);
  const wb = board?.kind === 'whiteboard';

  // ---------- loading ----------
  const apply = useCallback((b, first) => {
    setBoard(toBoard(b)); setTitle(b.title);
    const server = (b.items || []).slice().sort(byZ);
    setItems((cur) => {
      if (first) return server;
      const ids = new Set(server.map((i) => i.id)), out = [];
      for (const it of server) { const mine = pending.current.has(it.id); out.push(mine ? (cur.find((c) => c.id === it.id) || it) : it); }
      for (const c of cur) if (!ids.has(c.id) && pending.current.has(c.id)) out.push(c);   // added here, not saved yet
      return out.sort(byZ);
    });
  }, []);
  const load = useCallback(async (first = false) => {
    try { const b = await boardGet(boardId); if (alive.current) { apply(b, first); setErr(''); } }
    catch (e) { if (alive.current && first) setErr(/not found/i.test(e?.message || '') ? 'This board is no longer available.' : 'Could not open this board. Check your connection.'); logError('board load', e); }
  }, [boardId, apply]);
  useEffect(() => { alive.current = true; load(true); return () => { alive.current = false; clearTimeout(timer.current); clearTimeout(retry.current); }; }, [load]);

  // first view: everything in sight
  const fitAll = useCallback((animate = true) => {
    const { w, h } = sizeRef.current; if (!w) return;
    const b = boundsOf(itemsRef.current);
    const t = b ? fitBox(b, w, h - 150, 40, 1) : { s: 1, x: w / 2, y: h / 2 };
    const ease = { duration: 420, easing: Easing.out(Easing.cubic) };
    if (animate) { sc.value = withTiming(t.s, ease); tx.value = withTiming(t.x, ease); ty.value = withTiming(t.y, ease); }
    else { sc.value = t.s; tx.value = t.x; ty.value = t.y; }
  }, [sc, tx, ty]);
  useEffect(() => { if (!fitted.current && board && size.w) { fitted.current = true; fitAll(false); } }, [board, size.w, fitAll]);

  // ---------- live: other people's changes ----------
  useEffect(() => {
    let t = null;
    const later = () => { clearTimeout(t); t = setTimeout(() => load(false), 350); };
    const ch = supabase.channel(`board-${boardId}`)
      .on('postgres_changes', { event: '*', schema: 'familychat', table: 'BoardItem', filter: `boardId=eq.${boardId}` }, (p) => { if (p.new?.updatedBy !== user?.id) later(); })
      .on('postgres_changes', { event: 'UPDATE', schema: 'familychat', table: 'Board', filter: `id=eq.${boardId}` }, later)
      .subscribe();
    const poll = setInterval(() => { if (!pending.current.size) load(false); }, 45000);   // backstop: Android drops realtime in the background
    return () => { clearTimeout(t); clearInterval(poll); supabase.removeChannel(ch); };
  }, [boardId, user?.id, load]);

  // ---------- saving ----------
  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    if (!pending.current.size) { setSave('saved'); return []; }
    const batch = [...pending.current.entries()]; pending.current = new Map();
    setSave('saving');
    try {
      const out = await boardPut(boardId, batch.map(([id, p]) => ({ id, ...p })));
      if (!alive.current) return out;
      setItems((cur) => cur.map((c) => { const s = out.find((o) => o.id === c.id); return s && !pending.current.has(c.id) ? s : c; }));
      setSave(pending.current.size ? 'saving' : 'saved');
      if (pending.current.size) timer.current = setTimeout(flush, 300);
      return out;
    } catch (e) {
      for (const [id, p] of batch) pending.current.set(id, { ...p, ...(pending.current.get(id) || {}), data: p.data || pending.current.get(id)?.data ? { ...(p.data || {}), ...(pending.current.get(id)?.data || {}) } : undefined });
      logError('board save', e);
      if (/only look|not found|can't be used|too big|full/i.test(e?.message || '')) { pending.current = new Map(); setSave('saved'); Alert.alert('Not saved', e.message); load(false); return []; }
      setSave('retry'); retry.current = setTimeout(flush, 4000);
      return [];
    }
  }, [boardId, load]);
  const queue = useCallback((id, patch) => {
    const old = pending.current.get(id) || {};
    pending.current.set(id, { ...old, ...patch, data: patch.data ? { ...(old.data || {}), ...patch.data } : old.data });
    setSave('saving'); clearTimeout(timer.current); timer.current = setTimeout(flush, 500);
  }, [flush]);
  useEffect(() => navigation.addListener('beforeRemove', () => { flush(); }), [navigation, flush]);

  const live = useCallback((id, patch) => setItems((cur) => cur.map((i) => (i.id === id ? merge(i, patch) : i))), []);
  const commit = useCallback((id, patch) => {
    // the server rebuilds an item's whole data from what we send, so any edit of data sends the full (merged) data
    const cur = itemsRef.current.find((i) => i.id === id);
    const send = patch.data && cur ? { ...patch, data: { ...cur.data, ...patch.data } } : patch;
    setItems((c) => c.map((i) => (i.id === id ? merge(i, patch) : i)).sort(byZ)); queue(id, send);
  }, [queue]);
  const topZ = () => itemsRef.current.reduce((m, i) => Math.max(m, i.z), 0);

  // ---------- adding ----------
  const spot = (k = 1, n = 0) => {
    const { w, h } = sizeRef.current;
    return { cx: (w / 2 - tx.value) / sc.value + (n % 3) * 26 * k - 26 * k, cy: (h / 2 - 40 - ty.value) / sc.value + Math.floor(n / 3) * 26 * k };
  };
  const addItems = (list) => {
    const z0 = topZ(); setItems((c) => [...c, ...list.map((l, i) => ({ ...l, z: z0 + 1 + i, rot: l.rot || 0, achievedAt: null }))].sort(byZ));
    list.forEach((l, i) => queue(l.id, { type: l.type, x: l.x, y: l.y, w: l.w, h: l.h, rot: l.rot || 0, z: z0 + 1 + i, data: l.data }));
    setSelectedId(list[list.length - 1].id);
  };
  const addPhotos = (list) => {
    const k = clamp(1 / sc.value, 0.5, 4);
    addItems(list.map((p, n) => {
      let w = 300 * k, h = (w * p.height) / p.width; if (h > 420 * k) { h = 420 * k; w = (h * p.width) / p.height; }
      const { cx, cy } = spot(k, n);
      return { id: newId(), type: 'photo', x: cx - w / 2, y: cy - h / 2, w, h, rot: ((n * 7) % 11) - 4, data: { url: p.url, iw: p.width, ih: p.height, frame: 'shadow', ...(p.credit ? { credit: p.credit } : {}) } };
    }));
  };
  const addGoal = () => {
    const k = clamp(1 / sc.value, 0.5, 4), { cx, cy } = spot(k);
    const g = { id: newId(), type: 'goal', x: cx - 150 * k, y: cy - 125 * k, w: 300 * k, h: 250 * k, data: { title: '', emoji: '🎯', steps: [] } };
    addItems([g]); setEditId(g.id); setSheet('goal');
  };
  const addText = () => {
    const k = clamp(1 / sc.value, 0.5, 4), { cx, cy } = spot(k), w = 420 * k;
    const t = { id: newId(), type: 'text', x: cx - w / 2, y: cy - 40 * k, w, h: 90 * k, data: { text: 'Big words', font: 'elegant', size: Math.round(52 * k), color: light ? '#222222' : '#ffffff', align: 'center' } };
    addItems([t]); setEditId(t.id); setSheet('text');
  };
  const addSticker = (emoji) => { const k = clamp(1 / sc.value, 0.5, 4), { cx, cy } = spot(k), s = 110 * k; addItems([{ id: newId(), type: 'sticker', x: cx - s / 2, y: cy - s / 2, w: s, h: s, data: { emoji } }]); };

  // ---------- whiteboard ----------
  const inkNow = light ? '#1d1d1f' : '#ffffff';
  const startPen = (mode) => { setSelectedId(null); setPen((p) => ({ mode, color: p?.color || inkNow, px: p?.px || 4, hl: mode === 'pen' ? !!p?.hl : false })); };
  const onStroke = (st) => {
    const id = newId(), z = topZ() + 1, it = { id, type: 'stroke', x: st.x, y: st.y, w: st.w, h: st.h, rot: 0, z, data: st.data, achievedAt: null };
    setItems((c) => [...c, it].sort(byZ));
    queue(id, { type: 'stroke', x: st.x, y: st.y, w: st.w, h: st.h, rot: 0, z, data: st.data });
    clearTimeout(timer.current); timer.current = setTimeout(flush, 120);          // strokes go out fast so others see them
  };
  const onEraseHit = (ids) => { eraseBuf.current.push(...ids); ids.forEach((i) => pending.current.delete(i)); setItems((c) => c.filter((i) => !ids.includes(i.id))); };
  const onEraseEnd = () => { const ids = eraseBuf.current; eraseBuf.current = []; if (ids.length) remove(ids); };
  const addNote = () => {
    const k = clamp(1 / sc.value, 0.5, 4), { cx, cy } = spot(k), w = 230 * k;
    const n = { id: newId(), type: 'note', x: cx - w / 2, y: cy - w / 2, w, h: w, rot: ((items.length * 5) % 9) - 4, data: { text: '', color: NOTE_COLORS[items.filter((i) => i.type === 'note').length % NOTE_COLORS.length] } };
    addItems([n]); setEditId(n.id); setSheet('note');
  };
  const addShape = (kind) => {
    const k = clamp(1 / sc.value, 0.5, 4), { cx, cy } = spot(k);
    const line = kind === 'arrow' || kind === 'line' || kind === 'double';
    const w = (line ? 300 : 240) * k, h = (line ? 40 : 170) * k;
    addItems([{ id: newId(), type: line ? 'arrow' : 'shape', x: cx - w / 2, y: cy - h / 2, w, h, data: line ? { kind, color: inkNow, sw: Math.round(5 * k) } : { kind, stroke: inkNow, sw: Math.round(4 * k) } }]);
  };

  // ---------- changing ----------
  const remove = async (ids) => {
    setItems((c) => c.filter((i) => !ids.includes(i.id))); setSelectedId(null); ids.forEach((i) => pending.current.delete(i));
    try { await flush(); await boardRemove(boardId, ids); setUndo({ ids }); setTimeout(() => setUndo((u) => (u?.ids === ids ? null : u)), 6000); }
    catch (e) { Alert.alert('Could not remove it', e.message || 'Try again'); load(false); }
  };
  const restore = async () => {
    const u = undo; setUndo(null); if (!u) return;
    try { const back = await boardRestore(boardId, u.ids); setItems((c) => [...c, ...back].sort(byZ)); } catch (e) { Alert.alert('Could not undo', e.message); }
  };
  const duplicate = () => {
    if (!sel) return;
    const d = { ...sel, id: newId(), x: sel.x + 36, y: sel.y + 36, data: JSON.parse(JSON.stringify(sel.data)) };
    if (d.type === 'goal') { d.data.steps = (d.data.steps || []).map((s) => ({ id: s.id, text: s.text })); delete d.data.money; }
    addItems([d]);
  };
  const toFront = () => sel && commit(sel.id, { z: topZ() + 1 });
  const toBack = () => sel && commit(sel.id, { z: itemsRef.current.reduce((m, i) => Math.min(m, i.z), 0) - 1 });
  const setBg = async (bg) => {
    setBoard((b) => ({ ...b, bg }));
    try { await boardSave(boardId, { background: bg }); } catch (e) { Alert.alert('Could not change the background', e.message); load(false); }
  };
  const rename = async () => {
    const t = title.trim(); if (!t) return; setSheet(null);
    setBoard((b) => ({ ...b, title: t }));
    try { await boardSave(boardId, { title: t }); } catch (e) { Alert.alert('Could not rename', e.message); }
  };
  const goalSave = async (id, data) => {
    commit(id, { data });
    const out = await flush();
    return out.find((o) => o.id === id) || itemsRef.current.find((i) => i.id === id);
  };
  const goalItem = (it) => setItems((c) => c.map((i) => (i.id === it.id ? it : i)));
  const goalAchieved = async (on) => {
    const id = editId; commit(id, { achieved: on });
    const out = await flush(); if (on) setConfetti((n) => n + 1);
    if (out[0]) goalItem(out[0]);
  };
  const open = (it) => {
    setEditId(it.id);
    if (it.type === 'goal') setSheet('goal'); else if (it.type === 'text') setSheet('text'); else if (it.type === 'photo') setSheet('frame');
    else if (it.type === 'note') setSheet('note'); else if (it.type === 'shape' || it.type === 'arrow') setSheet('shape-edit');
  };
  const onPhotoAdded = (list) => {
    if (photoFor === 'bg') setBg({ type: 'photo', url: list[0].url });
    else if (photoFor === 'goal') { const g = itemsRef.current.find((i) => i.id === editId); if (g) commit(g.id, { data: { photo: list[0].url } }); }
    else addPhotos(list);
  };

  // ---------- play my board ----------
  const slides = useMemo(() => {
    if (!playing) return [];
    const rows = [...items].sort((a, b) => (Math.round((a.y + a.h / 2) / 260) - Math.round((b.y + b.h / 2) / 260)) || (a.x - b.x));
    return [null, ...rows.filter((i) => i.type !== 'sticker' || items.length < 8)];
  }, [!!playing]); // eslint-disable-line
  useEffect(() => {
    if (!playing || !slides.length) return undefined;
    const { w, h } = sizeRef.current, s = slides[playing.i % slides.length];
    const t = s ? fitBox(boundsOf([s]), w, h, s.type === 'goal' ? 90 : 70, 1.6) : fitBox(boundsOf(itemsRef.current) || { x0: -100, y0: -100, x1: 100, y1: 100 }, w, h, 40, 1);
    const ease = { duration: 1100, easing: Easing.inOut(Easing.cubic) };
    sc.value = withTiming(t.s, ease); tx.value = withTiming(t.x, ease); ty.value = withTiming(t.y, ease);
    if (playing.paused) return undefined;
    const id = setTimeout(() => setPlaying((p) => (p ? { ...p, i: (p.i + 1) % slides.length } : p)), s ? (s.type === 'goal' ? 5200 : 3600) : 2600);
    return () => clearTimeout(id);
  }, [playing?.i, playing?.paused, slides]); // eslint-disable-line
  const stopPlay = () => { setPlaying(null); fitAll(true); };

  // ---------- UI ----------
  const ink = '#fff';
  const Tool = ({ icon, label, onPress, tint, disabled }) => (
    <TouchableOpacity onPress={onPress} disabled={disabled} style={s.tool} accessibilityRole="button" accessibilityLabel={label}>
      <Ionicons name={icon} size={24} color={tint || ink} /><Text style={[s.toolText, tint && { color: tint }]}>{label}</Text>
    </TouchableOpacity>
  );
  if (err) return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#14161c', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <Ionicons name="images-outline" size={52} color="#8696A0" /><Text style={{ color: '#fff', fontSize: 17, marginVertical: 14, textAlign: 'center' }}>{err}</Text>
      <Btn colors={colors} label="Go back" onPress={() => navigation.goBack()} />
    </SafeAreaView>
  );
  if (!board) return <View style={{ flex: 1, backgroundColor: '#14161c', alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color="#fff" /></View>;

  const people = (board.members || []).length;
  return (
    <View style={{ flex: 1, backgroundColor: '#14161c' }}>
      <BoardCanvas items={items} bg={board.bg} selectedId={playing ? null : selectedId} canEdit={canEdit && !playing && !pen} draw={canEdit && pen ? pen : null} onStroke={onStroke} onEraseHit={onEraseHit} onEraseEnd={onEraseEnd} tx={tx} ty={ty} sc={sc}
        onSelect={(id) => !playing && setSelectedId(id)} onOpen={(it) => !playing && open(it)} onLive={live} onCommit={commit} onSize={(w, h) => setSize({ w, h })} />
      {items.length === 0 && !playing && (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
          <Text style={{ color: light ? '#333' : '#fff', opacity: 0.85, fontSize: 26, fontFamily: 'InstrumentSerif', textAlign: 'center' }}>{wb ? (canEdit ? 'A blank page' : 'Nothing here yet') : canEdit ? 'What do you dream of?' : 'Nothing here yet'}</Text>
          {canEdit && <Text style={{ color: light ? '#333' : '#fff', opacity: 0.6, marginTop: 6 }}>{wb ? 'Draw, add shapes, sticky notes or words' : 'Add a picture, a goal or a few big words'}</Text>}
        </View>
      )}

      {/* top bar */}
      {!playing && (
        <View style={[s.top, { paddingTop: insets.top + 6 }]} pointerEvents="box-none">
          <TouchableOpacity style={s.round} onPress={() => navigation.goBack()} accessibilityLabel="Back"><Ionicons name="chevron-back" size={24} color={ink} /></TouchableOpacity>
          <TouchableOpacity style={s.titleBox} disabled={!canEdit || board.familyBoard} onPress={() => { setTitle(board.title); setSheet('rename'); }} accessibilityLabel="Board name">
            <Text style={s.title} numberOfLines={1}>{board.title}</Text>
            <Text style={s.sub}>{board.offline ? 'Offline copy' : save === 'saving' ? 'Saving…' : save === 'retry' ? 'Not saved yet, retrying…' : board.role === 'view' ? 'View only' : board.familyBoard ? 'Everyone' : people ? `Shared with ${people}` : 'Only you'}</Text>
          </TouchableOpacity>
          {!wb && <TouchableOpacity style={s.round} onPress={() => { setSelectedId(null); setPlaying({ i: 0, paused: false }); }} accessibilityLabel="Play my board"><Ionicons name="play" size={20} color={ink} /></TouchableOpacity>}
          <TouchableOpacity style={s.round} onPress={() => setSheet('share')} accessibilityLabel="Share"><Ionicons name={board.familyBoard || people ? 'people' : 'person-add-outline'} size={20} color={ink} /></TouchableOpacity>
          <TouchableOpacity style={s.round} onPress={() => setSheet('menu')} accessibilityLabel="More"><Ionicons name="ellipsis-horizontal" size={22} color={ink} /></TouchableOpacity>
        </View>
      )}

      {/* bottom: tools for the selected thing, else what to add */}
      {!playing && canEdit && (
        <View style={[s.bar, { paddingBottom: Math.max(insets.bottom, 10) }]}>
          {pen ? (
            <View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[s.barRow, { gap: 10, paddingBottom: 6 }]}>
                {INK.map((c) => <TouchableOpacity key={c} onPress={() => setPen((p) => ({ ...p, mode: 'pen', color: c }))} accessibilityLabel={`Pen colour ${c}`} style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: c, borderWidth: 3, borderColor: pen.mode === 'pen' && pen.color === c ? '#4ade80' : 'rgba(255,255,255,0.35)' }} />)}
              </ScrollView>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.barRow}>
                {[3, 6, 12].map((w) => <TouchableOpacity key={w} onPress={() => setPen((p) => ({ ...p, mode: 'pen', px: w }))} accessibilityLabel={`Pen size ${w}`} style={[s.tool, { width: 52 }]}><View style={{ width: 30, height: w, borderRadius: w, backgroundColor: pen.px === w && pen.mode === 'pen' ? '#4ade80' : '#fff' }} /></TouchableOpacity>)}
                <Tool icon="brush-outline" label="Marker" tint={pen.hl ? '#4ade80' : undefined} onPress={() => setPen((p) => ({ ...p, mode: 'pen', hl: !p.hl }))} />
                <Tool icon="remove-circle-outline" label="Eraser" tint={pen.mode === 'erase' ? '#4ade80' : undefined} onPress={() => setPen((p) => (p.mode === 'erase' ? { ...p, mode: 'pen' } : { ...p, mode: 'erase' }))} />
                <Tool icon="checkmark" label="Done" onPress={() => setPen(null)} />
              </ScrollView>
            </View>
          ) : sel ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.barRow}>
              {sel.type === 'photo' && <Tool icon="crop" label="Crop" onPress={() => { setEditId(sel.id); setSheet('crop'); }} />}
              {sel.type === 'photo' && <Tool icon="albums-outline" label="Frame" onPress={() => { setEditId(sel.id); setSheet('frame'); }} />}
              {sel.type === 'text' && <Tool icon="create-outline" label="Edit" onPress={() => { setEditId(sel.id); setSheet('text'); }} />}
              {(sel.type === 'note' || sel.type === 'shape' || sel.type === 'arrow') && <Tool icon="create-outline" label="Edit" onPress={() => open(sel)} />}
              {sel.type === 'goal' && <Tool icon="flag-outline" label="Open" onPress={() => { setEditId(sel.id); setSheet('goal'); }} />}
              {sel.type === 'goal' && <Tool icon={sel.achievedAt ? 'refresh' : 'trophy-outline'} label={sel.achievedAt ? 'Undo ✓' : 'Achieved'} tint="#ffd54a"
                onPress={async () => { commit(sel.id, { achieved: !sel.achievedAt }); const out = await flush(); if (!sel.achievedAt) setConfetti((n) => n + 1); if (out[0]) goalItem(out[0]); }} />}
              <Tool icon="arrow-up-circle-outline" label="Front" onPress={toFront} />
              <Tool icon="arrow-down-circle-outline" label="Back" onPress={toBack} />
              {sel.type !== 'goal' && <Tool icon="copy-outline" label="Copy" onPress={duplicate} />}
              <Tool icon="trash-outline" label="Delete" tint="#ff6b6b" onPress={() => remove([sel.id])} />
              <Tool icon="checkmark" label="Done" onPress={() => setSelectedId(null)} />
            </ScrollView>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.barRow}>
              {wb && <Tool icon="pencil" label="Pen" onPress={() => startPen('pen')} />}
              {wb && <Tool icon="remove-circle-outline" label="Eraser" onPress={() => startPen('erase')} />}
              {wb && <Tool icon="shapes-outline" label="Shapes" onPress={() => setSheet('shapes')} />}
              {wb && <Tool icon="document-text-outline" label="Note" onPress={addNote} />}
              <Tool icon="image" label="Photo" onPress={() => { setPhotoFor('canvas'); setSheet('photo'); }} />
              {!wb && <Tool icon="flag" label="Goal" onPress={addGoal} />}
              <Tool icon="text" label="Words" onPress={addText} />
              {!wb && <Tool icon="happy-outline" label="Stickers" onPress={() => setSheet('sticker')} />}
              <Tool icon="color-palette-outline" label="Look" onPress={() => setSheet('bg')} />
              <Tool icon="scan-outline" label="Fit all" onPress={() => fitAll(true)} />
            </ScrollView>
          )}
        </View>
      )}
      {!playing && !canEdit && (
        <View style={[s.bar, { paddingBottom: Math.max(insets.bottom, 10) }]}>
          <View style={s.barRow}><Tool icon="scan-outline" label="Fit all" onPress={() => fitAll(true)} /></View>
        </View>
      )}

      {undo && (
        <View style={[s.snack, { bottom: insets.bottom + 92 }]}>
          <Text style={{ color: '#fff', flex: 1 }}>Removed</Text>
          <TouchableOpacity onPress={restore} accessibilityLabel="Undo"><Text style={{ color: '#4ade80', fontWeight: '700' }}>UNDO</Text></TouchableOpacity>
        </View>
      )}

      {/* slideshow controls */}
      {playing && (
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
          <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={() => setPlaying((p) => ({ ...p, i: (p.i + 1) % slides.length }))} accessibilityLabel="Next" />
          <View style={[s.playTop, { paddingTop: insets.top + 8 }]} pointerEvents="box-none">
            <TouchableOpacity style={s.round} onPress={stopPlay} accessibilityLabel="Stop"><Ionicons name="close" size={24} color={ink} /></TouchableOpacity>
            <Text style={{ color: '#fff', fontWeight: '700', textShadowColor: '#000', textShadowRadius: 4 }}>{board.title}</Text>
            <TouchableOpacity style={s.round} onPress={() => setPlaying((p) => ({ ...p, paused: !p.paused }))} accessibilityLabel={playing.paused ? 'Resume' : 'Pause'}><Ionicons name={playing.paused ? 'play' : 'pause'} size={20} color={ink} /></TouchableOpacity>
          </View>
          <View style={[s.dots, { bottom: insets.bottom + 18 }]} pointerEvents="none">
            {slides.slice(0, 14).map((_, i) => <View key={i} style={[s.dot, i === playing.i % slides.length && { backgroundColor: '#fff', width: 18 }]} />)}
          </View>
        </View>
      )}
      {confetti > 0 && <Confetti key={confetti} onDone={() => setConfetti(0)} />}

      {/* sheets */}
      <AddPhotoSheet visible={sheet === 'photo'} forBackground={photoFor === 'bg'} onClose={() => setSheet(photoFor === 'goal' ? 'goal' : null)} onAdded={(l) => { onPhotoAdded(l); if (photoFor === 'goal') setSheet('goal'); }} />
      <GoalSheet visible={sheet === 'goal'} item={editItem?.type === 'goal' ? editItem : null} canEdit={canEdit} onClose={() => setSheet(null)}
        onSave={goalSave} onItem={goalItem} onDelete={(id) => remove([id])} onAchieved={goalAchieved} onAddPhoto={() => { setPhotoFor('goal'); setSheet('photo'); }} />
      <TextSheet visible={sheet === 'text'} item={editItem?.type === 'text' ? editItem : null} onClose={() => setSheet(null)} onApply={(id, data) => commit(id, { data })} />
      <FrameSheet visible={sheet === 'frame'} item={editItem?.type === 'photo' ? editItem : null} onClose={() => setSheet(null)} onApply={(id, data) => commit(id, { data })} />
      <CropModal visible={sheet === 'crop'} item={editItem?.type === 'photo' ? editItem : null} onClose={() => setSheet(null)} onApply={(id, patch) => commit(id, patch)} />
      <NoteSheet visible={sheet === 'note'} item={editItem?.type === 'note' ? editItem : null} onClose={() => setSheet(null)} onApply={(id, data) => commit(id, { data })} />
      <ShapeSheet visible={sheet === 'shapes'} onClose={() => setSheet(null)} onPick={addShape} />
      <ShapeEditSheet visible={sheet === 'shape-edit'} item={editItem && (editItem.type === 'shape' || editItem.type === 'arrow') ? editItem : null} onClose={() => setSheet(null)} onApply={(id, data) => commit(id, { data })} />
      <StickerSheet visible={sheet === 'sticker'} onClose={() => setSheet(null)} onPick={addSticker} />
      <BackgroundSheet visible={sheet === 'bg'} bg={board.bg} onClose={() => setSheet(null)} onPick={setBg} onPhoto={() => { setPhotoFor('bg'); setSheet('photo'); }} />
      <ShareSheet visible={sheet === 'share'} board={board} onClose={() => setSheet(null)} onMembers={(m) => setBoard((b) => ({ ...b, members: m }))} />
      <Sheet visible={sheet === 'rename'} onClose={() => setSheet(null)} title="Board name" scroll={false}>
        <TextInput value={title} onChangeText={setTitle} autoFocus maxLength={80} onSubmitEditing={rename} placeholder="Name" placeholderTextColor={colors.textTertiary}
          style={{ backgroundColor: colors.surface, color: colors.text, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 18 }} />
        <Btn colors={colors} label="Save" onPress={rename} style={{ marginTop: 14 }} />
      </Sheet>
      <Sheet visible={sheet === 'menu'} onClose={() => setSheet(null)} title="Board" scroll={false}>
        <View style={{ gap: 10 }}>
          {canEdit && <Btn colors={colors} icon="color-palette-outline" kind="secondary" label="Background and look" onPress={() => setSheet('bg')} />}
          <Btn colors={colors} icon="scan-outline" kind="secondary" label="Fit everything on screen" onPress={() => { setSheet(null); fitAll(true); }} />
          {board.mine && !board.familyBoard && <Btn colors={colors} icon="trash-outline" kind="danger" label="Delete this board"
            onPress={() => Alert.alert('Delete this board?', 'Everything on it goes. Tasks made from its goals stay in your Planner.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: async () => { try { await boardDelete(boardId); navigation.goBack(); } catch (e) { Alert.alert('Could not delete', e.message); } } }])} />}
          {!board.mine && !board.familyBoard && <Btn colors={colors} icon="exit-outline" kind="danger" label="Leave this board"
            onPress={async () => { try { await boardLeave(boardId); navigation.goBack(); } catch (e) { Alert.alert('Could not leave', e.message); } }} />}
        </View>
      </Sheet>
    </View>
  );
}

const s = StyleSheet.create({
  top: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10 },
  round: { width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(20,22,28,0.72)', alignItems: 'center', justifyContent: 'center' },
  titleBox: { flex: 1, height: 42, borderRadius: 21, backgroundColor: 'rgba(20,22,28,0.72)', paddingHorizontal: 16, justifyContent: 'center' },
  title: { color: '#fff', fontSize: 16, fontWeight: '700' },
  sub: { color: 'rgba(255,255,255,0.65)', fontSize: 11 },
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(20,22,28,0.92)', borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 8 },
  barRow: { paddingHorizontal: 10, gap: 4, alignItems: 'center', minWidth: '100%', justifyContent: 'center' },
  tool: { width: 68, alignItems: 'center', paddingVertical: 4, gap: 3 },
  toolText: { color: '#fff', fontSize: 11, fontWeight: '600' },
  snack: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(30,32,40,0.96)', padding: 14, borderRadius: 14 },
  playTop: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12 },
  dots: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', gap: 5 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.4)' },
});
