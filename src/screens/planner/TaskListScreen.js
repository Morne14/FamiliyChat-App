import React, { useCallback, useState, useEffect } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, FlatList, Modal, Alert, ScrollView, RefreshControl } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import WhenPicker, { whenLabel, startOfDay } from '../../components/planner/WhenPicker';
import { getTasks, taskSave, taskSetDone, taskDelete, myTasks, taskListDelete } from '../../api/chat.api';
import { searchUsers } from '../../api/user.api';
import { logError } from '../../utils/logger';

const REPEATS = [['NONE', 'Never'], ['DAILY', 'Daily'], ['WEEKLY', 'Weekly'], ['MONTHLY', 'Monthly'], ['YEARLY', 'Yearly']];

// route.params: { listId, name, canEdit } or { mine: true } for "My tasks"
export default function TaskListScreen({ navigation, route }) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const s = styles(colors);
  const { listId, name, canEdit, mine } = route.params || {};
  const [tasks, setTasks] = useState([]);
  const [showDone, setShowDone] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [people, setPeople] = useState([]);
  const [text, setText] = useState('');
  const [edit, setEdit] = useState(null); // task being edited

  const load = useCallback(async () => {
    try { setTasks(mine ? await myTasks() : await getTasks(listId, showDone)); }
    catch (e) { logError('screens/planner/TaskListScreen.js', e); Alert.alert('Couldn’t load tasks', e.message || 'Try again.'); }
  }, [listId, mine, showDone]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => { searchUsers('').then((u) => setPeople([{ id: user.id, name: 'Me' }, ...(Array.isArray(u) ? u : [])])).catch(() => setPeople([{ id: user.id, name: 'Me' }])); }, [user.id]);

  const add = async () => {
    const t = text.trim(); if (!t || mine) return;
    setText('');
    try { await taskSave({ listId, title: t }); load(); } catch (e) { setText(t); Alert.alert('Couldn’t add', e.message || 'Try again.'); }
  };
  const toggle = async (t) => {
    setTasks((cur) => cur.map((x) => (x.id === t.id ? { ...x, doneAt: t.doneAt ? null : new Date().toISOString() } : x)));
    try { await taskSetDone(t.id, !t.doneAt); setTimeout(load, 350); } catch (e) { Alert.alert('Couldn’t update', e.message); load(); }
  };
  const saveEdit = async () => {
    try { await taskSave({ id: edit.id, listId: edit.listId, title: edit.title.trim() || 'Task', notes: edit.notes, dueAt: edit.dueAt ? new Date(edit.dueAt) : null, allDay: true, assigneeId: edit.assigneeId, repeat: edit.repeat }); setEdit(null); load(); }
    catch (e) { Alert.alert('Couldn’t save', e.message || 'Try again.'); }
  };
  const removeTask = () => Alert.alert('Delete this task?', undefined, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => { try { await taskDelete(edit.id); setEdit(null); load(); } catch (e) { Alert.alert('Couldn’t delete', e.message); } } },
  ]);
  const removeList = () => Alert.alert(`Delete "${name}"?`, 'All its tasks are deleted too.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete list', style: 'destructive', onPress: async () => { try { await taskListDelete(listId); navigation.goBack(); } catch (e) { Alert.alert('Couldn’t delete', e.message); } } },
  ]);

  const sub = (t) => [t.dueAt ? whenLabel(new Date(t.dueAt), true) : null, t.assigneeName ? `→ ${t.assigneeName}` : null, t.repeat && t.repeat !== 'NONE' ? `↻ ${t.repeat.toLowerCase()}` : null, mine ? t.listName : null].filter(Boolean).join('  ·  ');
  const overdue = (t) => t.dueAt && !t.doneAt && new Date(t.dueAt) < startOfDay(new Date());

  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={s.hBtn} accessibilityLabel="Back"><Ionicons name="arrow-back" size={22} color={colors.headerText} /></TouchableOpacity>
        <Text style={s.title} numberOfLines={1}>{mine ? 'My tasks' : name}</Text>
        {!mine && <TouchableOpacity onPress={() => setShowDone((v) => !v)} style={s.hBtn} accessibilityLabel="Show completed"><Ionicons name={showDone ? 'checkmark-done-circle' : 'checkmark-done-circle-outline'} size={24} color={colors.headerText} /></TouchableOpacity>}
        {!mine && canEdit && <TouchableOpacity onPress={removeList} style={s.hBtn} accessibilityLabel="Delete list"><Ionicons name="trash-outline" size={22} color={colors.headerText} /></TouchableOpacity>}
      </View>

      {!mine && (
        <View style={s.addRow}>
          <TextInput style={s.addInput} value={text} onChangeText={setText} placeholder="Add a task" placeholderTextColor={colors.textTertiary} onSubmitEditing={add} returnKeyType="done" maxLength={300} />
          <TouchableOpacity onPress={add} disabled={!text.trim()} style={[s.addBtn, !text.trim() && { opacity: 0.4 }]} accessibilityRole="button" accessibilityLabel="Add task"><Ionicons name="add" size={26} color={colors.background} /></TouchableOpacity>
        </View>
      )}

      <FlatList
        data={tasks}
        keyExtractor={(t) => t.id}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
        ListEmptyComponent={<Text style={s.empty}>{mine ? 'Nothing is assigned to you.' : 'No tasks yet. Add one above.'}</Text>}
        renderItem={({ item }) => (
          <TouchableOpacity style={s.row} onPress={() => setEdit({ ...item })} activeOpacity={0.7} accessibilityLabel={`Task ${item.title}`}>
            <TouchableOpacity onPress={() => toggle(item)} style={s.check} accessibilityRole="checkbox" accessibilityLabel={`Tick ${item.title}`} accessibilityState={{ checked: !!item.doneAt }}>
              <Ionicons name={item.doneAt ? 'checkbox' : 'square-outline'} size={26} color={item.doneAt ? colors.primary : colors.textTertiary} />
            </TouchableOpacity>
            <View style={{ flex: 1 }}>
              <Text style={[s.taskTitle, item.doneAt && s.done]}>{item.title}</Text>
              {!!sub(item) && <Text style={[s.sub, overdue(item) && { color: colors.error }]}>{sub(item)}</Text>}
            </View>
          </TouchableOpacity>
        )}
      />

      <Modal visible={!!edit} transparent animationType="slide" onRequestClose={() => setEdit(null)}>
        <View style={s.backdrop}><ScrollView style={s.sheet} contentContainerStyle={{ padding: 18, paddingBottom: 30 }} keyboardShouldPersistTaps="handled">
          <Text style={s.sheetTitle}>Task</Text>
          <TextInput style={s.input} value={edit?.title || ''} onChangeText={(v) => setEdit((e) => ({ ...e, title: v }))} placeholderTextColor={colors.textTertiary} maxLength={300} />
          <TextInput style={[s.input, { minHeight: 70, textAlignVertical: 'top', marginTop: 10 }]} value={edit?.notes || ''} onChangeText={(v) => setEdit((e) => ({ ...e, notes: v }))} placeholder="Notes (optional)" placeholderTextColor={colors.textTertiary} multiline />
          <Text style={s.label}>Due</Text>
          <TouchableOpacity style={s.field} onPress={() => setEdit((e) => ({ ...e, picking: true }))} accessibilityLabel="Due date"><Text style={s.fieldValue}>{edit?.dueAt ? whenLabel(new Date(edit.dueAt), true) : 'No date'}</Text></TouchableOpacity>
          <Text style={s.label}>Assigned to</Text>
          <View style={s.wrap}>
            <TouchableOpacity style={[s.pill, !edit?.assigneeId && s.pillOn]} onPress={() => setEdit((e) => ({ ...e, assigneeId: null }))}><Text style={[s.pillText, !edit?.assigneeId && s.pillTextOn]}>Nobody</Text></TouchableOpacity>
            {people.map((p) => (
              <TouchableOpacity key={p.id} style={[s.pill, edit?.assigneeId === p.id && s.pillOn]} onPress={() => setEdit((e) => ({ ...e, assigneeId: p.id }))}><Text style={[s.pillText, edit?.assigneeId === p.id && s.pillTextOn]}>{p.name}</Text></TouchableOpacity>
            ))}
          </View>
          <Text style={s.label}>Repeat</Text>
          <View style={s.wrap}>{REPEATS.map(([v, l]) => (
            <TouchableOpacity key={v} style={[s.pill, (edit?.repeat || 'NONE') === v && s.pillOn]} onPress={() => setEdit((e) => ({ ...e, repeat: v }))}><Text style={[s.pillText, (edit?.repeat || 'NONE') === v && s.pillTextOn]}>{l}</Text></TouchableOpacity>
          ))}</View>
          <View style={s.sheetButtons}>
            <TouchableOpacity onPress={removeTask}><Text style={{ color: colors.error, fontWeight: '700', fontSize: 16 }}>Delete</Text></TouchableOpacity>
            <View style={{ flexDirection: 'row', gap: 22 }}>
              <TouchableOpacity onPress={() => setEdit(null)}><Text style={{ color: colors.textSecondary, fontSize: 16 }}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity onPress={saveEdit} accessibilityRole="button" accessibilityLabel="Save task"><Text style={{ color: colors.primary, fontWeight: '700', fontSize: 16 }}>Save</Text></TouchableOpacity>
            </View>
          </View>
        </ScrollView></View>
        <WhenPicker visible={!!edit?.picking} value={edit?.dueAt ? new Date(edit.dueAt) : new Date()} dateOnly allowClear title="Due" onClose={() => setEdit((e) => ({ ...e, picking: false }))}
          onConfirm={(d) => setEdit((e) => ({ ...e, picking: false, dueAt: d ? d.toISOString() : null }))} />
      </Modal>
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.headerBg, paddingHorizontal: 8, height: 56 },
  hBtn: { minWidth: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, color: c.headerText, fontSize: 19, fontWeight: '700', marginLeft: 6 },
  addRow: { flexDirection: 'row', padding: 12, gap: 10 },
  addInput: { flex: 1, backgroundColor: c.surface, color: c.text, borderRadius: 24, paddingHorizontal: 16, paddingVertical: 10, fontSize: 16, borderWidth: 1, borderColor: c.border },
  addBtn: { width: 46, height: 46, borderRadius: 23, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
  check: { paddingRight: 12, paddingVertical: 4 },
  taskTitle: { color: c.text, fontSize: 17 }, done: { textDecorationLine: 'line-through', color: c.textTertiary },
  sub: { color: c.textSecondary, fontSize: 13, marginTop: 2 },
  empty: { color: c.textSecondary, textAlign: 'center', marginTop: 50, fontSize: 15 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '85%' },
  sheetTitle: { color: c.text, fontSize: 18, fontWeight: '700', marginBottom: 10 },
  input: { backgroundColor: c.background, color: c.text, borderRadius: 12, padding: 12, fontSize: 16, borderWidth: 1, borderColor: c.border },
  label: { color: c.textSecondary, fontSize: 13, fontWeight: '700', marginTop: 16, marginBottom: 8, textTransform: 'uppercase' },
  field: { backgroundColor: c.background, borderRadius: 12, padding: 13, borderWidth: 1, borderColor: c.border },
  fieldValue: { color: c.text, fontSize: 15, fontWeight: '600' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, backgroundColor: c.background, borderWidth: 1, borderColor: c.border },
  pillOn: { backgroundColor: c.primary, borderColor: c.primary }, pillText: { color: c.text, fontSize: 14 }, pillTextOn: { color: c.background, fontWeight: '700' },
  sheetButtons: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 26 },
});
