import React, { useEffect, useMemo, useRef } from 'react';
import { View, Animated, Easing, Dimensions, StyleSheet, Text } from 'react-native';
import Svg, { Path, Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../contexts/ThemeContext';

// Festive layer drawn over the whole app when the Christmas theme is on: a string of twinkling lights, gentle snowfall,
// holly in the corners. Never intercepts touches. (Photographic art from Nano Banana slots in via assets/christmas later.)
const { width: W, height: H } = Dimensions.get('window');
const BULB = ['#FF3B4A', '#FFC93C', '#3DDC84', '#4DA3FF', '#FF3B4A', '#FFC93C', '#3DDC84', '#C77DFF'];

function Flake({ i }) {
  const y = useRef(new Animated.Value(0)).current;
  const cfg = useMemo(() => ({
    x: Math.random() * W, size: 3 + Math.random() * 6, dur: 7000 + Math.random() * 9000, delay: Math.random() * 8000,
    sway: 10 + Math.random() * 22, o: 0.35 + Math.random() * 0.55,
  }), []);
  useEffect(() => {
    const loop = () => { y.setValue(0); Animated.timing(y, { toValue: 1, duration: cfg.dur, delay: cfg.delay, easing: Easing.linear, useNativeDriver: true }).start(({ finished }) => { if (finished) { cfg.delay = 0; loop(); } }); };
    loop();
    return () => y.stopAnimation();
  }, []);
  const translateY = y.interpolate({ inputRange: [0, 1], outputRange: [-20, H + 20] });
  const translateX = y.interpolate({ inputRange: [0, 0.25, 0.5, 0.75, 1], outputRange: [0, cfg.sway, 0, -cfg.sway, 0] });
  return <Animated.View style={{ position: 'absolute', left: cfg.x, width: cfg.size, height: cfg.size, borderRadius: cfg.size / 2, backgroundColor: '#fff', opacity: cfg.o, transform: [{ translateY }, { translateX }] }} />;
}

function Bulb({ x, y, color, i }) {
  const o = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const a = Animated.loop(Animated.sequence([
      Animated.timing(o, { toValue: 0.35, duration: 700 + (i % 4) * 250, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(o, { toValue: 1, duration: 700 + (i % 3) * 300, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ]));
    a.start(); return () => a.stop();
  }, []);
  return (
    <Animated.View style={{ position: 'absolute', left: x - 6, top: y, opacity: o }}>
      <Svg width={13} height={19} viewBox="0 0 18 26">
        <Defs><RadialGradient id={`g${i}`} cx="50%" cy="40%" r="60%"><Stop offset="0" stopColor="#fff" stopOpacity="0.9" /><Stop offset="0.35" stopColor={color} stopOpacity="1" /><Stop offset="1" stopColor={color} stopOpacity="0.85" /></RadialGradient></Defs>
        <Path d="M6 0h6v5H6z" fill="#2b2b2b" />
        <Path d="M9 5c4.4 0 7 3 7 7 0 5-3 11-7 13-4-2-7-8-7-13 0-4 2.6-7 7-7z" fill={`url(#g${i})`} />
      </Svg>
    </Animated.View>
  );
}

// ---- Santa's sleigh: three reindeer (Rudolph leads, glowing nose), sleigh, Santa and a sparkle trail, flying a big arc every ~25 s ----
const SW = 330, SH = 96;
function Reindeer({ x, nose }) {
  return (
    <>
      <Path d={`M${x} 52 q14 -8 30 -2 q6 4 4 12 l-6 4 h-26 z`} fill="#7a4a2b" />
      <Path d={`M${x + 28} 50 l10 -14 l6 4 l-4 12 z`} fill="#8a5632" />
      <Circle cx={x + 42} cy={38} r={6.5} fill="#8a5632" />
      <Path d={`M${x + 40} 33 l-4 -10 m4 10 l2 -12 m-2 12 l8 -8 M${x + 44} 33 l6 -9 m-6 9 l10 -3`} stroke="#d9b36a" strokeWidth={1.6} strokeLinecap="round" fill="none" />
      <Circle cx={x + 48} cy={40} r={nose ? 4.2 : 1.6} fill={nose ? '#ff2b3a' : '#2a1608'} />
      <Path d={`M${x + 4} 64 l-6 12 M${x + 12} 66 l4 12 M${x + 24} 66 l-6 12 M${x + 30} 64 l8 10`} stroke="#5a341c" strokeWidth={3} strokeLinecap="round" />
      <Path d={`M${x + 2} 54 l-6 -4`} stroke="#7a4a2b" strokeWidth={3} strokeLinecap="round" />
    </>
  );
}
function Sleigh() {
  const x = useRef(new Animated.Value(0)).current;
  const bob = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const bobLoop = Animated.loop(Animated.sequence([
      Animated.timing(bob, { toValue: 1, duration: 450, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(bob, { toValue: 0, duration: 450, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]));
    bobLoop.start();
    let alive = true, t;
    const fly = () => {
      x.setValue(0);
      Animated.timing(x, { toValue: 1, duration: 10000, easing: Easing.linear, useNativeDriver: true }).start(({ finished }) => {
        if (finished && alive) t = setTimeout(fly, 14000);
      });
    };
    t = setTimeout(fly, 2500);
    return () => { alive = false; clearTimeout(t); bobLoop.stop(); x.stopAnimation(); };
  }, []);
  const tx = x.interpolate({ inputRange: [0, 1], outputRange: [-SW - 20, W + 40] });
  const ty = x.interpolate({ inputRange: [0, 0.5, 1], outputRange: [H * 0.34, H * 0.22, H * 0.3] });
  const rot = x.interpolate({ inputRange: [0, 0.5, 1], outputRange: ['6deg', '-3deg', '5deg'] });
  const bobY = bob.interpolate({ inputRange: [0, 1], outputRange: [-3, 3] });
  const trailO = x.interpolate({ inputRange: [0, 0.03, 0.97, 1], outputRange: [0, 1, 1, 0] });
  return (
    <Animated.View style={{ position: 'absolute', left: 0, top: 0, width: SW, height: SH, opacity: trailO, transform: [{ translateX: tx }, { translateY: ty }, { rotate: rot }] }}>
      <Animated.View style={{ transform: [{ translateY: bobY }] }}>
        <Svg width={SW} height={SH} viewBox={`0 0 ${SW} ${SH}`}>
          <Defs>
            <RadialGradient id="nose" cx="50%" cy="50%" r="50%"><Stop offset="0" stopColor="#ff2b3a" stopOpacity="0.9" /><Stop offset="1" stopColor="#ff2b3a" stopOpacity="0" /></RadialGradient>
            <RadialGradient id="spark" cx="50%" cy="50%" r="50%"><Stop offset="0" stopColor="#fff6c8" stopOpacity="1" /><Stop offset="1" stopColor="#ffd35a" stopOpacity="0" /></RadialGradient>
          </Defs>
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <Circle key={i} cx={6 + i * 12} cy={58 + Math.sin(i * 1.7) * 14} r={7 - i * 0.6} fill="url(#spark)" opacity={0.25 + i * 0.1} />)}
          {/* harness line */}
          <Path d="M96 62 L190 64" stroke="#c9a54a" strokeWidth={1.5} />
          <Reindeer x={190} nose={false} />
          <Reindeer x={236} nose={false} />
          <Circle cx={284} cy={40} r={16} fill="url(#nose)" />
          <Reindeer x={242} nose />
          {/* sleigh */}
          <Path d="M92 56 h58 q10 0 8 10 q-4 14 -22 14 h-46 q-12 0 -14 -8 q8 2 14 -2 z" fill="#b3202c" />
          <Path d="M84 84 q36 8 82 2" stroke="#e8c15a" strokeWidth={3} strokeLinecap="round" fill="none" />
          <Path d="M92 56 h58" stroke="#e8c15a" strokeWidth={2} />
          {/* Santa */}
          <Circle cx={118} cy={44} r={11} fill="#d92b3a" />
          <Circle cx={118} cy={30} r={7.5} fill="#f6d2b0" />
          <Path d="M110.5 32 q7.5 14 15 0 q-7.5 4 -15 0z" fill="#fff" />
          <Path d="M110 28 q8 -16 18 -6 l-2 6 z" fill="#d92b3a" />
          <Circle cx={128} cy={21} r={3.2} fill="#fff" />
          <Path d="M110 28 h16" stroke="#fff" strokeWidth={3} />
          {/* gift sack */}
          <Path d="M134 60 q10 -22 18 -2 z" fill="#3a8f5a" />
          <Circle cx={142} cy={54} r={2} fill="#ffd35a" />
        </Svg>
      </Animated.View>
    </Animated.View>
  );
}

function Star({ i }) {
  const o = useRef(new Animated.Value(Math.random())).current;
  const cfg = useMemo(() => ({ x: Math.random() * W, y: Math.random() * H * 0.5, s: 1.5 + Math.random() * 2.5, d: 900 + Math.random() * 1800 }), []);
  useEffect(() => {
    const a = Animated.loop(Animated.sequence([
      Animated.timing(o, { toValue: 1, duration: cfg.d, useNativeDriver: true }),
      Animated.timing(o, { toValue: 0.15, duration: cfg.d, useNativeDriver: true }),
    ]));
    a.start(); return () => a.stop();
  }, []);
  return <Animated.View style={{ position: 'absolute', left: cfg.x, top: cfg.y, width: cfg.s, height: cfg.s, borderRadius: cfg.s, backgroundColor: '#fff6c8', opacity: o }} />;
}

export default function ChristmasLayer() {
  const { palette } = useTheme();
  const insets = useSafeAreaInsets();
  if (palette !== 'christmas') return null;
  const top = insets.top;
  const n = 9, gap = W / n;
  const bulbs = Array.from({ length: n + 1 }, (_, i) => {
    const x = i * gap, sag = Math.sin((i / n) * Math.PI) * 6;
    return { x, y: Math.max(top - 14, 4) + (i % 2 ? 5 : 0) + sag * 0.5, color: BULB[i % BULB.length] };
  });
  const wy = Math.max(top - 14, 4) - 2;
  let wire = `M0 ${wy}`;
  bulbs.forEach((b, i) => { if (i) wire += ` Q${b.x - gap / 2} ${wy + 9} ${b.x} ${wy + (i % 2 ? 4 : 0)}`; });
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {Array.from({ length: 22 }, (_, i) => <Star key={'s' + i} i={i} />)}
      <Sleigh />
      {Array.from({ length: 26 }, (_, i) => <Flake key={i} i={i} />)}
      <Svg width={W} height={top + 20} style={{ position: 'absolute', top: 0, left: 0 }}>
        <Path d={wire} stroke="#1a1a1a" strokeWidth={2} fill="none" />
        <Path d={wire} stroke="#3b6b3b" strokeWidth={1} fill="none" />
      </Svg>
      {bulbs.map((b, i) => <Bulb key={i} i={i} x={b.x} y={b.y} color={b.color} />)}
      <Text style={{ position: 'absolute', left: 8, bottom: 74, fontSize: 24, opacity: 0.9 }}>🎄</Text>
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, backgroundColor: '#C8323C', opacity: 0.9 }} />
    </View>
  );
}
