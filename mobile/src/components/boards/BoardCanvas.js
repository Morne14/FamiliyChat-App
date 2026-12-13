import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useSharedValue, useAnimatedStyle, runOnJS } from 'react-native-reanimated';
import { MemoItemView, Background } from './BoardItems';
import { strokeHit, smoothPath } from './WhiteItems';

// The board is an endless table. World coordinates have (0,0) in the middle; a world point p shows at screen = scale * p + (tx, ty).
// The "world" view is WORLD dp square, centred on the canvas origin, so scaling about its centre is scaling about (0,0).
export const WORLD = 16000, HALF = WORLD / 2;
export const MIN_SCALE = 0.08, MAX_SCALE = 5;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rad = (d) => ((d || 0) * Math.PI) / 180;

export const boundsOf = (items) => {
  if (!items.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const it of items) {
    const cx = it.x + it.w / 2, cy = it.y + it.h / 2, a = rad(it.rot), c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
    const hw = (it.w * c + it.h * s) / 2, hh = (it.w * s + it.h * c) / 2;
    x0 = Math.min(x0, cx - hw); x1 = Math.max(x1, cx + hw); y0 = Math.min(y0, cy - hh); y1 = Math.max(y1, cy + hh);
  }
  return { x0, y0, x1, y1 };
};
// the transform that shows a box (world units) centred in a view with some margin
export const fitBox = (b, vw, vh, margin = 48, maxScale = 1.2) => {
  const bw = Math.max(40, b.x1 - b.x0), bh = Math.max(40, b.y1 - b.y0);
  const s = clamp(Math.min((vw - margin * 2) / bw, (vh - margin * 2) / bh), MIN_SCALE, maxScale);
  return { s, x: vw / 2 - s * (b.x0 + bw / 2), y: vh / 2 - s * (b.y0 + bh / 2) };
};

const ItemNode = React.memo(function ItemNode({ item, selected, canEdit, sc, tx, ty, org, cb }) {
  const dx = useSharedValue(0), dy = useSharedValue(0);
  const cxs = useSharedValue(0), cys = useSharedValue(0);
  const rk = useSharedValue(1);                      // live resize factor (photos, text, stickers): a pure transform on the UI thread, no re-layout
  const cw = useSharedValue(item.w), ch = useSharedValue(item.h), crot = useSharedValue(item.rot || 0);
  const uni = item.type !== 'goal' && item.type !== 'shape' && item.type !== 'arrow';
  const lastK = useSharedValue(1);
  const rdeg = useSharedValue(item.rot || 0);        // live rotation, also on the UI thread
  const itemRef = useRef(item); itemRef.current = item;
  const start = useRef(null), last = useRef(null);
  useEffect(() => { dx.value = 0; dy.value = 0; rk.value = 1; }, [item.x, item.y, item.w, item.h]); // eslint-disable-line
  useEffect(() => { cw.value = item.w; ch.value = item.h; crot.value = item.rot || 0; rdeg.value = item.rot || 0; }, [item.w, item.h, item.rot]); // eslint-disable-line
  useEffect(() => { cxs.value = item.x + item.w / 2; cys.value = item.y + item.h / 2; }, [item.x, item.y, item.w, item.h]); // eslint-disable-line

  const begin = useCallback(() => { const it = itemRef.current; start.current = { x: it.x, y: it.y, w: it.w, h: it.h, rot: it.rot || 0, size: it.data?.size }; last.current = null; }, []);
  const select = useCallback(() => cb.current.onSelect(itemRef.current.id), [cb]);
  const moveEnd = useCallback((ddx, ddy) => {
    if (Math.abs(ddx) < 0.5 && Math.abs(ddy) < 0.5) return;
    const it = itemRef.current;
    cb.current.onCommit(it.id, { x: clamp(it.x + ddx, -HALF + 200, HALF - 200), y: clamp(it.y + ddy, -HALF + 200, HALF - 200) });
  }, [cb]);
  const resizeLive = useCallback((ddx, ddy) => {
    const st = start.current; if (!st) return;
    const it = itemRef.current, a = rad(st.rot), c = Math.cos(a), s = Math.sin(a);
    const lx = ddx * c + ddy * s, ly = -ddx * s + ddy * c;
    let w, h;
    if (it.type === 'goal') { w = Math.max(150, st.w + lx); h = Math.max(120, st.h + ly); }
    else if (it.type === 'shape') { w = Math.max(40, st.w + lx); h = Math.max(40, st.h + ly); }
    else if (it.type === 'arrow') { w = Math.max(40, st.w + lx); h = st.h; }
    else { const k = Math.max(0.15, 1 + (lx * st.w + ly * st.h) / (st.w * st.w + st.h * st.h)); w = st.w * k; h = st.h * k; }
    const dw = w - st.w, dh = h - st.h;
    const cx = st.x + st.w / 2 + (dw / 2) * c - (dh / 2) * s, cy = st.y + st.h / 2 + (dw / 2) * s + (dh / 2) * c;
    const patch = { x: cx - w / 2, y: cy - h / 2, w, h };
    if (it.type === 'text' && st.size) patch.data = { ...it.data, size: Math.max(8, Math.round(st.size * (w / st.w))) };
    last.current = patch; cb.current.onLive(it.id, patch);
  }, [cb]);
  const rotateLive = useCallback((deg) => {
    let d = ((deg % 360) + 360) % 360;
    for (const snap of [0, 90, 180, 270, 360]) if (Math.abs(d - snap) < 4) d = snap % 360;
    last.current = { rot: Math.round(d * 10) / 10 }; cb.current.onLive(itemRef.current.id, last.current);
  }, [cb]);
  const endUniform = useCallback((k) => {          // finger lifted: save the real size once
    const it = itemRef.current; if (Math.abs(k - 1) < 0.005) { dx.value = 0; dy.value = 0; rk.value = 1; return; }
    const a = rad(it.rot || 0), c = Math.cos(a), s = Math.sin(a), w = it.w * k, h = it.h * k, dw = w - it.w, dh = h - it.h;
    const cx = it.x + it.w / 2 + (dw / 2) * c - (dh / 2) * s, cy = it.y + it.h / 2 + (dw / 2) * s + (dh / 2) * c;
    const patch = { x: cx - w / 2, y: cy - h / 2, w, h };
    if (it.type === 'text' && it.data?.size) patch.data = { ...it.data, size: Math.max(8, Math.round(it.data.size * k)) };
    cb.current.onCommit(it.id, patch);
  }, [cb]); // eslint-disable-line
  const rotateEnd = useCallback((deg) => { cb.current.onCommit(itemRef.current.id, { rot: deg }); }, [cb]);
  const end = useCallback(() => { if (last.current) cb.current.onCommit(itemRef.current.id, last.current); last.current = null; }, [cb]);

  const drag = useMemo(() => Gesture.Pan().enabled(canEdit).minDistance(5)
    .onStart(() => { runOnJS(select)(); })
    .onUpdate((e) => { dx.value = e.translationX / sc.value; dy.value = e.translationY / sc.value; })
    .onEnd(() => { runOnJS(moveEnd)(dx.value, dy.value); })
    .onFinalize((_, ok) => { if (!ok) { dx.value = 0; dy.value = 0; } }), [canEdit]); // eslint-disable-line
  const resize = useMemo(() => Gesture.Pan().minDistance(2)
    .onStart(() => { if (!uni) runOnJS(begin)(); })
    .onUpdate((e) => {
      const ddx = e.translationX / sc.value, ddy = e.translationY / sc.value;
      if (!uni) { runOnJS(resizeLive)(ddx, ddy); return; }
      const a = (crot.value * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), w = cw.value, h = ch.value;
      const lx = ddx * c + ddy * s, ly = -ddx * s + ddy * c;
      const k = Math.max(0.15, 1 + (lx * w + ly * h) / (w * w + h * h));
      const dw = w * (k - 1), dh = h * (k - 1);
      dx.value = (dw / 2) * c - (dh / 2) * s; dy.value = (dw / 2) * s + (dh / 2) * c; rk.value = k; lastK.value = k;
    })
    .onEnd(() => { if (uni) runOnJS(endUniform)(lastK.value); else runOnJS(end)(); }), [uni]); // eslint-disable-line
  const rotate = useMemo(() => Gesture.Pan().minDistance(2)
    .onUpdate((e) => {
      const px = org.value.x + tx.value + sc.value * cxs.value, py = org.value.y + ty.value + sc.value * cys.value;
      let d = (((Math.atan2(e.absoluteY - py, e.absoluteX - px) * 180) / Math.PI + 90) % 360 + 360) % 360;
      if (Math.abs(d - 0) < 4 || Math.abs(d - 360) < 4) d = 0; else if (Math.abs(d - 90) < 4) d = 90; else if (Math.abs(d - 180) < 4) d = 180; else if (Math.abs(d - 270) < 4) d = 270;
      rdeg.value = Math.round(d * 10) / 10;
    })
    .onEnd(() => { runOnJS(rotateEnd)(rdeg.value); }), []); // eslint-disable-line

  const posStyle = useAnimatedStyle(() => ({ transform: [{ translateX: dx.value }, { translateY: dy.value }, { scale: rk.value }] }));
  const frameStyle = useAnimatedStyle(() => ({ borderWidth: 2 / (sc.value * rk.value), borderRadius: 4 / (sc.value * rk.value) }));
  const rotStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${rdeg.value}deg` }] }));
  const resizeStyle = useAnimatedStyle(() => ({ transform: [{ scale: 1 / (sc.value * rk.value) }] }));
  const rotateStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -38 / (sc.value * rk.value) }, { scale: 1 / (sc.value * rk.value) }] }));

  return (
    <Animated.View pointerEvents={item.type === 'stroke' && !selected ? 'none' : 'auto'} style={[{ position: 'absolute', left: HALF + item.x, top: HALF + item.y, width: item.w, height: item.h }, posStyle]}>
      <GestureDetector gesture={drag}>
        <Animated.View style={[{ width: item.w, height: item.h }, rotStyle]} collapsable={false}>
          <MemoItemView item={item} />
          {selected && <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderColor: '#4aa8ff' }, frameStyle]} />}
          {selected && canEdit && (
            <>
              <GestureDetector gesture={resize}>
                <Animated.View style={[styles.handleHit, { right: -22, bottom: -22 }, resizeStyle]}><View style={styles.handle} /></Animated.View>
              </GestureDetector>
              <GestureDetector gesture={rotate}>
                <Animated.View style={[styles.handleHit, { left: item.w / 2 - 22, top: -22 }, rotateStyle]}><View style={[styles.handle, styles.rotateHandle]} /></Animated.View>
              </GestureDetector>
            </>
          )}
        </Animated.View>
      </GestureDetector>
    </Animated.View>
  );
});

export default function BoardCanvas({ items, bg, selectedId, canEdit, tx, ty, sc, onSelect, onOpen, onLive, onCommit, onSize, onBackgroundTap, draw, onStroke, onEraseHit, onEraseEnd }) {
  const org = useSharedValue({ x: 0, y: 0 });
  const box = useRef(null);
  const cb = useRef({}); cb.current = { onSelect, onLive, onCommit };
  const latest = useRef({}); latest.current = { items, selectedId, onSelect, onOpen, onStroke, onEraseHit, onEraseEnd };
  const f0 = useSharedValue({ x: 0, y: 0 });

  const tapJS = useCallback((wx, wy) => {
    const { items: list, selectedId: sel, onSelect: select, onOpen: open } = latest.current;
    for (let i = list.length - 1; i >= 0; i--) {
      const it = list[i];
      if (it.type === 'stroke') { if (strokeHit(it, wx, wy, 14 / Math.max(0.1, sc.value))) { if (it.id === sel) open(it); else select(it.id); return; } continue; }
      const a = -rad(it.rot), dx = wx - (it.x + it.w / 2), dy = wy - (it.y + it.h / 2);
      const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
      if (Math.abs(lx) <= it.w / 2 && Math.abs(ly) <= it.h / 2) { if (it.id === sel) open(it); else select(it.id); return; }
    }
    select(null);
    onBackgroundTap?.();
  }, [onBackgroundTap]);

  // ----- drawing (pen / eraser): one finger draws, two fingers still pan and zoom -----
  const [liveStroke, setLiveStroke] = useState(null);
  const pts = useRef([]), erased = useRef(new Set());
  const drawRef = useRef(draw); drawRef.current = draw;
  const toWorld = (x, y) => [(x - tx.value) / sc.value, (y - ty.value) / sc.value];
  const eraseAt = (x, y) => {
    const [wx, wy] = toWorld(x, y), r = 16 / sc.value, hit = [];
    for (const it of latest.current.items) if (it.type === 'stroke' && !erased.current.has(it.id) && strokeHit(it, wx, wy, r)) { erased.current.add(it.id); hit.push(it.id); }
    if (hit.length) latest.current.onEraseHit?.(hit);
  };
  const dStart = useCallback((x, y) => {
    const d = drawRef.current; if (!d) return;
    pts.current = [[x, y]]; erased.current = new Set();
    if (d.mode === 'erase') eraseAt(x, y); else setLiveStroke([[x, y]]);
  }, []); // eslint-disable-line
  const dMove = useCallback((x, y) => {
    const d = drawRef.current; if (!d) return;
    if (d.mode === 'erase') return eraseAt(x, y);
    const l = pts.current[pts.current.length - 1];
    if (Math.hypot(x - l[0], y - l[1]) < 1.6) return;
    pts.current.push([x, y]); setLiveStroke(pts.current.slice());
  }, []); // eslint-disable-line
  const dEnd = useCallback(() => {
    const d = drawRef.current; setLiveStroke(null); lastEnd.current = Date.now();
    if (!d) return;
    if (d.mode === 'erase') { if (erased.current.size) latest.current.onEraseEnd?.(); erased.current = new Set(); return; }
    let p = pts.current; pts.current = [];
    if (!p.length) return;
    const k = sc.value, sw = Math.round(((d.px * (d.hl ? 3 : 1)) / k) * 10) / 10;
    let w = p.map(([x, y]) => toWorld(x, y)), max = 1200;
    if (w.length > max) { const step = w.length / max; w = Array.from({ length: max }, (_, i) => w[Math.min(w.length - 1, Math.round(i * step))]); w[w.length - 1] = toWorld(p[p.length - 1][0], p[p.length - 1][1]); }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of w) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const pad = sw / 2 + 2, bx = x0 - pad, by = y0 - pad, bw = Math.max(4, x1 - x0 + pad * 2), bh = Math.max(4, y1 - y0 + pad * 2);
    const str = w.map(([x, y]) => `${Math.round((x - bx) * 10) / 10},${Math.round((y - by) * 10) / 10}`).join(' ');
    latest.current.onStroke?.({ x: bx, y: by, w: bw, h: bh, data: { pts: str, vw: Math.round(bw * 10) / 10, vh: Math.round(bh * 10) / 10, color: d.color, sw, ...(d.hl ? { alpha: 0.38 } : {}) } });
  }, []); // eslint-disable-line
  const lastEnd = useRef(0);
  const dDot = useCallback((x, y) => {
    const d = drawRef.current; if (!d || Date.now() - lastEnd.current < 250) return;
    if (d.mode === 'erase') { erased.current = new Set(); eraseAt(x, y); latest.current.onEraseEnd?.(); return; }
    pts.current = [[x, y]]; dEnd();
  }, []); // eslint-disable-line
  const dCancel = useCallback(() => { pts.current = []; setLiveStroke(null); }, []);

  const gesture = useMemo(() => {
    const tap = Gesture.Tap().maxDistance(12).onEnd((e, ok) => { if (ok) runOnJS(tapJS)((e.x - tx.value) / sc.value, (e.y - ty.value) / sc.value); });
    const pan = draw
      ? Gesture.Pan().maxPointers(1).minDistance(0)
          .onStart((e) => { runOnJS(dStart)(e.x, e.y); }).onUpdate((e) => { runOnJS(dMove)(e.x, e.y); })
          .onEnd(() => { runOnJS(dEnd)(); }).onFinalize((_, ok) => { if (!ok) runOnJS(dCancel)(); })
      : Gesture.Pan().maxPointers(1).minDistance(4).onChange((e) => { tx.value += e.changeX; ty.value += e.changeY; });
    const pinch = Gesture.Pinch()
      .onStart((e) => { f0.value = { x: e.focalX, y: e.focalY }; })
      .onChange((e) => {
        const s0 = sc.value, s1 = Math.max(MIN_SCALE, Math.min(MAX_SCALE, s0 * e.scaleChange));
        const px = (f0.value.x - tx.value) / s0, py = (f0.value.y - ty.value) / s0;
        sc.value = s1; tx.value = e.focalX - px * s1; ty.value = e.focalY - py * s1;
        f0.value = { x: e.focalX, y: e.focalY };
      });
    const dot = Gesture.Tap().maxDistance(10).onEnd((e, ok) => { if (ok) runOnJS(dDot)(e.x, e.y); });
    return draw ? Gesture.Simultaneous(pan, pinch, dot) : Gesture.Simultaneous(pan, pinch, tap);
  }, [tapJS, !!draw]); // eslint-disable-line

  const worldStyle = useAnimatedStyle(() => ({ transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: sc.value }] }));

  return (
    <GestureDetector gesture={gesture}>
      <View ref={box} style={styles.fill} collapsable={false}
        onLayout={(e) => { const { width, height } = e.nativeEvent.layout; onSize?.(width, height); box.current?.measureInWindow?.((x, y) => { org.value = { x, y }; }); }}>
        <Background bg={bg} />
        <Animated.View style={[{ position: 'absolute', left: -HALF, top: -HALF, width: WORLD, height: WORLD }, worldStyle]}>
          {items.map((it) => (
            <ItemNode key={it.id} item={it} selected={it.id === selectedId} canEdit={canEdit} sc={sc} tx={tx} ty={ty} org={org} cb={cb} />
          ))}
        </Animated.View>
        {liveStroke && draw?.mode === 'pen' && (
          <Svg pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Path d={smoothPath(liveStroke)} stroke={draw.color} strokeWidth={draw.px * (draw.hl ? 3 : 1)} strokeLinecap="round" strokeLinejoin="round" fill="none" opacity={draw.hl ? 0.38 : 1} />
          </Svg>
        )}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, overflow: 'hidden' },
  handleHit: { position: 'absolute', width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  handle: { width: 22, height: 22, borderRadius: 11, backgroundColor: '#fff', borderWidth: 3, borderColor: '#4aa8ff', elevation: 4 },
  rotateHandle: { backgroundColor: '#4aa8ff', borderColor: '#fff' },
});
