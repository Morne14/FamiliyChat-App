import React, { useMemo, useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Modal, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
export const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const clock = (d) => `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() >= 12 ? 'pm' : 'am'}`;
export const dayLabel = (d) => {
  const now = new Date();
  if (sameDay(d, now)) return 'Today';
  if (sameDay(d, new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))) return 'Tomorrow';
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ' ' + d.getFullYear() : ''}`;
};
export const whenLabel = (d, allDay) => (allDay ? dayLabel(d) : `${dayLabel(d)}, ${clock(d)}`);

/** Bottom sheet to pick a day (and a time unless dateOnly). Pure JS, no native library. */
export default function WhenPicker({ visible, value, dateOnly, title, onClose, onConfirm, allowClear }) {
  const { colors } = useTheme();
  const s = styles(colors);
  const [when, setWhen] = useState(value || new Date());
  useEffect(() => { if (visible) setWhen(value ? new Date(value) : new Date()); }, [visible]); // eslint-disable-line

  const days = useMemo(() => {
    const base = startOfDay(new Date()); const out = [];
    for (let i = -7; i < 400; i++) out.push(new Date(base.getFullYear(), base.getMonth(), base.getDate() + i));
    return out;
  }, [visible]); // eslint-disable-line

  const setDay = (day) => { const d = new Date(when); d.setFullYear(day.getFullYear(), day.getMonth(), day.getDate()); setWhen(d); };
  const keepDay = (d) => { d.setFullYear(when.getFullYear(), when.getMonth(), when.getDate()); return d; };
  const stepHour = (n) => { const d = new Date(when); d.setHours(d.getHours() + n); setWhen(keepDay(d)); };
  const stepMin = (n) => { const d = new Date(when); d.setMinutes(Math.floor(d.getMinutes() / 5) * 5 + n * 5); setWhen(keepDay(d)); };
  const ampm = () => { const d = new Date(when); d.setHours((d.getHours() + 12) % 24); setWhen(keepDay(d)); };

  const h12 = when.getHours() % 12 || 12;
  return (
    <Modal visible={!!visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={s.backdrop}><View style={s.sheet}>
        <View style={s.head}>
          <Text style={s.title}>{title || (dateOnly ? 'Pick a day' : 'Pick a day and time')}</Text>
          <TouchableOpacity onPress={onClose} accessibilityLabel="Close"><Ionicons name="close" size={24} color={colors.icon} /></TouchableOpacity>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 6 }}
          contentOffset={{ x: 7 * 86, y: 0 }}>
          {days.map((d) => {
            const on = sameDay(d, when);
            return (
              <TouchableOpacity key={d.toISOString()} style={[s.chip, on && s.chipOn]} onPress={() => setDay(d)} accessibilityLabel={dayLabel(d)}>
                <Text style={[s.chipText, on && s.chipTextOn]}>{dayLabel(d)}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
        {!dateOnly && (
          <View style={s.timeRow}>
            <Stepper s={s} colors={colors} value={String(h12)} onUp={() => stepHour(1)} onDown={() => stepHour(-1)} />
            <Text style={s.colon}>:</Text>
            <Stepper s={s} colors={colors} value={String(when.getMinutes()).padStart(2, '0')} onUp={() => stepMin(1)} onDown={() => stepMin(-1)} />
            <TouchableOpacity style={s.ampm} onPress={ampm} accessibilityLabel="Switch am or pm"><Text style={s.ampmText}>{when.getHours() >= 12 ? 'pm' : 'am'}</Text></TouchableOpacity>
          </View>
        )}
        <Text style={s.summary}>{whenLabel(when, dateOnly)}</Text>
        <View style={s.buttons}>
          {allowClear ? <TouchableOpacity onPress={() => onConfirm(null)}><Text style={s.clear}>No date</Text></TouchableOpacity> : <View />}
          <TouchableOpacity style={s.ok} onPress={() => onConfirm(dateOnly ? startOfDay(when) : when)} accessibilityRole="button" accessibilityLabel="Done"><Text style={s.okText}>Done</Text></TouchableOpacity>
        </View>
      </View></View>
    </Modal>
  );
}

function Stepper({ s, colors, value, onUp, onDown }) {
  return (
    <View style={s.stepper}>
      <TouchableOpacity onPress={onUp} style={s.stepBtn} accessibilityLabel="Increase"><Ionicons name="chevron-up" size={22} color={colors.primary} /></TouchableOpacity>
      <Text style={s.stepValue}>{value}</Text>
      <TouchableOpacity onPress={onDown} style={s.stepBtn} accessibilityLabel="Decrease"><Ionicons name="chevron-down" size={22} color={colors.primary} /></TouchableOpacity>
    </View>
  );
}

const styles = (c) => StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 18, paddingBottom: 28 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  title: { color: c.text, fontSize: 18, fontWeight: '700' },
  chip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 18, backgroundColor: c.background, borderWidth: 1, borderColor: c.border },
  chipOn: { backgroundColor: c.primary, borderColor: c.primary },
  chipText: { color: c.text, fontSize: 14 }, chipTextOn: { color: c.background, fontWeight: '700' },
  timeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginTop: 14 },
  stepper: { alignItems: 'center', width: 70 },
  stepBtn: { padding: 6 }, stepValue: { color: c.text, fontSize: 34, fontWeight: '600' },
  colon: { color: c.text, fontSize: 34, fontWeight: '600', marginHorizontal: 2 },
  ampm: { marginLeft: 14, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 12, backgroundColor: c.background, borderWidth: 1, borderColor: c.border },
  ampmText: { color: c.text, fontSize: 20, fontWeight: '700' },
  summary: { color: c.textSecondary, textAlign: 'center', marginTop: 12, fontSize: 15 },
  buttons: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 16 },
  clear: { color: c.textSecondary, fontSize: 15, padding: 8 },
  ok: { backgroundColor: c.primary, borderRadius: 22, paddingHorizontal: 30, paddingVertical: 12 },
  okText: { color: c.background, fontWeight: '700', fontSize: 16 },
});
