import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ScrollView, Switch, Alert, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../contexts/ThemeContext';
import WhenPicker, { whenLabel, startOfDay } from '../../components/planner/WhenPicker';
import { calSave, calDelete } from '../../api/chat.api';
import { logError } from '../../utils/logger';

const REPEATS = [['NONE', 'Never'], ['DAILY', 'Daily'], ['WEEKLY', 'Weekly'], ['MONTHLY', 'Monthly'], ['YEARLY', 'Yearly']];
const REMINDERS = [[null, 'None'], [0, 'At the time'], [10, '10 min before'], [60, '1 hour before'], [1440, '1 day before']];

// Create or edit an event. route.params: { event? (an occurrence from the calendar), day? (a Date to start on) }
export default function EventEditScreen({ navigation, route }) {
  const { colors } = useTheme();
  const s = styles(colors);
  const ev = route.params?.event || null;
  const readOnly = !!ev && ev.canEdit === false;
  const isGoogle = ev?.scope === 'GOOGLE';
  const defStart = () => { const d = route.params?.day ? new Date(route.params.day) : new Date(); d.setHours(Math.max(8, new Date().getHours() + 1), 0, 0, 0); return d; };

  // an occurrence of a repeating event is edited as the whole series, so use the series' own first start
  const [title, setTitle] = useState(ev?.title || route.params?.prefillTitle || '');
  const [notes, setNotes] = useState(ev?.notes || '');
  const [allDay, setAllDay] = useState(!!ev?.allDay);
  const [start, setStart] = useState(ev ? new Date(ev.originalStartsAt || ev.startsAt) : defStart());
  const [end, setEnd] = useState(() => { if (!ev) { const d = defStart(); d.setHours(d.getHours() + 1); return d; } const dur = new Date(ev.endsAt) - new Date(ev.startsAt); return new Date(new Date(ev.originalStartsAt || ev.startsAt).getTime() + dur); });
  const [scope, setScope] = useState(ev?.scope || (route.params?.prefillTitle ? 'PRIVATE' : 'FAMILY'));
  const [repeat, setRepeat] = useState(ev?.repeat || 'NONE');
  const [remind, setRemind] = useState(ev ? (ev.remindMin ?? null) : 10);
  const [picker, setPicker] = useState(null); // 'start' | 'end'
  const [busy, setBusy] = useState(false);

  const setStartKeepLength = (d) => { const len = end - start; setStart(d); setEnd(new Date(d.getTime() + Math.max(0, len))); };

  const save = async () => {
    if (!title.trim()) { Alert.alert('Give the event a title'); return; }
    let a = start, b = end;
    if (allDay) { a = startOfDay(start); b = startOfDay(end < start ? start : end); }
    if (b < a) { Alert.alert('The end is before the start'); return; }
    setBusy(true);
    try {
      await calSave({ id: ev?.id, title: title.trim(), notes: notes.trim(), startsAt: a, endsAt: b, allDay, scope, repeat, remindMin: remind });
      navigation.goBack();
    } catch (e) { logError('screens/planner/EventEditScreen.js', e); Alert.alert('Couldn’t save', e.message || 'Try again.'); setBusy(false); }
  };

  const remove = () => Alert.alert(ev.isRepeat ? 'Delete this repeating event?' : 'Delete this event?', ev.isRepeat ? 'All its repeats will be deleted.' : undefined, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => { try { await calDelete(ev.id); navigation.goBack(); } catch (e) { Alert.alert('Couldn’t delete', e.message); } } },
  ]);

  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={s.hBtn} accessibilityLabel="Back"><Ionicons name="arrow-back" size={22} color={colors.headerText} /></TouchableOpacity>
        <Text style={s.title}>{ev ? (readOnly ? 'Event' : 'Edit event') : 'New event'}</Text>
        {!readOnly && (
          <TouchableOpacity onPress={save} disabled={busy} style={s.hBtn} accessibilityRole="button" accessibilityLabel="Save event">
            {busy ? <ActivityIndicator color={colors.headerText} /> : <Text style={s.save}>Save</Text>}
          </TouchableOpacity>
        )}
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
        <TextInput style={s.titleInput} value={title} onChangeText={setTitle} placeholder="Title" placeholderTextColor={colors.textTertiary} editable={!readOnly} maxLength={200} />
        {readOnly && <Text style={s.hint}>{ev.scope === 'GOOGLE' ? 'From your Google Calendar. Change it in Google Calendar and it updates here.' : `Created by ${ev.creatorName}. Only they or a family admin can change it.`}</Text>}

        {!isGoogle && (<>
        <Text style={s.label}>Calendar</Text>
        <View style={s.row}>
          {[['FAMILY', 'Family'], ['PRIVATE', 'Just me']].map(([v, l]) => (
            <TouchableOpacity key={v} disabled={readOnly} style={[s.pill, scope === v && s.pillOn]} onPress={() => setScope(v)}><Text style={[s.pillText, scope === v && s.pillTextOn]}>{l}</Text></TouchableOpacity>
          ))}
        </View>
        </>)}

        <View style={[s.row, { justifyContent: 'space-between', marginTop: 18 }]}>
          <Text style={s.rowText}>All day</Text>
          <Switch value={allDay} onValueChange={setAllDay} disabled={readOnly} trackColor={{ true: colors.primary }} />
        </View>
        <TouchableOpacity disabled={readOnly} style={s.field} onPress={() => setPicker('start')} accessibilityLabel="Starts"><Text style={s.fieldLabel}>Starts</Text><Text style={s.fieldValue}>{whenLabel(start, allDay)}</Text></TouchableOpacity>
        <TouchableOpacity disabled={readOnly} style={s.field} onPress={() => setPicker('end')} accessibilityLabel="Ends"><Text style={s.fieldLabel}>Ends</Text><Text style={s.fieldValue}>{whenLabel(end, allDay)}</Text></TouchableOpacity>

        {!isGoogle && (<>
        <Text style={s.label}>Repeat</Text>
        <View style={s.wrap}>{REPEATS.map(([v, l]) => (
          <TouchableOpacity key={v} disabled={readOnly} style={[s.pill, repeat === v && s.pillOn]} onPress={() => setRepeat(v)}><Text style={[s.pillText, repeat === v && s.pillTextOn]}>{l}</Text></TouchableOpacity>
        ))}</View>

        <Text style={s.label}>Reminder</Text>
        <View style={s.wrap}>{REMINDERS.map(([v, l]) => (
          <TouchableOpacity key={String(v)} disabled={readOnly} style={[s.pill, remind === v && s.pillOn]} onPress={() => setRemind(v)}><Text style={[s.pillText, remind === v && s.pillTextOn]}>{l}</Text></TouchableOpacity>
        ))}</View>
        {remind !== null && <Text style={s.hint}>Everyone this event is shared with gets a notification at that time.</Text>}
        </>)}

        <Text style={s.label}>Notes</Text>
        <TextInput style={[s.titleInput, { minHeight: 90, textAlignVertical: 'top', fontSize: 16 }]} value={notes} onChangeText={setNotes} placeholder="Notes (optional)" placeholderTextColor={colors.textTertiary} multiline editable={!readOnly} maxLength={4000} />

        {ev && !readOnly && (
          <TouchableOpacity style={s.delete} onPress={remove} accessibilityRole="button" accessibilityLabel="Delete event"><Text style={s.deleteText}>Delete event</Text></TouchableOpacity>
        )}
      </ScrollView>

      <WhenPicker visible={picker === 'start'} value={start} dateOnly={allDay} title="Starts" onClose={() => setPicker(null)} onConfirm={(d) => { setStartKeepLength(d); setPicker(null); }} />
      <WhenPicker visible={picker === 'end'} value={end} dateOnly={allDay} title="Ends" onClose={() => setPicker(null)} onConfirm={(d) => { setEnd(d < start ? start : d); setPicker(null); }} />
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.headerBg, paddingHorizontal: 8, height: 56 },
  hBtn: { minWidth: 48, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, color: c.headerText, fontSize: 19, fontWeight: '700', marginLeft: 6 },
  save: { color: c.headerText, fontSize: 16, fontWeight: '700' },
  titleInput: { backgroundColor: c.surface, color: c.text, borderRadius: 12, padding: 14, fontSize: 20, borderWidth: 1, borderColor: c.border },
  label: { color: c.textSecondary, fontSize: 13, fontWeight: '700', marginTop: 20, marginBottom: 8, textTransform: 'uppercase' },
  hint: { color: c.textSecondary, fontSize: 13, marginTop: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  rowText: { color: c.text, fontSize: 16 },
  pill: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 18, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border },
  pillOn: { backgroundColor: c.primary, borderColor: c.primary },
  pillText: { color: c.text, fontSize: 14 }, pillTextOn: { color: c.background, fontWeight: '700' },
  field: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: c.surface, borderRadius: 12, padding: 14, marginTop: 10, borderWidth: 1, borderColor: c.border },
  fieldLabel: { color: c.textSecondary, fontSize: 15 }, fieldValue: { color: c.text, fontSize: 15, fontWeight: '600' },
  delete: { marginTop: 30, alignItems: 'center', padding: 14 },
  deleteText: { color: c.error, fontSize: 16, fontWeight: '700' },
});
