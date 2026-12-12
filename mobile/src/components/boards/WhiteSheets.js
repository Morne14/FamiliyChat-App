import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Sheet from './Sheet';
import { useTheme } from '../../contexts/ThemeContext';
import { INK, NOTE_COLORS, SHAPES } from './WhiteItems';

const Dot = ({ c, on, onPress, colors, label }) => (
  <TouchableOpacity onPress={onPress} accessibilityLabel={label} style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: c === 'none' ? 'transparent' : c, borderWidth: 3, borderColor: on ? colors.primary : colors.border, alignItems: 'center', justifyContent: 'center' }}>
    {c === 'none' && <Ionicons name="ban-outline" size={20} color={colors.textSecondary} />}
  </TouchableOpacity>
);

export function NoteSheet({ visible, item, onClose, onApply }) {
  const { colors } = useTheme();
  const [d, setD] = useState({});
  useEffect(() => { if (visible && item) setD({ ...item.data }); }, [visible, item?.id]); // eslint-disable-line
  if (!item) return null;
  const apply = () => { onApply(item.id, d); onClose(); };
  return (
    <Sheet visible={visible} onClose={apply} title="Sticky note">
      <TextInput value={d.text || ''} onChangeText={(t) => setD((x) => ({ ...x, text: t }))} multiline autoFocus maxLength={400} placeholder="Write on the note" placeholderTextColor={colors.textTertiary}
        style={{ backgroundColor: d.color || NOTE_COLORS[0], color: '#33302a', borderRadius: 10, padding: 14, fontSize: 20, minHeight: 110, textAlignVertical: 'top', fontFamily: 'casual' }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 14 }}>
        {NOTE_COLORS.map((c) => <Dot key={c} c={c} colors={colors} on={(d.color || NOTE_COLORS[0]) === c} label={`Note colour ${c}`} onPress={() => setD((x) => ({ ...x, color: c }))} />)}
      </View>
      <TouchableOpacity onPress={apply} accessibilityLabel="Done" style={{ marginTop: 16, backgroundColor: colors.primary, borderRadius: 14, paddingVertical: 13, alignItems: 'center' }}><Text style={{ color: '#fff', fontWeight: '700', fontSize: 16 }}>Done</Text></TouchableOpacity>
    </Sheet>
  );
}

export function ShapeSheet({ visible, onClose, onPick }) {
  const { colors } = useTheme();
  return (
    <Sheet visible={visible} onClose={onClose} title="Shapes and arrows" scroll={false}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {SHAPES.map((s) => (
          <TouchableOpacity key={s.k} onPress={() => { onPick(s.k); onClose(); }} accessibilityLabel={s.n} style={{ width: '23%', alignItems: 'center', paddingVertical: 14, borderRadius: 14, backgroundColor: colors.surface }}>
            <Ionicons name={s.icon} size={30} color={colors.text} /><Text style={{ color: colors.text, fontSize: 12, marginTop: 4 }}>{s.n}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </Sheet>
  );
}

// text, outline colour and fill for a shape; colour and thickness for an arrow or line
export function ShapeEditSheet({ visible, item, onClose, onApply }) {
  const { colors } = useTheme();
  const [d, setD] = useState({});
  useEffect(() => { if (visible && item) setD({ ...item.data }); }, [visible, item?.id]); // eslint-disable-line
  if (!item) return null;
  const isShape = item.type === 'shape';
  const set = (k, v) => setD((x) => ({ ...x, [k]: v }));
  const apply = () => { onApply(item.id, d); onClose(); };
  const lbl = { color: colors.textSecondary, fontSize: 12, fontWeight: '700', letterSpacing: 0.6, marginTop: 16, marginBottom: 8 };
  const key = isShape ? 'stroke' : 'color';
  return (
    <Sheet visible={visible} onClose={apply} title={isShape ? 'Shape' : 'Arrow'}>
      {isShape && <TextInput value={d.text || ''} onChangeText={(t) => set('text', t)} multiline maxLength={120} placeholder="Words inside (optional)" placeholderTextColor={colors.textTertiary}
        style={{ backgroundColor: colors.surface, color: colors.text, borderRadius: 12, padding: 12, fontSize: 18, minHeight: 56, textAlignVertical: 'top' }} />}
      <Text style={lbl}>{isShape ? 'OUTLINE' : 'COLOUR'}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>{INK.map((c) => <Dot key={c} c={c} colors={colors} on={(d[key] || '#1d1d1f') === c} label={`Colour ${c}`} onPress={() => set(key, c)} />)}</View>
      {isShape && <><Text style={lbl}>FILL</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>{['none', ...NOTE_COLORS, ...INK.slice(0, 1)].map((c) => <Dot key={c} c={c} colors={colors} on={(d.fill || 'none') === c} label={`Fill ${c}`} onPress={() => set('fill', c === 'none' ? undefined : c)} />)}</View></>}
      <Text style={lbl}>THICKNESS</Text>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {[3, 6, 10].map((w) => <TouchableOpacity key={w} onPress={() => set('sw', w)} accessibilityLabel={`Thickness ${w}`} style={{ flex: 1, alignItems: 'center', justifyContent: 'center', height: 44, borderRadius: 12, backgroundColor: (d.sw || (isShape ? 4 : 5)) === w ? colors.primary : colors.surface }}>
          <View style={{ width: 36, height: w, borderRadius: w, backgroundColor: (d.sw || (isShape ? 4 : 5)) === w ? '#fff' : colors.text }} />
        </TouchableOpacity>)}
      </View>
      <TouchableOpacity onPress={apply} accessibilityLabel="Done" style={{ marginTop: 18, backgroundColor: colors.primary, borderRadius: 14, paddingVertical: 13, alignItems: 'center' }}><Text style={{ color: '#fff', fontWeight: '700', fontSize: 16 }}>Done</Text></TouchableOpacity>
    </Sheet>
  );
}
