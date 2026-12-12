import React, { useState, useMemo } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Modal, ScrollView, Alert, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { cancelScheduledMessage } from '../../api/chat.api';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export const formatClock = (d) => {
  const h = d.getHours() % 12 || 12;
  return `${h}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() >= 12 ? 'pm' : 'am'}`;
};
export const formatWhen = (d) => {
  const now = new Date();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const day = sameDay(d, now) ? 'Today' : sameDay(d, tomorrow) ? 'Tomorrow' : `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return `${day}, ${formatClock(d)}`;
};

// Default: one hour from now, rounded up to the next 5 minutes
const defaultWhen = () => {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  d.setSeconds(0, 0);
  d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5);
  return d;
};

/** Bottom sheet to choose the date and time a message should be sent. Pure JS: no extra native library needed. */
export function ScheduleSheet({ visible, text, onClose, onConfirm }) {
  const { colors } = useTheme();
  const [when, setWhen] = useState(defaultWhen);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  React.useEffect(() => { if (visible) { setWhen(defaultWhen()); setError(''); setBusy(false); } }, [visible]);

  const days = useMemo(() => {
    const out = [];
    const base = new Date();
    for (let i = 0; i < 60; i++) out.push(new Date(base.getFullYear(), base.getMonth(), base.getDate() + i));
    return out;
  }, [visible]);

  const setDay = (day) => { const d = new Date(when); d.setFullYear(day.getFullYear(), day.getMonth(), day.getDate()); setWhen(d); setError(''); };
  const stepHour = (delta) => { const d = new Date(when); d.setHours(d.getHours() + delta); d.setFullYear(when.getFullYear(), when.getMonth(), when.getDate()); setWhen(d); setError(''); };
  const stepMinute = (delta) => { const d = new Date(when); d.setMinutes(Math.floor(d.getMinutes() / 5) * 5 + delta * 5); d.setFullYear(when.getFullYear(), when.getMonth(), when.getDate()); setWhen(d); setError(''); };
  const toggleAmPm = () => { const d = new Date(when); d.setHours((d.getHours() + 12) % 24); d.setFullYear(when.getFullYear(), when.getMonth(), when.getDate()); setWhen(d); setError(''); };
  const preset = (fn) => { setWhen(fn()); setError(''); };

  const at = (dayOffset, hour) => { const d = new Date(); d.setDate(d.getDate() + dayOffset); d.setHours(hour, 0, 0, 0); return d; };

  const confirm = async () => {
    if (when.getTime() < Date.now() + 30 * 1000) { setError('Pick a time in the future'); return; }
    setBusy(true);
    try { await onConfirm(when); } catch (e) { setError(e?.message || 'Could not schedule. Try again.'); setBusy(false); }
  };

  const s = styles(colors);
  const h12 = when.getHours() % 12 || 12;
  const mm = String(when.getMinutes()).padStart(2, '0');
  return (
    <Modal visible={!!visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={s.backdrop}>
        <View style={s.sheet}>
          <View style={s.headRow}>
            <Text style={s.title}>Schedule message</Text>
            <TouchableOpacity onPress={onClose} accessibilityLabel="Close"><Ionicons name="close" size={24} color={colors.icon} /></TouchableOpacity>
          </View>
          <Text style={s.preview} numberOfLines={2}>{text}</Text>

          <View style={s.presetRow}>
            <TouchableOpacity style={s.preset} onPress={() => preset(defaultWhen)}><Text style={s.presetText}>In 1 hour</Text></TouchableOpacity>
            <TouchableOpacity style={s.preset} onPress={() => preset(() => { const d = at(0, 18); return d.getTime() > Date.now() ? d : at(1, 18); })}><Text style={s.presetText}>This evening</Text></TouchableOpacity>
            <TouchableOpacity style={s.preset} onPress={() => preset(() => at(1, 8))}><Text style={s.presetText}>Tomorrow 8 am</Text></TouchableOpacity>
          </View>

          <Text style={s.label}>Day</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 4 }}>
            {days.map((d) => {
              const on = sameDay(d, when);
              return (
                <TouchableOpacity key={d.toISOString()} style={[s.dayChip, on && s.dayChipOn]} onPress={() => setDay(d)}>
                  <Text style={[s.dayChipText, on && s.dayChipTextOn]}>{formatWhen(d).split(',')[0]}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          <Text style={s.label}>Time</Text>
          <View style={s.timeRow}>
            <Stepper s={s} colors={colors} value={String(h12)} onUp={() => stepHour(1)} onDown={() => stepHour(-1)} />
            <Text style={s.colon}>:</Text>
            <Stepper s={s} colors={colors} value={mm} onUp={() => stepMinute(1)} onDown={() => stepMinute(-1)} />
            <TouchableOpacity style={s.ampm} onPress={toggleAmPm} accessibilityLabel="Switch am or pm">
              <Text style={s.ampmText}>{when.getHours() >= 12 ? 'pm' : 'am'}</Text>
            </TouchableOpacity>
          </View>

          <Text style={s.summary}>Will be sent {formatWhen(when)}</Text>
          {!!error && <Text style={s.error}>{error}</Text>}

          <TouchableOpacity style={s.confirmBtn} onPress={confirm} disabled={busy} accessibilityRole="button" accessibilityLabel="Schedule message">
            {busy ? <ActivityIndicator color="#fff" /> : (<><Ionicons name="time-outline" size={18} color="#fff" /><Text style={s.confirmText}>Schedule</Text></>)}
          </TouchableOpacity>
        </View>
      </View>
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

/** The messages you've scheduled in this chat, with a Cancel button for each. */
export function ScheduledListSheet({ visible, items, onClose, onChanged }) {
  const { colors } = useTheme();
  const [busyId, setBusyId] = useState(null);
  const s = styles(colors);

  const cancel = (item) => {
    Alert.alert('Cancel scheduled message?', `"${item.content}"\n\nIt will not be sent.`, [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Cancel message', style: 'destructive',
        onPress: async () => {
          setBusyId(item.id);
          try { await cancelScheduledMessage(item.id); } catch (e) { Alert.alert('Couldn’t cancel', e?.message || 'It may already have been sent.'); }
          setBusyId(null);
          onChanged?.();
        },
      },
    ], { cancelable: true });
  };

  return (
    <Modal visible={!!visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={s.backdrop}>
        <View style={s.sheet}>
          <View style={s.headRow}>
            <Text style={s.title}>Scheduled messages</Text>
            <TouchableOpacity onPress={onClose} accessibilityLabel="Close"><Ionicons name="close" size={24} color={colors.icon} /></TouchableOpacity>
          </View>
          {items.length === 0 && <Text style={s.preview}>Nothing scheduled in this chat.</Text>}
          <ScrollView style={{ maxHeight: 360 }}>
            {items.map((it) => (
              <View key={it.id} style={s.item}>
                <View style={{ flex: 1 }}>
                  <Text style={s.itemWhen}>{formatWhen(new Date(it.scheduledFor))}</Text>
                  <Text style={s.itemText} numberOfLines={3}>{it.content}</Text>
                </View>
                <TouchableOpacity onPress={() => cancel(it)} disabled={busyId === it.id} style={s.cancelBtn} accessibilityRole="button" accessibilityLabel="Cancel this scheduled message">
                  {busyId === it.id ? <ActivityIndicator size="small" color={colors.error} /> : <Text style={s.cancelText}>Cancel</Text>}
                </TouchableOpacity>
              </View>
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = (c) => StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: c.overlay, justifyContent: 'flex-end' },
  sheet: { backgroundColor: c.background, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 18, paddingBottom: 28 },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  title: { fontSize: 18, fontWeight: '700', color: c.text },
  preview: { fontSize: 14, color: c.textSecondary, marginBottom: 12 },
  label: { fontSize: 12, fontWeight: '600', color: c.textTertiary, marginTop: 10, marginBottom: 4 },
  presetRow: { flexDirection: 'row', gap: 8, marginBottom: 4, flexWrap: 'wrap' },
  preset: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, backgroundColor: c.surface },
  presetText: { fontSize: 13, color: c.text },
  dayChip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 18, backgroundColor: c.surface },
  dayChipOn: { backgroundColor: c.accent },
  dayChipText: { fontSize: 14, color: c.text },
  dayChipTextOn: { color: '#fff', fontWeight: '600' },
  timeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 2 },
  stepper: { alignItems: 'center', backgroundColor: c.surface, borderRadius: 12, paddingVertical: 2, minWidth: 64 },
  stepBtn: { padding: 6 },
  stepValue: { fontSize: 26, fontWeight: '600', color: c.text, minWidth: 48, textAlign: 'center' },
  colon: { fontSize: 26, fontWeight: '700', color: c.text },
  ampm: { marginLeft: 8, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 12, backgroundColor: c.surface },
  ampmText: { fontSize: 18, fontWeight: '700', color: c.primary },
  summary: { textAlign: 'center', marginTop: 14, fontSize: 15, fontWeight: '600', color: c.text },
  error: { textAlign: 'center', marginTop: 6, fontSize: 13, color: c.error },
  confirmBtn: { marginTop: 16, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: c.accent, paddingVertical: 14, borderRadius: 24 },
  confirmText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: c.border },
  itemWhen: { fontSize: 13, fontWeight: '700', color: c.primary, marginBottom: 2 },
  itemText: { fontSize: 15, color: c.text },
  cancelBtn: { paddingHorizontal: 12, paddingVertical: 8 },
  cancelText: { color: c.error, fontWeight: '600', fontSize: 14 },
});
