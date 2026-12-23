import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, SectionList, ActivityIndicator, Modal, RefreshControl, ScrollView, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Swipeable } from 'react-native-gesture-handler';
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import TaskSheet from './TaskSheet';
import { clock, dayLabel } from './WhenPicker';
import { tasksView, taskSetDone, taskUpsert, taskCheck, taskLists, tasksClearOverdue } from '../../api/chat.api';
import { searchUsers } from '../../api/user.api';
import { parseTask } from '../../utils/taskParse';
import { syncTaskReminders } from '../../utils/taskReminders';
import { logError } from '../../utils/logger';

// The task home: type one line to add ("Pay hydro fri 9am !high @Chanel"), see what's Overdue / Today / Tomorrow / This week /
// Later / Someday, tick things off (with undo), tap a task for every detail.
// props: view ('mine' | 'all' | 'list' | 'done'), listId (for 'list'), showViews (pills to switch view), header (element above)
const SECTIONS = [['overdue', 'Overdue'], ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['week', 'Next 7 days'], ['later', 'Later'], ['someday', 'No date']];
const PCOLOR = [null, '#3B82F6', '#F59E0B', '#EF4444'];

export default function TaskBoard({ view: initialView = 'mine', listId: initialList = null, showViews = true, header = null }) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const s = styles(colors);
  const [view, setView] = useState(initialView);
  const [listId, setListId] = useState(initialList);
  const [data, setData] = useState(null);
  const [lists, setLists] = useState([]);
  const [people, setPeople] = useState([]);
  const [text, setText] = useState('');
  const [sheet, setSheet] = useState(null);         // task being edited, or {} for new
  const [snoozing, setSnoozing] = useState(null);   // task to move to another day
  const [collapsed, setCollapsed] = useState({ later: true });
  const [undo, setUndo] = useState(null);           // {task, timer}
  const [err, setErr] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const req = useRef(0);

  const load = useCallback(async () => {
    const id = ++req.current;
    try {
      const r = await tasksView(view, view === 'list' ? listId : null);
      if (id === req.current) { setData(r); setErr(''); }
    } catch (e) { logError('TaskBoard', e); if (id === req.current) setErr(e.message || 'Could not load tasks'); }
  }, [view, listId]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => {
    taskLists().then((l) => setLists(Array.isArray(l) ? l : [])).catch(() => {});
    searchUsers('').then((u) => setPeople([{ id: user.id, name: 'Me' }, ...(Array.isArray(u) ? u.filter((x) => x.id !== user.id && !x.isBot).map((x) => ({ id: x.id, name: x.name })) : [])])).catch(() => {});
  }, [user.id]);
  useEffect(() => () => undo?.timer && clearTimeout(undo.timer), [undo]);

  // live preview of what the quick-add line means
  const parsed = useMemo(() => (text.trim() ? parseTask(text, { people: people.map((p) => (p.id === user.id ? { ...p, name: user.name || 'Me' } : p)), lists, meId: user.id }) : null), [text, people, lists, user]);

  const quickAdd = async () => {
    if (!parsed?.title) return;
    const t = { ...parsed };
    if (!t.listId) t.listId = view === 'list' ? listId : undefined;
    setText('');
    try {
      try { await taskUpsert(t); }
      catch (e) {
        // the list was deleted while it was still on screen: keep the task, in the default list
        if (!t.listId || !/List not found/.test(e.message)) throw e;
        await taskUpsert({ ...t, listId: undefined });
        Alert.alert('Saved to My tasks', 'That list no longer exists.');
      }
      syncTaskReminders(); load();
    }
    catch (e) { setText(text); Alert.alert('Could not add', e.message); }
  };
  const more = () => { setSheet({ ...(parsed || {}), listId: parsed?.listId || (view === 'list' ? listId : undefined) }); setText(''); };

  const tick = async (task) => {
    const on = !task.doneAt;
    // take it off the screen at once; undo for 5 seconds
    setData((d) => d && ({ ...d, sections: Object.fromEntries(Object.entries(d.sections).map(([k, v]) => [k, v.filter((x) => x.id !== task.id)])),
      doneToday: (d.doneToday || 0) + (on ? 1 : 0) }));
    try {
      await taskSetDone(task.id, on);
      syncTaskReminders();
      if (undo?.timer) clearTimeout(undo.timer);
      setUndo({ task, on, timer: setTimeout(() => setUndo(null), 5000) });
      if (view === 'done') load();
    } catch (e) { Alert.alert('Could not update', e.message); load(); }
  };
  const doUndo = async () => {
    const u = undo; setUndo(null); if (!u) return;
    clearTimeout(u.timer);
    try { await taskSetDone(u.task.id, !u.on); syncTaskReminders(); load(); } catch (e) { Alert.alert('Could not undo', e.message); }
  };

  // snooze: move the due date, keeping the time of day (or 9am if it had none and we pick "later today")
  const snoozeTo = async (task, kind) => {
    setSnoozing(null);
    const now = new Date(); const old = task.dueAt ? new Date(task.dueAt) : null;
    let d; let allDay = task.allDay !== false && !!old;
    const atDay = (n) => { const x = new Date(); x.setDate(x.getDate() + n); if (old && !allDay) x.setHours(old.getHours(), old.getMinutes(), 0, 0); else x.setHours(0, 0, 0, 0); return x; };
    if (kind === 'hour') { d = new Date(now.getTime() + 3600000); d.setSeconds(0, 0); allDay = false; }
    else if (kind === 'evening') { d = new Date(); d.setHours(18, 0, 0, 0); if (d <= now) d.setDate(d.getDate() + 1); allDay = false; }
    else if (kind === 'tomorrow') d = atDay(1);
    else if (kind === 'weekend') { const x = new Date(); const add = ((6 - x.getDay()) + 7) % 7 || 7; d = atDay(add); }
    else if (kind === 'week') { const x = new Date(); const add = ((8 - x.getDay()) % 7) || 7; d = atDay(add); }
    else if (kind === 'none') d = null;
    if (!d && kind !== 'none') return;
    setData((dd) => dd && ({ ...dd, sections: Object.fromEntries(Object.entries(dd.sections).map(([k, v]) => [k, v.filter((x) => x.id !== task.id)])) }));
    try { await taskUpsert({ id: task.id, dueAt: d, allDay: d ? allDay : true, ...(d ? {} : { remindMin: [], repeat: 'NONE' }) }); syncTaskReminders(); load(); }
    catch (e) { Alert.alert('Could not move it', e.message); load(); }
  };
  const swipeRefs = useRef({});

  const sections = useMemo(() => {
    if (!data) return [];
    if (view === 'done') return [{ key: 'done', title: 'Done', data: data.done || [] }];
    return SECTIONS.map(([k, title]) => ({ key: k, title, count: (data.sections[k] || []).length, data: collapsed[k] ? [] : (data.sections[k] || []) }))
      .filter((x) => x.count > 0);
  }, [data, collapsed, view]);
  const total = sections.reduce((n, x) => n + (x.count ?? x.data.length), 0);

  const Row = ({ item, section }) => {
    const due = item.dueAt ? new Date(item.dueAt) : null;
    // the section already says the day for today/tomorrow; elsewhere show the day too
    const sameDaySection = section === 'today' || section === 'tomorrow';
    const timeTxt = !due ? '' : sameDaySection ? (item.allDay ? '' : clock(due)) : `${dayLabel(due)}${item.allDay ? '' : `, ${clock(due)}`}`;
    const meta = [
      timeTxt && { icon: 'time-outline', text: timeTxt, color: section === 'overdue' ? colors.error : colors.textSecondary },
      item.repeat !== 'NONE' && { icon: 'repeat', text: '' },
      item.remindMin?.length > 0 && { icon: 'notifications-outline', text: '' },
      item.checklist?.length > 0 && { icon: 'checkbox-outline', text: `${item.checklist.filter((c) => c.done).length}/${item.checklist.length}` },
      !!item.notes && { icon: 'document-text-outline', text: '' },
      view !== 'list' && { icon: item.listScope === 'PRIVATE' ? 'lock-closed-outline' : 'list-outline', text: item.listName },
      item.assigneeId && item.assigneeId !== user.id && { icon: 'person-outline', text: item.assigneeName },
    ].filter(Boolean);
    if (item.doneAt) return RowBody();
    return (
      <Swipeable
        ref={(r) => { swipeRefs.current[item.id] = r; }}
        friction={2} leftThreshold={70} rightThreshold={70} overshootLeft={false} overshootRight={false}
        renderLeftActions={() => <View style={[s.swipe, { backgroundColor: colors.primary }]}><Ionicons name="checkmark" size={24} color="#fff" /><Text style={s.swipeText}>Done</Text></View>}
        renderRightActions={() => <View style={[s.swipe, { backgroundColor: '#F59E0B', justifyContent: 'flex-end' }]}><Text style={s.swipeText}>Snooze</Text><Ionicons name="time" size={24} color="#fff" /></View>}
        onSwipeableOpen={(dir) => { swipeRefs.current[item.id]?.close(); if (dir === 'left') tick(item); else setSnoozing(item); }}
      >
        {RowBody()}
      </Swipeable>
    );
    function RowBody() { return (
      <TouchableOpacity style={s.row} onPress={() => setSheet(item)} onLongPress={() => !item.doneAt && setSnoozing(item)} activeOpacity={0.7}>
        <TouchableOpacity onPress={() => tick(item)} hitSlop={10} accessibilityLabel={item.doneAt ? 'Mark not done' : 'Mark done'}>
          <Ionicons name={item.doneAt ? 'checkmark-circle' : 'ellipse-outline'} size={26} color={item.doneAt ? colors.primary : (PCOLOR[item.priority] || colors.textTertiary)} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={[s.title, item.doneAt && s.done]} numberOfLines={2}>{item.priority ? <Text style={{ color: PCOLOR[item.priority], fontWeight: '800' }}>{'!'.repeat(item.priority)} </Text> : null}{item.title}</Text>
          {meta.length > 0 && (
            <View style={s.meta}>
              {meta.map((m, i) => (
                <View key={i} style={s.metaItem}><Ionicons name={m.icon} size={13} color={m.color || colors.textTertiary} />{!!m.text && <Text style={[s.metaText, m.color && { color: m.color }]} numberOfLines={1}>{m.text}</Text>}</View>
              ))}
            </View>
          )}
          {item.checklist?.length > 0 && item.checklist.length <= 6 && !item.doneAt && (
            <View style={{ marginTop: 4 }}>
              {item.checklist.map((c, i) => (
                <TouchableOpacity key={i} style={s.check} onPress={async () => { try { const n = await taskCheck(item.id, i, !c.done); setData((d) => ({ ...d, sections: Object.fromEntries(Object.entries(d.sections).map(([k, v]) => [k, v.map((x) => (x.id === n.id ? n : x))])) })); } catch (e) { Alert.alert('Could not update', e.message); } }}>
                  <Ionicons name={c.done ? 'checkbox' : 'square-outline'} size={16} color={c.done ? colors.primary : colors.textTertiary} />
                  <Text style={[s.checkText, c.done && s.done]} numberOfLines={1}>{c.text}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>
        {item.assigneeId && item.assigneeId !== user.id && <View style={s.avatar}><Text style={s.avatarText}>{(item.assigneeName || '?')[0]}</Text></View>}
      </TouchableOpacity>
    ); }
  };

  const VIEWS = [['mine', 'My tasks'], ['all', 'Everyone'], ['done', 'Done']];
  const cur = view === 'list' ? `list:${listId}` : view;

  return (
    <View style={{ flex: 1 }}>
      {header}
      {showViews && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.views} style={{ flexGrow: 0, flexShrink: 0 }}>
          {VIEWS.map(([k, l]) => (
            <TouchableOpacity key={k} style={[s.view, cur === k && s.viewOn]} onPress={() => { if (k.startsWith('list:')) { setView('list'); setListId(k.slice(5)); } else setView(k); setData(null); }}>
              <Text style={[s.viewText, cur === k && { color: colors.background }]}>{l}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}

      {view !== 'done' && (
        <View style={s.addWrap}>
          <View style={s.addBar}>
            <Ionicons name="add-circle" size={24} color={colors.primary} />
            <TextInput style={s.addInput} value={text} onChangeText={setText} placeholder="Add a task… try “call mom fri 6pm !high”" placeholderTextColor={colors.textTertiary}
              onSubmitEditing={quickAdd} returnKeyType="done" blurOnSubmit={false} maxLength={400} />
            {!!parsed?.title && (
              <TouchableOpacity onPress={quickAdd} hitSlop={8} accessibilityLabel="Add task" style={{ backgroundColor: colors.primary, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Ionicons name="checkmark" size={18} color={colors.background} /><Text style={{ color: colors.background, fontWeight: '700' }}>Add</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity onPress={more} hitSlop={8} accessibilityLabel="More options"><Ionicons name="options-outline" size={22} color={colors.textSecondary} /></TouchableOpacity>
          </View>
          {parsed && (
            <View style={s.preview}>
              <Text style={s.previewTitle} numberOfLines={1}>{parsed.title || '…'}</Text>
              {parsed.chips.map((c) => <View key={c.key} style={s.pChip}><Text style={s.pChipText}>{c.label}</Text></View>)}
              {!parsed.chips.length && <Text style={s.hint}>Add a day, time, !priority, @person or #list</Text>}
            </View>
          )}
        </View>
      )}

      {!data && !err ? <ActivityIndicator style={{ marginTop: 30 }} color={colors.primary} /> : (
        <SectionList
          sections={sections}
          keyExtractor={(t) => t.id}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={{ paddingBottom: 100 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
          renderSectionHeader={({ section }) => (
            <TouchableOpacity style={s.secHead} onPress={() => section.key !== 'done' && setCollapsed((c) => ({ ...c, [section.key]: !c[section.key] }))}>
              <Text style={[s.secTitle, section.key === 'overdue' && { color: colors.error }]}>{section.title}</Text>
              <Text style={s.secCount}>{section.count ?? section.data.length}</Text>
              {section.key === 'overdue' && view === 'mine' && (
                <TouchableOpacity style={s.clearBtn} onPress={async () => {
                  try { const r = await tasksClearOverdue('today'); syncTaskReminders(); load(); Alert.alert('Moved to today', `${r.moved} task${r.moved === 1 ? '' : 's'}`); }
                  catch (e) { Alert.alert('Could not move them', e.message); }
                }}><Text style={s.clearText}>Move all to today</Text></TouchableOpacity>
              )}
              {section.key !== 'done' && <Ionicons name={collapsed[section.key] ? 'chevron-forward' : 'chevron-down'} size={16} color={colors.textTertiary} />}
            </TouchableOpacity>
          )}
          renderItem={({ item, section }) => <Row item={item} section={section.key} />}
          ListHeaderComponent={data && view !== 'done' && data.doneToday > 0 ? <Text style={s.doneToday}>✅ {data.doneToday} done today</Text> : null}
          ListEmptyComponent={
            <View style={s.empty}>
              <Ionicons name={err ? 'alert-circle-outline' : 'sunny-outline'} size={40} color={colors.textTertiary} />
              <Text style={s.emptyTitle}>{err || (view === 'done' ? 'Nothing done yet' : 'All clear')}</Text>
              {!err && view !== 'done' && <Text style={s.hint}>Type a task above. You can add the day, time and who in the same line.</Text>}
            </View>
          }
        />
      )}

      {undo && (
        <View style={s.snack}>
          <Text style={s.snackText} numberOfLines={1}>{undo.on ? 'Done' : 'Not done'}: {undo.task.title}</Text>
          <TouchableOpacity onPress={doUndo}><Text style={s.snackBtn}>UNDO</Text></TouchableOpacity>
        </View>
      )}

      <Modal visible={!!snoozing} transparent animationType="slide" onRequestClose={() => setSnoozing(null)}>
        <TouchableOpacity style={s.backdrop} activeOpacity={1} onPress={() => setSnoozing(null)} />
        <View style={s.snoozeSheet}>
          <Text style={s.snoozeTitle} numberOfLines={1}>Move “{snoozing?.title}”</Text>
          {[['hour', 'time-outline', 'In 1 hour'], ['evening', 'moon-outline', 'This evening (6pm)'], ['tomorrow', 'sunny-outline', 'Tomorrow'],
            ['weekend', 'cafe-outline', 'This weekend'], ['week', 'calendar-outline', 'Next week (Monday)'], ['none', 'remove-circle-outline', 'No date (someday)']].map(([k, icon, label]) => (
            <TouchableOpacity key={k} style={s.snoozeOpt} onPress={() => snoozeTo(snoozing, k)}>
              <Ionicons name={icon} size={22} color={colors.primary} /><Text style={s.snoozeText}>{label}</Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity style={s.snoozeOpt} onPress={() => { const t = snoozing; setSnoozing(null); setSheet(t); }}>
            <Ionicons name="create-outline" size={22} color={colors.primary} /><Text style={s.snoozeText}>Pick a day and time…</Text>
          </TouchableOpacity>
        </View>
      </Modal>

      <Modal visible={!!sheet} animationType="slide" onRequestClose={() => setSheet(null)}>
        {sheet && <TaskSheet task={sheet} lists={lists} people={people}
          onClose={() => setSheet(null)} onSaved={() => { setSheet(null); load(); }} onDeleted={() => { setSheet(null); load(); }} />}
      </Modal>
    </View>
  );
}

const styles = (c) => StyleSheet.create({
  views: { gap: 6, paddingHorizontal: 12, paddingVertical: 8 },
  view: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 16, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface },
  viewOn: { backgroundColor: c.primary, borderColor: c.primary },
  viewText: { color: c.text, fontSize: 13, fontWeight: '600' },
  addWrap: { paddingHorizontal: 12, paddingBottom: 6 },
  addBar: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.surface, borderRadius: 12, paddingHorizontal: 10 },
  addInput: { flex: 1, color: c.text, fontSize: 15, paddingVertical: 11 },
  preview: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, paddingTop: 6, paddingHorizontal: 4 },
  previewTitle: { color: c.text, fontWeight: '700', fontSize: 14, maxWidth: '100%' },
  pChip: { backgroundColor: c.primary + '22', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 },
  pChipText: { color: c.primary, fontSize: 12, fontWeight: '700' },
  hint: { color: c.textTertiary, fontSize: 12, textAlign: 'center' },
  secHead: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 6 },
  secTitle: { color: c.text, fontSize: 15, fontWeight: '800' },
  secCount: { color: c.textTertiary, fontSize: 13, fontWeight: '600', flex: 1 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
  title: { color: c.text, fontSize: 16, lineHeight: 22 },
  done: { color: c.textTertiary, textDecorationLine: 'line-through' },
  meta: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 3 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 3, maxWidth: 160 },
  metaText: { color: c.textSecondary, fontSize: 12 },
  check: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 2 },
  checkText: { color: c.text, fontSize: 13, flex: 1 },
  avatar: { width: 26, height: 26, borderRadius: 13, backgroundColor: c.primaryLight || c.primary, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#fff', fontWeight: '800', fontSize: 12 },
  doneToday: { color: c.textSecondary, fontSize: 13, paddingHorizontal: 16, paddingTop: 6 },
  empty: { alignItems: 'center', padding: 40, gap: 8 },
  emptyTitle: { color: c.text, fontSize: 17, fontWeight: '700' },
  clearBtn: { backgroundColor: c.error, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4, marginRight: 6 },
  clearText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  swipe: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20 },
  swipeText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  snoozeSheet: { backgroundColor: c.background, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 16, paddingBottom: 30 },
  snoozeTitle: { color: c.text, fontSize: 17, fontWeight: '700', marginBottom: 6 },
  snoozeOpt: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12 },
  snoozeText: { color: c.text, fontSize: 16 },
  snack: { position: 'absolute', left: 12, right: 12, bottom: 16, backgroundColor: '#323232', borderRadius: 10, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12, gap: 12, elevation: 6 },
  snackText: { color: '#fff', flex: 1 },
  snackBtn: { color: '#8ED1FC', fontWeight: '800' },
});
