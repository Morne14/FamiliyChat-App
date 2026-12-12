import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../contexts/ThemeContext';
import TaskBoard from '../../components/planner/TaskBoard';
import { taskListDelete } from '../../api/chat.api';

// One task list (or "My tasks"), shown with the same Today-style board as the Planner.
// route.params: { listId, name, canEdit } or { mine: true }
export default function TaskListScreen({ navigation, route }) {
  const { colors } = useTheme();
  const s = styles(colors);
  const { listId, name, canEdit, mine } = route.params || {};
  const removeList = () => Alert.alert(`Delete "${name}"?`, 'All its tasks are deleted too. This can’t be undone.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete list', style: 'destructive', onPress: async () => { try { await taskListDelete(listId); navigation.goBack(); } catch (e) { Alert.alert('Couldn’t delete', e.message); } } },
  ]);
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={s.hBtn} accessibilityLabel="Back"><Ionicons name="arrow-back" size={22} color={colors.headerText} /></TouchableOpacity>
        <Text style={s.title} numberOfLines={1}>{mine ? 'My tasks' : name}</Text>
        {!mine && canEdit && <TouchableOpacity onPress={removeList} style={s.hBtn} accessibilityLabel="Delete list"><Ionicons name="trash-outline" size={22} color={colors.headerText} /></TouchableOpacity>}
      </View>
      <TaskBoard view={mine ? 'mine' : 'list'} listId={mine ? null : listId} showViews={false} />
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.headerBg, paddingHorizontal: 8, paddingVertical: 10 },
  hBtn: { padding: 8 },
  title: { flex: 1, color: c.headerText, fontSize: 18, fontWeight: '700', marginLeft: 4 },
});
