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
