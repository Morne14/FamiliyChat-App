import React, { useEffect, useRef } from 'react';
import { View, Text, Image, Animated, Easing, StyleSheet } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Stop, Rect, Pattern } from 'react-native-svg';
import { useSignedUrl } from '../../utils/media';
import { FONTS } from './templates';
import { WhiteView } from './WhiteItems';

export const money = (cents) => '$' + Math.round((Number(cents) || 0) / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
export const daysUntil = (iso) => {
  if (!iso) return null;
  const d = new Date(iso + 'T00:00:00'); const t = new Date(); t.setHours(0, 0, 0, 0);
  return Math.round((d - t) / 864e5);
};
export const dueText = (iso) => {
  const n = daysUntil(iso);
  if (n === null) return null;
  const when = new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: n > 300 || n < -300 ? 'numeric' : undefined });
  if (n < 0) return `${-n} day${n === -1 ? '' : 's'} late · ${when}`;
  if (n === 0) return `Today · ${when}`;
  if (n < 60) return `${n} day${n === 1 ? '' : 's'} to go · ${when}`;
  return `${Math.round(n / 30)} months to go · ${when}`;
};

export function Ring({ size = 52, pct = 0, color = '#25D366', track = 'rgba(255,255,255,0.25)', width = 5, children }) {
  const r = (size - width) / 2, c = 2 * Math.PI * r, p = Math.max(0, Math.min(100, pct));
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={track} strokeWidth={width} fill="none" />
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={width} fill="none" strokeLinecap="round"
          strokeDasharray={`${(c * p) / 100} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </Svg>
      {children}
    </View>
  );
}

// board background: colour, gradient, dots / grid, or a photo
export function Background({ bg, width, height }) {
  const uri = useSignedUrl(bg?.type === 'photo' ? bg.url : null);
  const b = bg || { type: 'color', value: '#14161c' };
  if (b.type === 'photo') return uri ? <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : <View style={[StyleSheet.absoluteFill, { backgroundColor: '#14161c' }]} />;
  if (b.type === 'gradient' && Array.isArray(b.value)) {
    return (
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" preserveAspectRatio="none">
        <Defs><LinearGradient id="bgg" x1="0" y1="0" x2="0.4" y2="1"><Stop offset="0" stopColor={b.value[0]} /><Stop offset="1" stopColor={b.value[1]} /></LinearGradient></Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#bgg)" />
      </Svg>
    );
  }
  const col = typeof b.value === 'string' ? b.value : '#14161c';
  if (b.type === 'dots' || b.type === 'grid') {
    const light = ((parseInt(col.slice(1, 3), 16) || 0) * 0.299 + (parseInt(col.slice(3, 5), 16) || 0) * 0.587 + (parseInt(col.slice(5, 7), 16) || 0) * 0.114) > 150;
    const ink = light ? 'rgba(0,0,0,0.13)' : 'rgba(255,255,255,0.16)';
    return (
      <View style={[StyleSheet.absoluteFill, { backgroundColor: col }]}>
        <Svg width="100%" height="100%">
          <Defs>
            <Pattern id="pat" width="28" height="28" patternUnits="userSpaceOnUse">
              {b.type === 'dots' ? <Circle cx="14" cy="14" r="1.6" fill={ink} /> : <Rect x="0" y="0" width="28" height="28" fill="none" stroke={ink} strokeWidth="1" />}
            </Pattern>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#pat)" />
        </Svg>
      </View>
    );
  }
  return <View style={[StyleSheet.absoluteFill, { backgroundColor: col }]} />;
}

const Shade = ({ top = 0.0, bottom = 0.72 }) => (
  <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" preserveAspectRatio="none">
    <Defs><LinearGradient id="sh" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor="#000" stopOpacity={top} /><Stop offset="1" stopColor="#000" stopOpacity={bottom} /></LinearGradient></Defs>
    <Rect x="0" y="0" width="100%" height="100%" fill="url(#sh)" />
  </Svg>
);

export const FRAMES = [
  { key: 'none', name: 'Plain' }, { key: 'shadow', name: 'Float' }, { key: 'polaroid', name: 'Polaroid' },
  { key: 'tape', name: 'Taped' }, { key: 'round', name: 'Round' },
];

function PhotoView({ item }) {
  const d = item.data || {};
  const uri = useSignedUrl(d.url);
  const frame = d.frame || 'none';
  const W = item.w, H = item.h;
  const pol = frame === 'polaroid';
  const padT = pol ? W * 0.045 : frame === 'tape' ? 6 : 0, padS = padT, padB = pol ? Math.max(W * 0.16, 30) : padT;
  const iw = Math.max(4, W - 2 * padS), ih = Math.max(4, H - padT - padB);
  const crop = d.crop && d.crop.w > 0 && d.crop.h > 0 ? d.crop : { x: 0, y: 0, w: 1, h: 1 };
  const radius = frame === 'round' ? Math.min(iw, ih) / 2 : frame === 'shadow' ? 14 : pol ? 3 : frame === 'tape' ? 3 : 0;
  const outer = pol || frame === 'tape' ? { backgroundColor: '#fbfaf6', borderRadius: 3 } : {};
  const shadow = frame !== 'none' && frame !== 'round' ? { elevation: 6, shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, backgroundColor: outer.backgroundColor || '#222', borderRadius: radius || 3 } : {};
  return (
    <View style={[{ width: W, height: H }, outer, shadow]}>
      <View style={{ position: 'absolute', left: padS, top: padT, width: iw, height: ih, borderRadius: radius, overflow: 'hidden', backgroundColor: '#2a2f3a' }}>
        {uri ? (
          <Image source={{ uri }} resizeMode="stretch"
            style={{ position: 'absolute', width: iw / crop.w, height: ih / crop.h, left: (-crop.x * iw) / crop.w, top: (-crop.y * ih) / crop.h }} />
        ) : null}
        {!pol && !!d.caption && (
          <View style={styles.capBar}><Text style={styles.capText} numberOfLines={2}>{d.caption}</Text></View>
        )}
      </View>
      {pol && (
        <View style={{ position: 'absolute', left: padS, right: padS, bottom: 0, height: padB, justifyContent: 'center' }}>
          <Text numberOfLines={2} style={{ textAlign: 'center', color: '#333', fontFamily: 'cursive', fontSize: Math.max(13, W * 0.07) }}>{d.caption || ''}</Text>
        </View>
      )}
      {frame === 'tape' && (
        <>
          <View style={[styles.tape, { left: -14, top: -8, transform: [{ rotate: '-38deg' }] }]} />
          <View style={[styles.tape, { right: -14, top: -8, transform: [{ rotate: '38deg' }] }]} />
        </>
      )}
      {!!d.credit && <Text style={styles.credit} numberOfLines={1}>{d.credit}</Text>}
    </View>
  );
}

function TextView({ item }) {
  const d = item.data || {};
  const f = FONTS[d.font] || FONTS.elegant;
  const size = d.size || 40;
  return (
    <View style={{ width: item.w, height: item.h, justifyContent: 'center' }}>
      <Text style={{ fontFamily: f.family, fontWeight: f.weight, fontSize: size, lineHeight: size * 1.18, color: d.color || '#fff', textAlign: d.align || 'center',
        textShadowColor: d.shadow ? 'rgba(0,0,0,0.5)' : 'transparent', textShadowRadius: d.shadow ? 6 : 0, textShadowOffset: { width: 0, height: 2 },
        fontStyle: d.italic ? 'italic' : 'normal', letterSpacing: d.spacing || 0 }}>{d.text || 'Tap to write'}</Text>
    </View>
  );
}

function StickerView({ item }) {
  const d = item.data || {};
  return <View style={{ width: item.w, height: item.h, alignItems: 'center', justifyContent: 'center' }}>
    <Text style={{ fontSize: Math.min(item.w, item.h) * 0.8, includeFontPadding: false, textAlign: 'center' }}>{d.emoji || '⭐'}</Text>
  </View>;
}

function GoalView({ item }) {
  const d = item.data || {};
  const uri = useSignedUrl(d.photo);
  const achieved = !!item.achievedAt;
  const m = d.money;
  const pct = Math.round(d.progress || 0);
  const due = dueText(d.due);
  const late = d.due && daysUntil(d.due) < 0 && !achieved;
  const W = item.w, H = item.h, k = Math.max(0.55, Math.min(W / 300, 2));
  const base = d.color || '#1d2536';
  return (
    <View style={{ width: W, height: H, borderRadius: 22 * k, overflow: 'hidden', backgroundColor: base, elevation: 5, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 8,
      borderWidth: achieved ? 3 : 0, borderColor: '#ffd54a' }}>
      {uri ? <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
      <Shade top={uri ? 0.05 : 0.0} bottom={uri ? 0.78 : 0.35} />
      {!uri && !!d.emoji && <Text style={{ position: 'absolute', right: 14 * k, bottom: 10 * k, fontSize: 92 * k, opacity: 0.22 }}>{d.emoji}</Text>}
      <View style={{ position: 'absolute', top: 14 * k, right: 14 * k }}>
        <Ring size={56 * k} pct={achieved ? 100 : pct} color={achieved ? '#ffd54a' : '#4ade80'} width={5 * k}>
          <Text style={{ color: '#fff', fontWeight: '700', fontSize: 14 * k }}>{achieved ? '✓' : pct + '%'}</Text>
        </Ring>
      </View>
      {!!d.emoji && uri ? <Text style={{ position: 'absolute', left: 14 * k, top: 12 * k, fontSize: 30 * k }}>{d.emoji}</Text> : null}
      <View style={{ position: 'absolute', left: 16 * k, right: 16 * k, bottom: 14 * k }}>
        <Text numberOfLines={2} style={{ color: '#fff', fontFamily: 'InstrumentSerif', fontSize: 28 * k, lineHeight: 30 * k, textShadowColor: 'rgba(0,0,0,0.5)', textShadowRadius: 5 }}>
          {!uri && d.emoji ? d.emoji + '  ' : ''}{d.title || 'My goal'}
        </Text>
        {d.stepsTotal > 0 && <Text style={[styles.sub, { fontSize: 13 * k }]}>{d.stepsDone} of {d.stepsTotal} steps done</Text>}
        {!!due && <Text style={[styles.sub, { fontSize: 13 * k }, late && { color: '#ff8a80' }]}>{due}</Text>}
        {m && (m.pct !== undefined) && (
          <View style={{ marginTop: 6 * k }}>
            <View style={{ height: 7 * k, borderRadius: 4 * k, backgroundColor: 'rgba(255,255,255,0.25)', overflow: 'hidden' }}>
              <View style={{ width: `${Math.max(0, Math.min(100, m.pct || 0))}%`, height: '100%', backgroundColor: '#ffd54a' }} />
            </View>
            <Text style={[styles.sub, { fontSize: 12 * k, marginTop: 3 * k }]}>
              {m.savedCents !== undefined ? `${money(m.savedCents)} of ${money(m.targetCents)}` : `${m.pct || 0}% saved`}
            </Text>
          </View>
        )}
      </View>
      {achieved && (
        <View pointerEvents="none" style={styles.stampWrap}>
          <View style={[styles.stamp, { transform: [{ rotate: '-14deg' }] }]}><Text style={[styles.stampText, { fontSize: 22 * k }]}>ACHIEVED 🎉</Text></View>
        </View>
      )}
    </View>
  );
}

export function ItemView({ item }) {
  switch (item.type) {
    case 'photo': return <PhotoView item={item} />;
    case 'text': return <TextView item={item} />;
    case 'sticker': return <StickerView item={item} />;
    case 'goal': return <GoalView item={item} />;
    case 'stroke': case 'shape': case 'arrow': case 'note': return <WhiteView item={item} />;
    default: return <View style={{ width: item.w, height: item.h, backgroundColor: 'rgba(255,255,255,0.1)' }} />;
  }
}
export const MemoItemView = React.memo(ItemView, (a, b) => a.item === b.item);

// a short burst when a goal is achieved
export function Confetti({ onDone }) {
  const parts = useRef(Array.from({ length: 34 }, (_, i) => ({
    v: new Animated.Value(0), x: (Math.random() - 0.5) * 360, up: 160 + Math.random() * 260, rot: (Math.random() - 0.5) * 720,
    color: ['#ffd54a', '#ff6b6b', '#4ade80', '#60a5fa', '#c084fc', '#fb923c'][i % 6], size: 7 + Math.random() * 8, delay: Math.random() * 120,
  }))).current;
  useEffect(() => {
    Animated.parallel(parts.map((p) => Animated.timing(p.v, { toValue: 1, duration: 1500, delay: p.delay, easing: Easing.out(Easing.quad), useNativeDriver: true }))).start(() => onDone?.());
  }, []); // eslint-disable-line
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
      {parts.map((p, i) => (
        <Animated.View key={i} style={{ position: 'absolute', width: p.size, height: p.size * 0.5, backgroundColor: p.color, borderRadius: 2,
          opacity: p.v.interpolate({ inputRange: [0, 0.75, 1], outputRange: [1, 1, 0] }),
          transform: [{ translateX: p.v.interpolate({ inputRange: [0, 1], outputRange: [0, p.x] }) },
            { translateY: p.v.interpolate({ inputRange: [0, 0.35, 1], outputRange: [0, -p.up, 140] }) },
            { rotate: p.v.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${p.rot}deg`] }) }] }} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  capBar: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', paddingHorizontal: 10, paddingVertical: 6 },
  capText: { color: '#fff', fontSize: 14, textAlign: 'center' },
  tape: { position: 'absolute', width: 52, height: 17, backgroundColor: 'rgba(255, 224, 130, 0.82)', borderColor: 'rgba(0,0,0,0.08)', borderWidth: 1 },
  credit: { position: 'absolute', left: 6, bottom: -18, right: 6, fontSize: 10, color: 'rgba(255,255,255,0.55)' },
  sub: { color: 'rgba(255,255,255,0.88)', marginTop: 2, textShadowColor: 'rgba(0,0,0,0.5)', textShadowRadius: 3 },
  stampWrap: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.12)' },
  stamp: { borderWidth: 4, borderColor: '#ffd54a', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 4, backgroundColor: 'rgba(20,20,20,0.35)' },
  stampText: { color: '#ffd54a', fontWeight: '900', letterSpacing: 2 },
});
