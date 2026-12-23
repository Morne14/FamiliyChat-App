import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ScrollView, Alert, ActivityIndicator, Switch, KeyboardAvoidingView, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import WhenPicker, { whenLabel } from './WhenPicker';
import { taskUpsert, taskDelete, taskNudge } from '../../api/chat.api';
import { syncTaskReminders } from '../../utils/taskReminders';
import { remindLabel, PRIORITY } from '../../utils/taskParse';
import { logError } from '../../utils/logger';

// Every task field in one place: title, notes, when (day + optional time), reminders, repeat, priority, who, list, checklist.
// Used for new tasks (from the + button, quick-add "more", or a chat message) and for editing.
// props: task (null = new; may hold prefilled values), lists, people [{id,name}], onClose(), onSaved(task), onDeleted()
const REPEATS = [['NONE', 'Never'], ['DAILY', 'Daily'], ['WEEKDAYS', 'Weekdays'], ['WEEKLY', 'Weekly'], ['MONTHLY', 'Monthly'], ['YEARLY', 'Yearly']];
const REMIND_OPTS = [0, 10, 30, 60, 120, 1440, 2880, 10080];
const PCOLOR = [null, '#3B82F6', '#F59E0B', '#EF4444'];

export default function TaskSheet({ task, lists = [], people = [], onClose, onSaved, onDeleted }) {
  const { colors } = useTheme();
  const s = styles(colors);
  const isNew = !task?.id;
  const [t, setT] = useState(() => ({
    title: '', notes: '', dueAt: null, allDay: true, remindMin: [], repeat: 'NONE', repeatEvery: 1, repeatFromDone: false,
    priority: 0, assigneeId: null, checklist: [], listId: null, ...(task || {}),
  }));
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [newItem, setNewItem] = useState('');
  useEffect(() => {
    // a new task may arrive with a list that has since been deleted: fall back to a real one
    if (lists.length && (!t.listId || (isNew && !lists.some((l) => l.id === t.listId)))) setT((x) => ({ ...x, listId: (lists.find((l) => l.scope === 'PRIVATE') || lists[0]).id }));
  }, [lists]); // eslint-disable-line

  const set = (k, v) => setT((x) => ({ ...x, [k]: v }));
  const hasTime = !!t.dueAt && !t.allDay;
  const toggleRemind = (m) => set('remindMin', t.remindMin.includes(m) ? t.remindMin.filter((x) => x !== m) : [...t.remindMin, m].sort((a, b) => a - b).slice(0, 5));

  const save = async () => {
    if (!t.title.trim()) { Alert.alert('Give the task a title'); return; }
    setBusy(true);
    try {
      const saved = await taskUpsert({
        id: task?.id, listId: t.listId, title: t.title.trim(), notes: t.notes || null, dueAt: t.dueAt, allDay: t.allDay,
        remindMin: t.dueAt ? t.remindMin : [], repeat: t.dueAt ? t.repeat : 'NONE', repeatEvery: t.repeatEvery || 1, repeatFromDone: !!t.repeatFromDone,
        priority: t.priority, assigneeId: t.assigneeId || null, checklist: t.checklist, sourceMessageId: t.sourceMessageId || undefined,
      });
      syncTaskReminders();
      onSaved?.(saved);
    } catch (e) { logError('TaskSheet', e); Alert.alert('Could not save', e.message); setBusy(false); }
  };
  const del = () => Alert.alert('Delete this task?', t.title, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => { try { await taskDelete(task.id); syncTaskReminders(); onDeleted?.(); } catch (e) { Alert.alert('Could not delete', e.message); } } },
  ]);

  return (
    <KeyboardAvoidingView style={s.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={s.head}>
        <TouchableOpacity onPress={onClose} hitSlop={10}><Text style={s.cancel}>Cancel</Text></TouchableOpacity>
        <Text style={s.headTitle}>{isNew ? 'New task' : 'Task'}</Text>
        <TouchableOpacity onPress={save} disabled={busy} style={s.saveBtn}>{busy ? <ActivityIndicator color="#fff" /> : <Text style={s.saveText}>Save</Text>}</TouchableOpacity>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 6, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        <TextInput style={s.title} value={t.title} onChangeText={(v) => set('title', v)} placeholder="What needs doing?" placeholderTextColor={colors.textTertiary}
          maxLength={300} autoFocus={isNew && !t.title} multiline />
        <TextInput style={s.notes} value={t.notes || ''} onChangeText={(v) => set('notes', v)} placeholder="Notes, links, details…" placeholderTextColor={colors.textTertiary} multiline maxLength={4000} />

        <Text style={s.label}>When</Text>
        <View style={s.row}>
          <TouchableOpacity style={[s.field, { flex: 1 }]} onPress={() => setPicking(true)}>
            <Ionicons name="calendar-outline" size={18} color={t.dueAt ? colors.primary : colors.textTertiary} />
            <Text style={s.fieldText}>{t.dueAt ? whenLabel(new Date(t.dueAt), t.allDay) : 'No date'}</Text>
          </TouchableOpacity>
          {!!t.dueAt && <TouchableOpacity onPress={() => setT((x) => ({ ...x, dueAt: null, remindMin: [], repeat: 'NONE' }))} hitSlop={8}><Ionicons name="close-circle" size={22} color={colors.textTertiary} /></TouchableOpacity>}
        </View>
        <View style={s.quick}>
          {[['Today', 0], ['Tomorrow', 1], ['Next week', 7]].map(([l, n]) => (
            <TouchableOpacity key={l} style={s.chip} onPress={() => { const d = new Date(); d.setDate(d.getDate() + n); if (t.dueAt && !t.allDay) { const o = new Date(t.dueAt); d.setHours(o.getHours(), o.getMinutes(), 0, 0); } else d.setHours(0, 0, 0, 0); set('dueAt', d); }}>
              <Text style={s.chipText}>{l}</Text>
            </TouchableOpacity>
          ))}
        </View>
        {!!t.dueAt && (
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            <Text style={s.fieldText}>Set a time</Text>
            <Switch value={hasTime} onValueChange={(on) => {
              const d = new Date(t.dueAt);
              if (on) { d.setHours(9, 0, 0, 0); setT((x) => ({ ...x, dueAt: d, allDay: false, remindMin: x.remindMin.length ? x.remindMin : [0] })); setPicking(true); }
              else { d.setHours(0, 0, 0, 0); setT((x) => ({ ...x, dueAt: d, allDay: true })); }
            }} />
          </View>
        )}

        {!!t.dueAt && (<>
          <Text style={s.label}>Remind me {t.allDay ? '(counted from 9am that day)' : ''}</Text>
          <View style={s.quick}>
            {REMIND_OPTS.map((m) => (
              <TouchableOpacity key={m} style={[s.chip, t.remindMin.includes(m) && s.chipOn]} onPress={() => toggleRemind(m)}>
                <Text style={[s.chipText, t.remindMin.includes(m) && s.chipTextOn]}>{m === 0 ? (t.allDay ? '9am on the day' : 'At the time') : remindLabel(m)}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={s.label}>Repeat</Text>
          <View style={s.quick}>
            {REPEATS.map(([v, l]) => (
              <TouchableOpacity key={v} style={[s.chip, t.repeat === v && s.chipOn]} onPress={() => set('repeat', v)}><Text style={[s.chipText, t.repeat === v && s.chipTextOn]}>{l}</Text></TouchableOpacity>
            ))}
          </View>
          {t.repeat !== 'NONE' && t.repeat !== 'WEEKDAYS' && (
            <View style={[s.row, { gap: 10 }]}>
              <Text style={s.fieldText}>Every</Text>
              <TouchableOpacity style={s.step} onPress={() => set('repeatEvery', Math.max(1, (t.repeatEvery || 1) - 1))}><Ionicons name="remove" size={18} color={colors.text} /></TouchableOpacity>
              <Text style={[s.fieldText, { fontWeight: '700' }]}>{t.repeatEvery || 1}</Text>
              <TouchableOpacity style={s.step} onPress={() => set('repeatEvery', Math.min(365, (t.repeatEvery || 1) + 1))}><Ionicons name="add" size={18} color={colors.text} /></TouchableOpacity>
              <Text style={s.fieldText}>{{ DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' }[t.repeat]}{(t.repeatEvery || 1) > 1 ? 's' : ''}</Text>
            </View>
          )}
          {t.repeat !== 'NONE' && (
            <View style={[s.row, { justifyContent: 'space-between' }]}>
              <Text style={[s.fieldText, { flex: 1 }]}>Count from when I finish it{'\n'}<Text style={s.hint}>e.g. haircut: a month after the last one</Text></Text>
              <Switch value={!!t.repeatFromDone} onValueChange={(v) => set('repeatFromDone', v)} />
            </View>
          )}
        </>)}

        <Text style={s.label}>Priority</Text>
        <View style={s.quick}>
          {[0, 1, 2, 3].map((p) => (
            <TouchableOpacity key={p} style={[s.chip, t.priority === p && { backgroundColor: PCOLOR[p] || colors.primary, borderColor: PCOLOR[p] || colors.primary }]} onPress={() => set('priority', p)}>
              <Text style={[s.chipText, t.priority === p && s.chipTextOn]}>{p ? `${'!'.repeat(p)} ${PRIORITY[p]}` : 'None'}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={s.label}>Who’s doing it</Text>
        <View style={s.quick}>
          {[{ id: null, name: 'Nobody' }, ...people].map((p) => (
            <TouchableOpacity key={String(p.id)} style={[s.chip, (t.assigneeId || null) === p.id && s.chipOn]} onPress={() => set('assigneeId', p.id)}>
              <Text style={[s.chipText, (t.assigneeId || null) === p.id && s.chipTextOn]}>{p.name}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={s.label}>List</Text>
        <View style={s.quick}>
          {lists.map((l) => (
            <TouchableOpacity key={l.id} style={[s.chip, t.listId === l.id && s.chipOn]} onPress={() => set('listId', l.id)}>
              <Text style={[s.chipText, t.listId === l.id && s.chipTextOn]}>{l.scope === 'PRIVATE' ? '🔒 ' : ''}{l.name}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={s.label}>Checklist {t.checklist.length ? `(${t.checklist.filter((c) => c.done).length}/${t.checklist.length})` : ''}</Text>
        {t.checklist.map((c, i) => (
          <View key={i} style={s.row}>
            <TouchableOpacity onPress={() => set('checklist', t.checklist.map((x, j) => (j === i ? { ...x, done: !x.done } : x)))}>
              <Ionicons name={c.done ? 'checkbox' : 'square-outline'} size={22} color={c.done ? colors.primary : colors.textTertiary} />
            </TouchableOpacity>
            <TextInput style={[s.itemInput, c.done && { color: colors.textTertiary, textDecorationLine: 'line-through' }]} value={c.text}
              onChangeText={(v) => set('checklist', t.checklist.map((x, j) => (j === i ? { ...x, text: v } : x)))} />
            <TouchableOpacity onPress={() => set('checklist', t.checklist.filter((_, j) => j !== i))} hitSlop={8}><Ionicons name="close" size={18} color={colors.textTertiary} /></TouchableOpacity>
          </View>
        ))}
        <View style={s.row}>
          <Ionicons name="add" size={22} color={colors.primary} />
          <TextInput style={s.itemInput} value={newItem} onChangeText={setNewItem} placeholder="Add a step" placeholderTextColor={colors.textTertiary} returnKeyType="done" blurOnSubmit={false}
            onSubmitEditing={() => { if (newItem.trim() && t.checklist.length < 50) { set('checklist', [...t.checklist, { text: newItem.trim(), done: false }]); setNewItem(''); } }} />
        </View>

        {!isNew && (
          <>
            {task.assigneeId && people.some((p) => p.id === task.assigneeId && p.name !== 'Me') && !task.doneAt && (
              <TouchableOpacity style={s.nudge} onPress={async () => {
                try { await taskNudge(task.id); Alert.alert('Sent', `Jarvis reminded ${task.assigneeName || 'them'}.`); } catch (e) { Alert.alert('Not sent', e.message); }
              }}><Ionicons name="hand-left-outline" size={18} color="#fff" /><Text style={{ color: '#fff', fontWeight: '700' }}>Remind {task.assigneeName || 'them'}</Text></TouchableOpacity>
            )}
            {task.creatorName ? <Text style={s.hint}>Added by {task.creatorName}{task.doneAt ? ` · done by ${task.doneByName || '?'}` : ''}</Text> : null}
            <TouchableOpacity style={s.delete} onPress={del}><Ionicons name="trash-outline" size={18} color={colors.error} /><Text style={{ color: colors.error, fontWeight: '600' }}>Delete task</Text></TouchableOpacity>
          </>
        )}
      </ScrollView>
      <WhenPicker visible={picking} value={t.dueAt ? new Date(t.dueAt) : new Date()} dateOnly={!hasTime} allowClear title={hasTime ? 'Day and time' : 'Day'}
        onClose={() => setPicking(false)}
        onConfirm={(d) => { setPicking(false); if (!d) setT((x) => ({ ...x, dueAt: null, remindMin: [], repeat: 'NONE' })); else set('dueAt', d); }} />
    </KeyboardAvoidingView>
  );
}

const styles = (c) => StyleSheet.create({
  root: { flex: 1, backgroundColor: c.background },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
  cancel: { color: c.textSecondary, fontSize: 16 },
  headTitle: { color: c.text, fontSize: 17, fontWeight: '700' },
  saveBtn: { backgroundColor: c.primary, borderRadius: 18, paddingHorizontal: 18, paddingVertical: 7, minWidth: 64, alignItems: 'center' },
  saveText: { color: c.background, fontWeight: '700', fontSize: 15 },
  title: { color: c.text, fontSize: 20, fontWeight: '600', paddingVertical: 6 },
  notes: { color: c.text, fontSize: 15, backgroundColor: c.surface, borderRadius: 10, padding: 10, minHeight: 60, textAlignVertical: 'top' },
  label: { color: c.textSecondary, fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  field: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.surface, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11 },
  fieldText: { color: c.text, fontSize: 15 },
  hint: { color: c.textTertiary, fontSize: 12 },
  quick: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingVertical: 4 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: c.border },
  chipOn: { backgroundColor: c.primary, borderColor: c.primary },
  chipText: { color: c.text, fontSize: 13, fontWeight: '600' },
  chipTextOn: { color: c.background },
  step: { width: 32, height: 32, borderRadius: 16, backgroundColor: c.surface, alignItems: 'center', justifyContent: 'center' },
  itemInput: { flex: 1, color: c.text, fontSize: 15, paddingVertical: 6 },
  nudge: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.primary, alignSelf: 'flex-start', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 9, marginTop: 18 },
  delete: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 24, alignSelf: 'flex-start' },
});
