import React, { useState, useEffect } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ScrollView, Alert, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import WhenPicker, { whenLabel } from '../../components/planner/WhenPicker';
import { taskLists, taskSave } from '../../api/chat.api';
import { searchUsers } from '../../api/user.api';
import { logError } from '../../utils/logger';

const REPEATS = [['NONE', 'Never'], ['DAILY', 'Daily'], ['WEEKLY', 'Weekly'], ['MONTHLY', 'Monthly']];

// Make a task from a chat message, choosing the list, who it is for, the due day and repeat. route.params: { prefillTitle }
export default function TaskAddScreen({ navigation, route }) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const s = styles(colors);
  const [title, setTitle] = useState(route.params?.prefillTitle || '');
  const [lists, setLists] = useState(null);
  const [listId, setListId] = useState(null);
  const [people, setPeople] = useState([{ id: user.id, name: 'Me' }]);
  const [assignee, setAssignee] = useState(null);
  const [due, setDue] = useState(null);
  const [picking, setPicking] = useState(false);
  const [repeat, setRepeat] = useState('NONE');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    taskLists().then((l) => { const a = Array.isArray(l) ? l : []; setLists(a); const mine = a.find((x) => x.scope === 'PRIVATE') || a[0]; if (mine) setListId(mine.id); }).catch(() => setLists([]));
    searchUsers('').then((u) => setPeople([{ id: user.id, name: 'Me' }, ...(Array.isArray(u) ? u.filter((x) => x.id !== user.id) : [])])).catch(() => {});
  }, [user.id]);

  const save = async () => {
    if (!title.trim()) { Alert.alert('Give the task a title'); return; }
    if (!listId) { Alert.alert('Pick a list', 'Create a task list in the Planner tab first.'); return; }
    setBusy(true);
    try { await taskSave({ listId, title: title.trim(), dueAt: due, allDay: true, assigneeId: assignee, repeat }); navigation.goBack(); }
    catch (e) { logError('screens/planner/TaskAddScreen.js', e); Alert.alert('Couldn’t save', e.message || 'Try again.'); setBusy(false); }
  };
  const chosen = (lists || []).find((l) => l.id === listId);

  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={s.hBtn} accessibilityLabel="Back"><Ionicons name="arrow-back" size={22} color={colors.headerText} /></TouchableOpacity>
        <Text style={s.title}>New task</Text>
        <TouchableOpacity onPress={save} disabled={busy} style={s.hBtn} accessibilityRole="button" accessibilityLabel="Save task">
          {busy ? <ActivityIndicator color={colors.headerText} /> : <Text style={s.save}>Save</Text>}
        </TouchableOpacity>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
        <TextInput style={s.titleInput} value={title} onChangeText={setTitle} placeholder="Task" placeholderTextColor={colors.textTertiary} maxLength={300} />

        <Text style={s.label}>List</Text>
        {lists === null ? <ActivityIndicator color={colors.primary} /> : lists.length === 0 ? <Text style={s.hint}>No task lists yet. Create one in the Planner tab first.</Text> : (
          <View style={s.wrap}>{lists.map((l) => (
            <TouchableOpacity key={l.id} style={[s.pill, listId === l.id && s.pillOn]} onPress={() => setListId(l.id)}>
              <Text style={[s.pillText, listId === l.id && s.pillTextOn]}>{l.name}{l.scope === 'PRIVATE' ? ' · just me' : ' · family'}</Text>
            </TouchableOpacity>
          ))}</View>
        )}
        {chosen && <Text style={s.hint}>{chosen.scope === 'PRIVATE' ? 'Only you can see this task.' : 'Everyone in the family can see this task.'}</Text>}

        <Text style={s.label}>Assign to</Text>
        <View style={s.wrap}>
          {[{ id: null, name: 'Nobody' }, ...people].map((p) => (
            <TouchableOpacity key={String(p.id)} style={[s.pill, assignee === p.id && s.pillOn]} onPress={() => setAssignee(p.id)}><Text style={[s.pillText, assignee === p.id && s.pillTextOn]}>{p.name}</Text></TouchableOpacity>
          ))}
        </View>

        <Text style={s.label}>Due</Text>
        <TouchableOpacity style={s.field} onPress={() => setPicking(true)} accessibilityLabel="Due date"><Text style={s.fieldValue}>{due ? whenLabel(due, true) : 'No date'}</Text></TouchableOpacity>

        <Text style={s.label}>Repeat</Text>
        <View style={s.wrap}>{REPEATS.map(([v, l]) => (
          <TouchableOpacity key={v} style={[s.pill, repeat === v && s.pillOn]} onPress={() => setRepeat(v)}><Text style={[s.pillText, repeat === v && s.pillTextOn]}>{l}</Text></TouchableOpacity>
        ))}</View>
      </ScrollView>
      <WhenPicker visible={picking} value={due || new Date()} dateOnly allowClear title="Due" onClose={() => setPicking(false)} onConfirm={(d) => { setDue(d); setPicking(false); }} />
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
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 18, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border },
  pillOn: { backgroundColor: c.primary, borderColor: c.primary },
  pillText: { color: c.text, fontSize: 14 }, pillTextOn: { color: c.background, fontWeight: '700' },
  field: { backgroundColor: c.surface, borderRadius: 12, padding: 14, borderWidth: 1, borderColor: c.border },
  fieldValue: { color: c.text, fontSize: 15, fontWeight: '600' },
});
