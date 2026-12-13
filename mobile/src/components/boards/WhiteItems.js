import React, { useMemo } from 'react';
import { View, Text } from 'react-native';
import Svg, { Path, Polygon, Ellipse, Rect } from 'react-native-svg';

// Whiteboard things: pen strokes, shapes, arrows and sticky notes.
// A stroke's points live in its own box ("x,y x,y …" in 0..vw / 0..vh) so moving, resizing and rotating it are just changes to the box.

export const INK = ['#1d1d1f', '#e5383b', '#1c7ed6', '#2f9e44', '#f08c00', '#7048e8', '#ffffff'];
export const NOTE_COLORS = ['#fff176', '#ffab91', '#a5d6a7', '#90caf9', '#ce93d8', '#f8bbd0'];
export const SHAPES = [
  { k: 'rect', n: 'Box', icon: 'square-outline' }, { k: 'round', n: 'Rounded', icon: 'tablet-landscape-outline' },
  { k: 'ellipse', n: 'Circle', icon: 'ellipse-outline' }, { k: 'diamond', n: 'Diamond', icon: 'diamond-outline' },
  { k: 'triangle', n: 'Triangle', icon: 'triangle-outline' }, { k: 'arrow', n: 'Arrow', icon: 'arrow-forward' },
  { k: 'line', n: 'Line', icon: 'remove' }, { k: 'double', n: 'Two-way', icon: 'swap-horizontal' },
];

const cache = new Map();
export const parsePts = (s) => {
  const key = String(s || '');
  let v = cache.get(key);
  if (!v) {
    v = key.split(' ').filter(Boolean).map((p) => { const [x, y] = p.split(','); return [Number(x), Number(y)]; }).filter((p) => isFinite(p[0]) && isFinite(p[1]));
    if (cache.size > 400) cache.clear();
    cache.set(key, v);
  }
  return v;
};
export const smoothPath = (pts) => {
  if (!pts.length) return '';
  if (pts.length === 1) return `M${pts[0][0]} ${pts[0][1]} l0.01 0`;
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) d += ` Q${pts[i][0]} ${pts[i][1]} ${(pts[i][0] + pts[i + 1][0]) / 2} ${(pts[i][1] + pts[i + 1][1]) / 2}`;
  const l = pts[pts.length - 1];
  return d + ` L${l[0]} ${l[1]}`;
};

// is a world point on (or within r of) a stroke?
export const strokeHit = (it, wx, wy, r) => {
  const a = -((it.rot || 0) * Math.PI) / 180, dx = wx - (it.x + it.w / 2), dy = wy - (it.y + it.h / 2);
  const lx = dx * Math.cos(a) - dy * Math.sin(a) + it.w / 2, ly = dx * Math.sin(a) + dy * Math.cos(a) + it.h / 2;
  const d = it.data || {}, vw = d.vw || it.w, vh = d.vh || it.h, kx = vw / it.w, ky = vh / it.h;
  const px = lx * kx, py = ly * ky, rr = r * Math.max(kx, ky) + (d.sw || 4) / 2;
  if (px < -rr || py < -rr || px > vw + rr || py > vh + rr) return false;
  const pts = parsePts(d.pts);
  if (pts.length === 1) return Math.hypot(px - pts[0][0], py - pts[0][1]) <= rr;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[i + 1], sx = x2 - x1, sy = y2 - y1, len2 = sx * sx + sy * sy;
    const t = len2 ? Math.max(0, Math.min(1, ((px - x1) * sx + (py - y1) * sy) / len2)) : 0;
    if (Math.hypot(px - (x1 + t * sx), py - (y1 + t * sy)) <= rr) return true;
  }
  return false;
};

function StrokeView({ item }) {
  const d = item.data || {};
  const path = useMemo(() => smoothPath(parsePts(d.pts)), [d.pts]);
  const vw = d.vw || item.w, vh = d.vh || item.h;
  return (
    <Svg width={item.w} height={item.h} viewBox={`0 0 ${vw} ${vh}`} preserveAspectRatio="none">
      <Path d={path} stroke={d.color || '#1d1d1f'} strokeWidth={d.sw || 4} strokeLinecap="round" strokeLinejoin="round" fill="none" opacity={d.alpha || 1} />
    </Svg>
  );
}

function ShapeView({ item }) {
  const d = item.data || {}, W = item.w, H = item.h, sw = d.sw || 4, i = sw / 2;
  const stroke = d.stroke || '#1d1d1f', fill = d.fill || 'none';
  let body;
  if (d.kind === 'ellipse') body = <Ellipse cx={W / 2} cy={H / 2} rx={Math.max(1, W / 2 - i)} ry={Math.max(1, H / 2 - i)} stroke={stroke} strokeWidth={sw} fill={fill} />;
  else if (d.kind === 'diamond') body = <Polygon points={`${W / 2},${i} ${W - i},${H / 2} ${W / 2},${H - i} ${i},${H / 2}`} stroke={stroke} strokeWidth={sw} fill={fill} strokeLinejoin="round" />;
  else if (d.kind === 'triangle') body = <Polygon points={`${W / 2},${i} ${W - i},${H - i} ${i},${H - i}`} stroke={stroke} strokeWidth={sw} fill={fill} strokeLinejoin="round" />;
  else body = <Rect x={i} y={i} width={Math.max(1, W - sw)} height={Math.max(1, H - sw)} rx={d.kind === 'round' ? Math.min(36, W / 4, H / 4) : 4} stroke={stroke} strokeWidth={sw} fill={fill} />;
  return (
    <View style={{ width: W, height: H }}>
      <Svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>{body}</Svg>
      {!!d.text && (
        <View pointerEvents="none" style={{ position: 'absolute', left: W * 0.1, right: W * 0.1, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontFamily: 'casual', fontSize: d.size || 26, color: d.tcolor || stroke, textAlign: 'center' }}>{d.text}</Text>
        </View>
      )}
    </View>
  );
}

function ArrowView({ item }) {
  const d = item.data || {}, W = item.w, H = item.h, sw = d.sw || 5, y = H / 2, hs = Math.max(sw * 3.2, 16), c = d.color || '#1d1d1f';
  const two = d.kind === 'double', arrow = d.kind !== 'line';
  const x0 = two ? hs * 0.8 : sw / 2, x1 = arrow ? W - hs * 0.8 : W - sw / 2;
  return (
    <Svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
      <Path d={`M${x0} ${y} L${x1} ${y}`} stroke={c} strokeWidth={sw} strokeLinecap="round" />
      {arrow && <Polygon points={`${W - 1},${y} ${W - hs},${y - hs * 0.55} ${W - hs},${y + hs * 0.55}`} fill={c} stroke={c} strokeWidth={1} strokeLinejoin="round" />}
      {two && <Polygon points={`1,${y} ${hs},${y - hs * 0.55} ${hs},${y + hs * 0.55}`} fill={c} stroke={c} strokeWidth={1} strokeLinejoin="round" />}
    </Svg>
  );
}

function NoteView({ item }) {
  const d = item.data || {}, W = item.w, size = Math.max(11, Math.round(W * (d.size ? d.size / 220 : 0.105)));
  return (
    <View style={{ width: W, height: item.h, backgroundColor: d.color || NOTE_COLORS[0], padding: W * 0.08, elevation: 5, shadowColor: '#000', shadowOpacity: 0.28, shadowRadius: 6, shadowOffset: { width: 0, height: 3 } }}>
      <Text style={{ fontFamily: 'casual', fontSize: size, lineHeight: size * 1.2, color: '#33302a' }}>{d.text || 'Tap to write'}</Text>
    </View>
  );
}

export function WhiteView({ item }) {
  switch (item.type) {
    case 'stroke': return <StrokeView item={item} />;
    case 'shape': return <ShapeView item={item} />;
    case 'arrow': return <ArrowView item={item} />;
    case 'note': return <NoteView item={item} />;
    default: return null;
  }
}
