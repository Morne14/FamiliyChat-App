import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, TextInput, Image, ActivityIndicator, Modal, StyleSheet, Alert, Dimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { useSharedValue, useAnimatedStyle, runOnJS } from 'react-native-reanimated';
import Sheet, { Chip, Btn } from './Sheet';
import { Background, FRAMES } from './BoardItems';
import { FONTS, BACKGROUNDS } from './templates';
import { useTheme } from '../../contexts/ThemeContext';
import { useSignedUrl } from '../../utils/media';
import { boardPeople, boardShare } from '../../api/boards.api';
import Avatar from '../common/Avatar';

const INK = ['#ffffff', '#111111', '#ffd54a', '#ff6b6b', '#4ade80', '#60a5fa', '#c084fc', '#fb923c', '#f9a8d4', '#8b5a2b'];

export function TextSheet({ visible, item, onClose, onApply }) {
  const { colors } = useTheme();
  const [d, setD] = useState({});
  useEffect(() => { if (visible && item) setD({ ...item.data }); }, [visible, item?.id]); // eslint-disable-line
  if (!item) return null;
  const set = (k, v) => setD((x) => ({ ...x, [k]: v }));
  const lbl = { color: colors.textSecondary, fontSize: 12, fontWeight: '700', letterSpacing: 0.6, marginTop: 16, marginBottom: 8 };
  const f = FONTS[d.font] || FONTS.elegant;
  const apply = () => { onApply(item.id, d); onClose(); };
  return (
    <Sheet visible={visible} onClose={apply} tall title="Big words">
      <TextInput value={d.text || ''} onChangeText={(t) => set('text', t)} multiline autoFocus maxLength={300} placeholder="Write something" placeholderTextColor={colors.textTertiary}
        style={{ backgroundColor: colors.surface, color: colors.text, borderRadius: 14, padding: 14, fontSize: 20, minHeight: 70, textAlignVertical: 'top', fontFamily: f.family, fontWeight: f.weight }} />
      <Text style={lbl}>STYLE</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {Object.entries(FONTS).map(([k, v]) => (
          <TouchableOpacity key={k} onPress={() => set('font', k)} accessibilityLabel={v.name} style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12, backgroundColor: d.font === k || (!d.font && k === 'elegant') ? colors.primary : colors.surface }}>
            <Text style={{ fontFamily: v.family, fontWeight: v.weight, fontSize: 18, color: d.font === k || (!d.font && k === 'elegant') ? '#fff' : colors.text }}>{v.name}</Text>
          </TouchableOpacity>
        ))}
      </View>
      <Text style={lbl}>COLOUR</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {INK.map((c) => <TouchableOpacity key={c} onPress={() => set('color', c)} accessibilityLabel={`Colour ${c}`} style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: c, borderWidth: 3, borderColor: (d.color || '#ffffff') === c ? colors.primary : colors.border }} />)}
      </View>
      <Text style={lbl}>SIZE AND LOOK</Text>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Chip colors={colors} icon="remove" label="Smaller" onPress={() => set('size', Math.max(14, Math.round((d.size || 40) * 0.85)))} />
        <Chip colors={colors} icon="add" label="Bigger" onPress={() => set('size', Math.min(200, Math.round((d.size || 40) * 1.18)))} />
        {['left', 'center', 'right'].map((a) => <Chip key={a} colors={colors} icon={`reorder-${a === 'left' ? 'three' : a === 'center' ? 'three' : 'three'}-outline`} label={a[0].toUpperCase() + a.slice(1)} on={(d.align || 'center') === a} onPress={() => set('align', a)} />)}
        <Chip colors={colors} label="Italic" on={!!d.italic} onPress={() => set('italic', !d.italic)} />
        <Chip colors={colors} label="Shadow" on={!!d.shadow} onPress={() => set('shadow', !d.shadow)} />
      </View>
      <Btn colors={colors} label="Done" onPress={apply} style={{ marginTop: 22 }} />
    </Sheet>
  );
}

const STICKERS = {
  'Dreams': ['⭐', '🌟', '✨', '💫', '🌈', '🦋', '🌸', '🌻', '🍀', '🔥', '💎', '👑', '🎯', '🏆', '🚀', '🪄'],
  'Home': ['🏡', '🛋️', '🛏️', '🪴', '🚪', '🔑', '🛁', '🍳', '🌳', '🪟', '🏊', '🔨'],
  'Travel': ['✈️', '🏖️', '🏝️', '🗺️', '🧳', '📸', '🌍', '⛰️', '🚗', '🚢', '🏕️', '🌅'],
  'Life': ['❤️', '💍', '👶', '🐶', '🐱', '🎓', '🎉', '🎂', '🥂', '🎸', '📚', '☕'],
  'Health': ['💪', '🏃', '🧘', '🥗', '🍎', '💧', '😴', '🚴', '🏋️', '⚽', '🧠', '🌿'],
  'Money': ['💰', '💵', '💳', '🏦', '📈', '🪙', '🛟', '🎁', '🛍️', '🧾', '💸', '🤑'],
};
export function StickerSheet({ visible, onClose, onPick }) {
  const { colors } = useTheme();
  return (
    <Sheet visible={visible} onClose={onClose} tall title="Stickers">
      {Object.entries(STICKERS).map(([cat, list]) => (
        <View key={cat} style={{ marginBottom: 14 }}>
          <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '700', letterSpacing: 0.6, marginBottom: 6 }}>{cat.toUpperCase()}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {list.map((e) => <TouchableOpacity key={e} onPress={() => { onPick(e); onClose(); }} accessibilityLabel={`Sticker ${e}`} style={{ width: 52, height: 52, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' }}><Text style={{ fontSize: 28 }}>{e}</Text></TouchableOpacity>)}
          </View>
        </View>
      ))}
      <Text style={{ color: colors.textTertiary, fontSize: 12 }}>Any emoji from your keyboard works too: add Big words and type one.</Text>
    </Sheet>
  );
}

export function BackgroundSheet({ visible, bg, onClose, onPick, onPhoto }) {
  const { colors } = useTheme();
  const same = (a) => JSON.stringify(a.value) === JSON.stringify(bg?.value) && a.type === bg?.type;
  return (
    <Sheet visible={visible} onClose={onClose} tall title="Background">
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {BACKGROUNDS.map((b) => (
          <TouchableOpacity key={b.name} onPress={() => onPick({ type: b.type, value: b.value })} accessibilityLabel={b.name} style={{ width: '22.5%', alignItems: 'center' }}>
            <View style={{ width: '100%', aspectRatio: 1, borderRadius: 16, overflow: 'hidden', borderWidth: 3, borderColor: same(b) ? colors.primary : colors.border }}><Background bg={b} /></View>
            <Text style={{ color: colors.textSecondary, fontSize: 11, marginTop: 4 }}>{b.name}</Text>
          </TouchableOpacity>
        ))}
        <TouchableOpacity onPress={onPhoto} accessibilityLabel="Use a photo" style={{ width: '22.5%', alignItems: 'center' }}>
          <View style={{ width: '100%', aspectRatio: 1, borderRadius: 16, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: bg?.type === 'photo' ? colors.primary : colors.border }}><Ionicons name="image-outline" size={26} color={colors.icon} /></View>
          <Text style={{ color: colors.textSecondary, fontSize: 11, marginTop: 4 }}>My photo</Text>
        </TouchableOpacity>
      </View>
    </Sheet>
  );
}

export function FrameSheet({ visible, item, onClose, onApply }) {
  const { colors } = useTheme();
  const [cap, setCap] = useState('');
  useEffect(() => { if (visible && item) setCap(item.data?.caption || ''); }, [visible, item?.id]); // eslint-disable-line
  if (!item) return null;
  const frame = item.data?.frame || 'none';
  return (
    <Sheet visible={visible} onClose={() => { onApply(item.id, { caption: cap.trim() || undefined }); onClose(); }} title="Frame and caption">
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {FRAMES.map((f) => <Chip key={f.key} colors={colors} label={f.name} on={frame === f.key} onPress={() => onApply(item.id, { frame: f.key })} />)}
      </View>
      <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '700', letterSpacing: 0.6, marginTop: 18, marginBottom: 8 }}>CAPTION</Text>
      <TextInput value={cap} onChangeText={setCap} maxLength={120} placeholder="Add a few words" placeholderTextColor={colors.textTertiary}
        style={{ backgroundColor: colors.surface, color: colors.text, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11, fontSize: 16 }} />
      <Btn colors={colors} label="Done" style={{ marginTop: 18 }} onPress={() => { onApply(item.id, { caption: cap.trim() || undefined }); onClose(); }} />
    </Sheet>
  );
}

export function ShareSheet({ visible, board, onClose, onMembers }) {
  const { colors } = useTheme();
  const [people, setPeople] = useState(null);
  const [members, setMembers] = useState([]);
  const [busy, setBusy] = useState('');
  useEffect(() => { if (visible) { setMembers(board?.members || []); boardPeople().then(setPeople).catch(() => setPeople([])); } }, [visible]); // eslint-disable-line
  if (!board) return null;
  const role = (id) => members.find((m) => m.userId === id)?.role || null;
  const setRole = async (id, r) => {
    setBusy(id);
    try { const m = await boardShare(board.id, id, r); setMembers(m); onMembers(m); } catch (e) { Alert.alert('Could not share', e.message || 'Try again'); }
    setBusy('');
  };
  return (
    <Sheet visible={visible} onClose={onClose} tall title={board.familyBoard ? 'Everyone can add here' : 'Share this board'}>
      {board.familyBoard ? <Text style={{ color: colors.textSecondary }}>This is the family board. Everyone in the family can add dreams to it.</Text> : (
        <>
          <Text style={{ color: colors.textSecondary, marginBottom: 12 }}>Only the people you pick can see it. Editors can add and move things; viewers can only look.</Text>
          {people === null ? <ActivityIndicator color={colors.primary} /> : people.map((p) => (
            <View key={p.userId} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 }}>
              <Avatar uri={p.avatar} name={p.name} size={40} />
              <Text style={{ flex: 1, color: colors.text, fontSize: 16, fontWeight: '600' }}>{p.name}</Text>
              {busy === p.userId ? <ActivityIndicator color={colors.primary} /> : (
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  <Chip colors={colors} label="Edit" on={role(p.userId) === 'edit'} onPress={() => setRole(p.userId, role(p.userId) === 'edit' ? null : 'edit')} />
                  <Chip colors={colors} label="View" on={role(p.userId) === 'view'} onPress={() => setRole(p.userId, role(p.userId) === 'view' ? null : 'view')} />
                </View>
              )}
            </View>
          ))}
        </>
      )}
    </Sheet>
  );
}

// Crop: choose a shape, then drag and pinch the picture inside it. Non-destructive: the picture is untouched, we remember the window.
const ASPECTS = [{ k: 'orig', n: 'Original', r: null }, { k: 'sq', n: 'Square', r: 1 }, { k: '43', n: '4:3', r: 4 / 3 }, { k: '34', n: '3:4', r: 3 / 4 }, { k: '169', n: '16:9', r: 16 / 9 }, { k: '916', n: '9:16', r: 9 / 16 }];
export function CropModal({ visible, item, onClose, onApply }) {
  const { colors } = useTheme();
  const url = item?.data?.url;
  const uri = useSignedUrl(url);
  const [nat, setNat] = useState(null);       // natural size
  const [asp, setAsp] = useState('orig');
  const win = Dimensions.get('window');
  const maxW = win.width - 32, maxH = win.height * 0.58;
  const scale = useSharedValue(1), ox = useSharedValue(0), oy = useSharedValue(0), s0 = useSharedValue(1);
  useEffect(() => { if (visible && uri) Image.getSize(uri, (w, h) => setNat({ w, h }), () => setNat({ w: item.data?.iw || 4, h: item.data?.ih || 3 })); }, [visible, uri]); // eslint-disable-line
  useEffect(() => { if (visible) { scale.value = 1; ox.value = 0; oy.value = 0; setAsp('orig'); setNat(null); } }, [visible]); // eslint-disable-line
  const a = ASPECTS.find((x) => x.k === asp);
  const ratio = a.r || (nat ? nat.w / nat.h : 1);
  let ww = maxW, wh = ww / ratio; if (wh > maxH) { wh = maxH; ww = wh * ratio; }
  // image "cover" size at scale 1 in the window
  const ir = nat ? nat.w / nat.h : 1;
  const bw = ir > ratio ? wh * ir : ww, bh = ir > ratio ? wh : ww / ir;
  const clampPan = (x, y, s) => { 'worklet'; const mx = Math.max(0, (bw * s - ww) / 2), my = Math.max(0, (bh * s - wh) / 2); return { x: Math.max(-mx, Math.min(mx, x)), y: Math.max(-my, Math.min(my, y)) }; };
  const pan = Gesture.Pan().onChange((e) => { const c = clampPan(ox.value + e.changeX, oy.value + e.changeY, scale.value); ox.value = c.x; oy.value = c.y; });
  const pinch = Gesture.Pinch().onStart(() => { s0.value = scale.value; }).onChange((e) => { scale.value = Math.max(1, Math.min(6, s0.value * e.scale)); const c = clampPan(ox.value, oy.value, scale.value); ox.value = c.x; oy.value = c.y; });
  const imgStyle = useAnimatedStyle(() => ({ transform: [{ translateX: ox.value }, { translateY: oy.value }, { scale: scale.value }] }));
  useEffect(() => { scale.value = 1; ox.value = 0; oy.value = 0; }, [asp]); // eslint-disable-line
  const apply = () => {
    if (!nat) return onClose();
    const s = scale.value, vw = ww / (bw * s), vh = wh / (bh * s);      // visible fraction of the picture
    const cx = 0.5 - ox.value / (bw * s), cy = 0.5 - oy.value / (bh * s);  // centre of the window in picture fractions
    const crop = { x: Math.max(0, Math.min(1 - vw, cx - vw / 2)), y: Math.max(0, Math.min(1 - vh, cy - vh / 2)), w: Math.min(1, vw), h: Math.min(1, vh) };
    const itemW = item.w, itemH = (itemW * (crop.h * nat.h)) / (crop.w * nat.w);
    onApply(item.id, { data: { crop }, w: itemW, h: itemH });
    onClose();
  };
  return (
    <Modal visible={!!visible} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <GestureHandlerRootView style={{ flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ position: 'absolute', top: 44, left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <TouchableOpacity onPress={onClose} accessibilityLabel="Cancel"><Text style={{ color: '#fff', fontSize: 16 }}>Cancel</Text></TouchableOpacity>
          <Text style={{ color: '#fff', fontSize: 17, fontWeight: '700' }}>Crop</Text>
          <TouchableOpacity onPress={apply} accessibilityLabel="Done"><Text style={{ color: '#4ade80', fontSize: 16, fontWeight: '700' }}>Done</Text></TouchableOpacity>
        </View>
        {nat && uri ? (
          <GestureDetector gesture={Gesture.Simultaneous(pan, pinch)}>
            <View style={{ width: ww, height: wh, overflow: 'hidden', borderRadius: 4, backgroundColor: '#111', alignItems: 'center', justifyContent: 'center' }}>
              <Animated.Image source={{ uri }} resizeMode="stretch" style={[{ width: bw, height: bh }, imgStyle]} />
              <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderWidth: 2, borderColor: 'rgba(255,255,255,0.8)' }]} />
            </View>
          </GestureDetector>
        ) : <ActivityIndicator color="#fff" />}
        <View style={{ position: 'absolute', bottom: 40, flexDirection: 'row', gap: 8, flexWrap: 'wrap', justifyContent: 'center', paddingHorizontal: 12 }}>
          {ASPECTS.map((x) => <Chip key={x.k} colors={{ ...colors, surface: '#222', border: '#444', text: '#fff', icon: '#ccc' }} label={x.n} on={asp === x.k} onPress={() => setAsp(x.k)} />)}
        </View>
        <Text pointerEvents="none" style={{ position: 'absolute', bottom: 175, color: 'rgba(255,255,255,0.6)', fontSize: 13 }}>Drag to move · pinch to zoom</Text>
      </GestureHandlerRootView>
    </Modal>
  );
}
