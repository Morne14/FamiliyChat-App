import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Modal, TextInput, Alert, RefreshControl } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../contexts/ThemeContext';
import { serif } from '../../theme/fonts';
import PressScale from '../../components/common/PressScale';
import { sameDay, startOfDay, clock, dayLabel } from '../../components/planner/WhenPicker';
import { calList, taskLists, taskListSave } from '../../api/chat.api';
import { logError } from '../../utils/logger';
import { googleEvents } from '../../utils/googleFeed';

const GOOGLE_BLUE = '#4285F4';

const WEEK = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const key = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

export default function PlannerScreen({ navigation }) {
  const { colors } = useTheme();
  const s = styles(colors);
  const [mode, setMode] = useState('cal'); // 'cal' | 'tasks'
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [selected, setSelected] = useState(() => startOfDay(new Date()));
  const [data, setData] = useState({ events: [], tasks: [] });
  const [lists, setLists] = useState([]);
  const [showFamily, setShowFamily] = useState(true);
  const [showMine, setShowMine] = useState(true);
  const [showGoogle, setShowGoogle] = useState(true);
  const [google, setGoogle] = useState({ events: [], error: null, linked: false });
  const [refreshing, setRefreshing] = useState(false);
  const [newList, setNewList] = useState(null); // { name, scope }

  // the 6-week grid for the month shown
  const gridStart = useMemo(() => { const d = new Date(month); d.setDate(1 - month.getDay()); return d; }, [month]);
  const cells = useMemo(() => Array.from({ length: 42 }, (_, i) => new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i)), [gridStart]);

  const load = useCallback(async () => {
    try {
      const to = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + 42);
      const [cal, tl] = await Promise.all([calList(gridStart, to), taskLists()]);
      setData(cal || { events: [], tasks: [] }); setLists(Array.isArray(tl) ? tl : []);
      googleEvents(gridStart, to).then(setGoogle);   // separate on purpose: a slow or broken Google link must never hold up the family calendar
    } catch (e) { logError('screens/main/PlannerScreen.js', e); }
  }, [gridStart]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const visibleEvents = [...data.events.filter((e) => (e.scope === 'FAMILY' ? showFamily : showMine)), ...(showGoogle ? google.events : [])];
  // which days have something on them (events can span several days)
  const marks = useMemo(() => {
    const m = {};
    for (const e of visibleEvents) {
      const a = startOfDay(new Date(e.startsAt)); const b = startOfDay(new Date(e.endsAt));
      for (let d = a, n = 0; d <= b && n < 45; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1), n++) (m[key(d)] = m[key(d)] || new Set()).add(e.scope);
    }
    for (const t of data.tasks) if (t.dueAt && !t.doneAt) (m[key(new Date(t.dueAt))] = m[key(new Date(t.dueAt))] || new Set()).add('TASK');
    return m;
  }, [visibleEvents, data.tasks]);

  const dayEvents = visibleEvents.filter((e) => { const a = startOfDay(new Date(e.startsAt)); const b = startOfDay(new Date(e.endsAt)); return a <= selected && selected <= b; });
  const dayTasks = data.tasks.filter((t) => t.dueAt && sameDay(new Date(t.dueAt), selected));

  const go = (delta) => setMonth(new Date(month.getFullYear(), month.getMonth() + delta, 1));
  const today = () => { const d = startOfDay(new Date()); setSelected(d); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); };
  const timeText = (e) => { if (e.allDay) return 'All day'; const a = new Date(e.startsAt), b = new Date(e.endsAt); return sameDay(a, b) && a.getTime() !== b.getTime() ? `${clock(a)} – ${clock(b)}` : clock(a); };

  const createList = async () => {
    const name = newList?.name?.trim(); if (!name) return;
    try { await taskListSave(null, name, newList.scope); setNewList(null); load(); } catch (e) { Alert.alert('Couldn’t create the list', e.message || 'Try again.'); }
  };

  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <Text style={s.headerTitle}>Planner</Text>
        <View style={s.seg}>
          {[['cal', 'Calendar'], ['tasks', 'Tasks']].map(([v, l]) => (
            <TouchableOpacity key={v} style={[s.segBtn, mode === v && s.segOn]} onPress={() => setMode(v)} accessibilityRole="button" accessibilityLabel={l}><Text style={[s.segText, mode === v && s.segTextOn]}>{l}</Text></TouchableOpacity>
          ))}
        </View>
      </View>

      {mode === 'cal' ? (
        <>
          <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
            <View style={s.monthRow}>
              <TouchableOpacity onPress={() => go(-1)} style={s.navBtn} accessibilityLabel="Previous month"><Ionicons name="chevron-back" size={24} color={colors.text} /></TouchableOpacity>
              <TouchableOpacity onPress={today} accessibilityLabel="Go to today"><Text style={s.monthText}>{MONTHS[month.getMonth()]} {month.getFullYear()}</Text></TouchableOpacity>
              <TouchableOpacity onPress={() => go(1)} style={s.navBtn} accessibilityLabel="Next month"><Ionicons name="chevron-forward" size={24} color={colors.text} /></TouchableOpacity>
            </View>
            <View style={s.filters}>
              <TouchableOpacity style={[s.filter, showFamily && { backgroundColor: colors.primary }]} onPress={() => setShowFamily((v) => !v)} accessibilityLabel="Toggle family calendar"><Text style={[s.filterText, showFamily && { color: colors.background }]}>Family</Text></TouchableOpacity>
              <TouchableOpacity style={[s.filter, showMine && { backgroundColor: colors.accent }]} onPress={() => setShowMine((v) => !v)} accessibilityLabel="Toggle my calendar"><Text style={[s.filterText, showMine && { color: colors.background }]}>Mine</Text></TouchableOpacity>
              {google.error ? <Text style={[s.itemSub, { alignSelf: 'center', marginLeft: 6 }]}>Google: can’t read link</Text> : null}
              {google.linked && <TouchableOpacity style={[s.filter, showGoogle && { backgroundColor: GOOGLE_BLUE }]} onPress={() => setShowGoogle((v) => !v)} accessibilityLabel="Toggle Google calendar"><Text style={[s.filterText, showGoogle && { color: '#fff' }]}>Google</Text></TouchableOpacity>}
            </View>
            <View style={s.weekRow}>{WEEK.map((w, i) => <Text key={i} style={s.weekDay}>{w}</Text>)}</View>
            <View style={s.grid}>
              {cells.map((d) => {
                const inMonth = d.getMonth() === month.getMonth(); const sel = sameDay(d, selected); const isToday = sameDay(d, new Date()); const mk = marks[key(d)];
                return (
                  <TouchableOpacity key={d.toISOString()} style={s.cell} onPress={() => setSelected(startOfDay(d))} accessibilityLabel={`${dayLabel(d)}${mk ? ', has items' : ''}`}>
                    <View style={[s.num, sel && { backgroundColor: colors.primary }, !sel && isToday && { borderWidth: 1.5, borderColor: colors.primary }]}>
                      <Text style={[s.numText, !inMonth && { color: colors.textTertiary }, sel && { color: colors.background, fontWeight: '700' }]}>{d.getDate()}</Text>
                    </View>
                    <View style={s.dots}>
                      {mk?.has('FAMILY') && <View style={[s.dot, { backgroundColor: colors.primary }]} />}
                      {mk?.has('PRIVATE') && <View style={[s.dot, { backgroundColor: colors.accent }]} />}
                      {mk?.has('GOOGLE') && <View style={[s.dot, { backgroundColor: GOOGLE_BLUE }]} />}
                      {mk?.has('TASK') && <View style={[s.dot, { backgroundColor: colors.textSecondary }]} />}
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={s.dayHeading}>{dayLabel(selected)}</Text>
            {dayEvents.length === 0 && dayTasks.length === 0 && <Text style={s.empty}>Nothing planned.</Text>}
            {dayEvents.map((e) => (
              <PressScale key={e.id + e.startsAt} style={s.item} onPress={() => navigation.navigate('EventEdit', { event: e })} accessibilityLabel={`Event ${e.title}`}>
                <View style={[s.bar, { backgroundColor: e.scope === 'GOOGLE' ? GOOGLE_BLUE : e.scope === 'FAMILY' ? colors.primary : colors.accent }]} />
                <View style={{ flex: 1 }}>
                  <Text style={s.itemTitle}>{e.title}{e.isRepeat ? '  ↻' : ''}</Text>
                  <Text style={s.itemSub}>{timeText(e)}{e.scope === 'PRIVATE' ? '  ·  just me' : e.scope === 'GOOGLE' ? '  ·  Google' : `  ·  ${e.creatorName}`}</Text>
                </View>
              </PressScale>
            ))}
            {dayTasks.map((t) => (
              <PressScale key={t.id} style={s.item} onPress={() => navigation.navigate('TaskList', { listId: t.listId, name: t.listName, canEdit: false })} accessibilityLabel={`Task ${t.title}`}>
                <Ionicons name={t.doneAt ? 'checkbox' : 'square-outline'} size={22} color={colors.textSecondary} style={{ marginRight: 10 }} />
                <View style={{ flex: 1 }}>
                  <Text style={[s.itemTitle, t.doneAt && { textDecorationLine: 'line-through', color: colors.textTertiary }]}>{t.title}</Text>
                  <Text style={s.itemSub}>Task · {t.listName}{t.assigneeName ? ` · ${t.assigneeName}` : ''}</Text>
                </View>
              </PressScale>
            ))}
            <View style={{ height: 90 }} />
          </ScrollView>
          <TouchableOpacity style={s.fab} onPress={() => navigation.navigate('EventEdit', { day: selected.toISOString() })} accessibilityRole="button" accessibilityLabel="New event"><Ionicons name="add" size={30} color={colors.background} /></TouchableOpacity>
        </>
      ) : (
        <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
          <TouchableOpacity style={s.listRow} onPress={() => navigation.navigate('TaskList', { mine: true })} accessibilityLabel="My tasks">
            <Ionicons name="person-circle-outline" size={26} color={colors.primary} style={{ marginRight: 12 }} />
            <Text style={s.listName}>Assigned to me</Text><Ionicons name="chevron-forward" size={20} color={colors.textTertiary} />
          </TouchableOpacity>
          {lists.map((l) => (
            <TouchableOpacity key={l.id} style={s.listRow} onPress={() => navigation.navigate('TaskList', { listId: l.id, name: l.name, canEdit: l.canEdit })} accessibilityLabel={`List ${l.name}`}>
              <Ionicons name={l.scope === 'FAMILY' ? 'people-outline' : 'lock-closed-outline'} size={24} color={l.scope === 'FAMILY' ? colors.primary : colors.accent} style={{ marginRight: 12 }} />
              <View style={{ flex: 1 }}><Text style={s.listName}>{l.name}</Text><Text style={s.itemSub}>{l.scope === 'FAMILY' ? 'Family' : 'Just me'}</Text></View>
              {l.openCount > 0 && <View style={s.badge}><Text style={s.badgeText}>{l.openCount}</Text></View>}
              <Ionicons name="chevron-forward" size={20} color={colors.textTertiary} />
            </TouchableOpacity>
          ))}
          {lists.length === 0 && <Text style={s.empty}>No lists yet. Make one for groceries, chores, anything.</Text>}
          <TouchableOpacity style={s.newList} onPress={() => setNewList({ name: '', scope: 'FAMILY' })} accessibilityRole="button" accessibilityLabel="New list"><Ionicons name="add-circle-outline" size={22} color={colors.primary} /><Text style={s.newListText}>New list</Text></TouchableOpacity>
        </ScrollView>
      )}

      <Modal visible={!!newList} transparent animationType="fade" onRequestClose={() => setNewList(null)}>
        <View style={s.backdrop}><View style={s.dialog}>
          <Text style={s.dialogTitle}>New list</Text>
          <TextInput style={s.input} value={newList?.name || ''} onChangeText={(v) => setNewList((n) => ({ ...n, name: v }))} placeholder="Groceries" placeholderTextColor={colors.textTertiary} maxLength={80} autoFocus />
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
            {[['FAMILY', 'Family'], ['PRIVATE', 'Just me']].map(([v, l]) => (
              <TouchableOpacity key={v} style={[s.filter, newList?.scope === v && { backgroundColor: colors.primary }]} onPress={() => setNewList((n) => ({ ...n, scope: v }))}><Text style={[s.filterText, newList?.scope === v && { color: colors.background }]}>{l}</Text></TouchableOpacity>
            ))}
          </View>
          <View style={s.dialogButtons}>
            <TouchableOpacity onPress={() => setNewList(null)}><Text style={{ color: colors.textSecondary, fontSize: 16 }}>Cancel</Text></TouchableOpacity>
            <TouchableOpacity onPress={createList} disabled={!newList?.name?.trim()} accessibilityRole="button" accessibilityLabel="Create list"><Text style={{ color: colors.primary, fontWeight: '700', fontSize: 16, opacity: newList?.name?.trim() ? 1 : 0.4 }}>Create</Text></TouchableOpacity>
          </View>
        </View></View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, height: 84, paddingTop: 10 },
  headerTitle: { color: c.text, fontSize: 38, fontFamily: serif, letterSpacing: -0.6 },
  seg: { flexDirection: 'row', backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, borderRadius: 20, padding: 3 },
  segBtn: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 15 }, segOn: { backgroundColor: c.primary },
  segText: { color: c.textSecondary, fontSize: 14, fontWeight: '600' }, segTextOn: { color: c.background },
  monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8, paddingTop: 10 },
  navBtn: { padding: 8 }, monthText: { color: c.text, fontSize: 26, fontFamily: serif },
  filters: { flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingVertical: 8 },
  filter: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 16, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border },
  filterText: { color: c.text, fontSize: 14, fontWeight: '600' },
  weekRow: { flexDirection: 'row', paddingHorizontal: 6 }, weekDay: { flex: 1, textAlign: 'center', color: c.textSecondary, fontSize: 12, fontWeight: '700', paddingVertical: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 6 },
  cell: { width: `${100 / 7}%`, alignItems: 'center', paddingVertical: 4, height: 52 },
  num: { width: 36, height: 36, borderRadius: 14, alignItems: 'center', justifyContent: 'center' }, numText: { color: c.text, fontSize: 15 },
  dots: { flexDirection: 'row', gap: 3, height: 6, marginTop: 2 }, dot: { width: 5, height: 5, borderRadius: 3 },
  dayHeading: { color: c.text, fontSize: 24, fontFamily: serif, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 6 },
  empty: { color: c.textSecondary, paddingHorizontal: 16, paddingVertical: 12, textAlign: 'center' },
  item: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 12, marginVertical: 4, padding: 14, backgroundColor: c.surface, borderRadius: 18, borderWidth: 1, borderColor: c.border },
  bar: { width: 4, alignSelf: 'stretch', borderRadius: 2, marginRight: 12 },
  itemTitle: { color: c.text, fontSize: 16, fontWeight: '600' }, itemSub: { color: c.textSecondary, fontSize: 13, marginTop: 2 },
  fab: { position: 'absolute', right: 20, bottom: 22, width: 60, height: 60, borderRadius: 22, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center', elevation: 6 },
  listRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
  listName: { flex: 1, color: c.text, fontSize: 17, fontWeight: '600' },
  badge: { minWidth: 24, height: 24, borderRadius: 12, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 7, marginRight: 8 },
  badgeText: { color: c.background, fontSize: 13, fontWeight: '700' },
  newList: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 18 }, newListText: { color: c.primary, fontSize: 16, fontWeight: '700' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 24 },
  dialog: { backgroundColor: c.surface, borderRadius: 16, padding: 20 }, dialogTitle: { color: c.text, fontSize: 18, fontWeight: '700', marginBottom: 12 },
  input: { backgroundColor: c.background, color: c.text, borderRadius: 12, padding: 12, fontSize: 16, borderWidth: 1, borderColor: c.border },
  dialogButtons: { flexDirection: 'row', justifyContent: 'flex-end', gap: 26, marginTop: 22 },
});
