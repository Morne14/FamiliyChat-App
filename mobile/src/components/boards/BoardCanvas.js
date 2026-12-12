import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { View, StyleSheet } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useSharedValue, useAnimatedStyle, runOnJS } from 'react-native-reanimated';
import { MemoItemView, Background } from './BoardItems';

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
  const itemRef = useRef(item); itemRef.current = item;
  const start = useRef(null), last = useRef(null);
  useEffect(() => { dx.value = 0; dy.value = 0; }, [item.x, item.y]); // eslint-disable-line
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
  const end = useCallback(() => { if (last.current) cb.current.onCommit(itemRef.current.id, last.current); last.current = null; }, [cb]);

  const drag = useMemo(() => Gesture.Pan().enabled(canEdit).minDistance(5)
    .onStart(() => { runOnJS(select)(); })
    .onUpdate((e) => { dx.value = e.translationX / sc.value; dy.value = e.translationY / sc.value; })
    .onEnd(() => { runOnJS(moveEnd)(dx.value, dy.value); })
    .onFinalize((_, ok) => { if (!ok) { dx.value = 0; dy.value = 0; } }), [canEdit]); // eslint-disable-line
  const resize = useMemo(() => Gesture.Pan().minDistance(2)
    .onStart(() => { runOnJS(begin)(); })
    .onUpdate((e) => { runOnJS(resizeLive)(e.translationX / sc.value, e.translationY / sc.value); })
    .onEnd(() => { runOnJS(end)(); }), []); // eslint-disable-line
  const rotate = useMemo(() => Gesture.Pan().minDistance(2)
    .onStart(() => { runOnJS(begin)(); })
    .onUpdate((e) => {
      const px = org.value.x + tx.value + sc.value * cxs.value, py = org.value.y + ty.value + sc.value * cys.value;
      runOnJS(rotateLive)((Math.atan2(e.absoluteY - py, e.absoluteX - px) * 180) / Math.PI + 90);
    })
    .onEnd(() => { runOnJS(end)(); }), []); // eslint-disable-line

  const posStyle = useAnimatedStyle(() => ({ transform: [{ translateX: dx.value }, { translateY: dy.value }] }));
  const frameStyle = useAnimatedStyle(() => ({ borderWidth: 2 / sc.value, borderRadius: 4 / sc.value }));
  const resizeStyle = useAnimatedStyle(() => ({ transform: [{ scale: 1 / sc.value }] }));
  const rotateStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -38 / sc.value }, { scale: 1 / sc.value }] }));

  return (
    <Animated.View style={[{ position: 'absolute', left: HALF + item.x, top: HALF + item.y, width: item.w, height: item.h }, posStyle]}>
      <GestureDetector gesture={drag}>
        <View style={{ width: item.w, height: item.h, transform: [{ rotate: `${item.rot || 0}deg` }] }} collapsable={false}>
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
        </View>
      </GestureDetector>
    </Animated.View>
  );
});

export default function BoardCanvas({ items, bg, selectedId, canEdit, tx, ty, sc, onSelect, onOpen, onLive, onCommit, onSize, onBackgroundTap }) {
  const org = useSharedValue({ x: 0, y: 0 });
  const box = useRef(null);
  const cb = useRef({}); cb.current = { onSelect, onLive, onCommit };
  const latest = useRef({}); latest.current = { items, selectedId, onSelect, onOpen };
  const f0 = useSharedValue({ x: 0, y: 0 });

  const tapJS = useCallback((wx, wy) => {
    const { items: list, selectedId: sel, onSelect: select, onOpen: open } = latest.current;
    for (let i = list.length - 1; i >= 0; i--) {
      const it = list[i], a = -rad(it.rot), dx = wx - (it.x + it.w / 2), dy = wy - (it.y + it.h / 2);
      const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
      if (Math.abs(lx) <= it.w / 2 && Math.abs(ly) <= it.h / 2) { if (it.id === sel) open(it); else select(it.id); return; }
    }
    select(null);
    onBackgroundTap?.();
  }, [onBackgroundTap]);

  const gesture = useMemo(() => {
    const tap = Gesture.Tap().maxDistance(12).onEnd((e, ok) => { if (ok) runOnJS(tapJS)((e.x - tx.value) / sc.value, (e.y - ty.value) / sc.value); });
    const pan = Gesture.Pan().maxPointers(1).minDistance(4).onChange((e) => { tx.value += e.changeX; ty.value += e.changeY; });
    const pinch = Gesture.Pinch()
      .onStart((e) => { f0.value = { x: e.focalX, y: e.focalY }; })
      .onChange((e) => {
        const s0 = sc.value, s1 = Math.max(MIN_SCALE, Math.min(MAX_SCALE, s0 * e.scaleChange));
        const px = (f0.value.x - tx.value) / s0, py = (f0.value.y - ty.value) / s0;
        sc.value = s1; tx.value = e.focalX - px * s1; ty.value = e.focalY - py * s1;
        f0.value = { x: e.focalX, y: e.focalY };
      });
    return Gesture.Simultaneous(pan, pinch, tap);
  }, [tapJS]); // eslint-disable-line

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
