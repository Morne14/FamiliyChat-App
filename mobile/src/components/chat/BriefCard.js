import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Alert } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import CoffeeMark from './CoffeeMark';
import { useTheme } from '../../contexts/ThemeContext';
import { tasksView, taskSetDone, taskUpsert, tasksClearOverdue, jarvisWaiting } from '../../api/chat.api';

// The morning brief as a dashboard: daily quote, count tiles, "next up", then one block per section.
// Today's brief is LIVE (tick tasks off, move overdue ones, see who you are waiting on); older briefs and the
// weekly review show what the text said at the time.
const ICON = { '📅': 'calendar-outline', '✅': 'checkmark-circle-outline', '⚠️': 'alert-circle-outline', '⏰': 'notifications-outline', '🍽': 'restaurant-outline', '🗓': 'moon-outline' };
const TONE = { schedule: '#60a5fa', todo: '#4ade80', overdue: '#f87171', reminders: '#fbbf24', dinner: '#fb923c', tomorrow: '#a78bfa', waiting: '#22d3ee' };
const DOT = { 3: '#ef4444', 2: '#f59e0b', 1: '#3b82f6' };
const pad = (n) => String(n).padStart(2, '0');
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const dayLabel = (v) => new Date(v).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const count = (chips, word) => { const c = chips.find((x) => x.includes(word)); return c ? parseInt(c, 10) || 0 : 0; };

export default function BriefCard({ brief, width, createdAt }) {
  const { colors } = useTheme();
  const navigation = useNavigation();
  const b = brief;
  const isLive = !b.week && !!createdAt && new Date(createdAt).toDateString() === new Date().toDateString();
  const [live, setLive] = useState(null);   // { today, overdue }
  const [waiting, setWaiting] = useState([]);
  const [done, setDone] = useState({});     // ticked on this card: stays visible, struck through, so it can be undone
  const [menu, setMenu] = useState(null);   // id of the task whose snooze choices are showing
  const [gone, setGone] = useState({});     // snoozed from this card: leaves the lists

  useEffect(() => {
    if (!isLive) return undefined;
    let on = true;
    tasksView('mine').then((r) => on && setLive({ today: r.sections.today || [], overdue: r.sections.overdue || [] })).catch(() => {});
    jarvisWaiting().then((r) => on && setWaiting((r || []).filter((w) => w.status === 'open'))).catch(() => {});
    return () => { on = false; };
  }, [isLive]);

  const openPlanner = () => navigation.navigate('Planner');
  const tick = async (t) => {
    const next = !done[t.id];
    setDone((d) => ({ ...d, [t.id]: next }));
    try { await taskSetDone(t.id, next); }
    catch (e) { setDone((d) => ({ ...d, [t.id]: !next })); Alert.alert('Couldn’t update that task', e.message || 'Please try again.'); }
  };
  // Push a task out by N days from TODAY (an overdue task moves to the new day, not "overdue + N"). A timed task keeps its time of day.
  const snooze = async (t, days) => {
    const d = new Date(); d.setDate(d.getDate() + days);
    const old = t.dueAt ? new Date(t.dueAt) : null;
    if (t.allDay === false && old) d.setHours(old.getHours(), old.getMinutes(), 0, 0); else d.setHours(0, 0, 0, 0);
    setMenu(null); setGone((g) => ({ ...g, [t.id]: true }));
    try { await taskUpsert({ id: t.id, dueAt: d, allDay: t.allDay !== false }); }
    catch (e) { setGone((g) => ({ ...g, [t.id]: false })); Alert.alert('Couldn’t move that task', e.message || 'Please try again.'); }
  };
  const moveOverdue = async () => {
    try {
      await tasksClearOverdue('today');
      const r = await tasksView('mine');
      // keep what was ticked on this card visible (the server leaves finished tasks out), so it can still be undone
      setLive((old) => {
        const fresh = r.sections.today || [];
        const kept = (old?.today || []).filter((t) => done[t.id] && !fresh.some((f) => f.id === t.id));
        return { today: [...kept, ...fresh], overdue: r.sections.overdue || [] };
      });
    } catch (e) { Alert.alert('Couldn’t move them', e.message || 'Please try again.'); }
  };

  const open = (list) => list.filter((t) => !done[t.id] && !gone[t.id]).length;
  const tiles = b.week ? [] : [
    { key: 'e', label: 'Events', n: count(b.chips, 'event'), tone: TONE.schedule },
    { key: 't', label: 'Tasks', n: live ? open(live.today) : count(b.chips, 'task'), tone: TONE.todo },
    { key: 'o', label: 'Overdue', n: live ? open(live.overdue) : count(b.chips, 'overdue'), tone: TONE.overdue },
  ];

  // next timed thing still ahead of us today
  let next = null;
  if (isLive) {
    const now = hm(new Date());
    const timed = [
      ...(b.sections.find((s0) => s0.kind === 'schedule')?.rows || []).filter((r) => /^\d\d:\d\d$/.test(r.when)).map((r) => ({ when: r.when, title: r.title })),
      ...(live?.today || []).filter((t) => !t.allDay && t.dueAt && !done[t.id] && !gone[t.id]).map((t) => ({ when: hm(new Date(t.dueAt)), title: t.title })),
    ].filter((x) => x.when >= now).sort((x, y) => x.when.localeCompare(y.when));
    next = timed[0] || null;
  }

  const [quote, author] = (b.quote || '').split(' — ');

  const head = (icon, title, n, kind, right) => (
    <View style={s.secHead}>
      <View style={[s.icon, { backgroundColor: TONE[kind] + '2e' }]}><Ionicons name={ICON[icon] || 'ellipse-outline'} size={16} color={TONE[kind]} /></View>
      <Text style={[s.secTitle, { color: kind === 'overdue' ? '#f87171' : colors.text }]}>{title}</Text>
      {n != null && <View style={[s.badge, { backgroundColor: TONE[kind] + '2e' }]}><Text style={[s.badgeText, { color: TONE[kind] }]}>{n}</Text></View>}
      <View style={{ flex: 1 }} />
      {right}
    </View>
  );
  const line = (j) => j > 0 && { borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth };

  const taskBlock = (kind, icon, title, list) => (
    <View key={kind} style={s.sec}>
      {head(icon, title, open(list), kind, kind === 'overdue' && open(list) > 0 && (
        <TouchableOpacity onPress={moveOverdue} hitSlop={8} accessibilityRole="button">
          <Text style={[s.link, { color: colors.primary }]}>Move to today</Text>
        </TouchableOpacity>
      ))}
      {list.filter((t) => !gone[t.id]).slice(0, 8).map((t, j) => (
        <View key={t.id} style={line(j)}>
          <View style={s.row}>
            <TouchableOpacity style={s.tick} onPress={() => tick(t)} accessibilityRole="checkbox" accessibilityState={{ checked: !!done[t.id] }} accessibilityLabel={t.title}>
              <Ionicons name={done[t.id] ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={done[t.id] ? TONE.todo : colors.textTertiary} />
              <Text style={[s.rowTitle, { color: done[t.id] ? colors.textTertiary : colors.text }, done[t.id] && s.struck]}>{t.title}</Text>
            </TouchableOpacity>
            {t.priority > 0 && <View style={[s.prio, { backgroundColor: DOT[t.priority] }]} />}
            <Text style={[s.right, { color: TONE[kind] }]}>{kind === 'overdue' ? dayLabel(t.dueAt) : t.allDay ? '' : hm(new Date(t.dueAt))}</Text>
            {!done[t.id] && (
              <TouchableOpacity onPress={() => setMenu(menu === t.id ? null : t.id)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Move ${t.title} to another day`}>
                <Ionicons name="moon-outline" size={19} color={menu === t.id ? colors.primary : colors.textTertiary} />
              </TouchableOpacity>
            )}
          </View>
          {menu === t.id && (
            <View style={s.snooze}>
              {[['Tomorrow', 1], ['In 3 days', 3], ['Next week', 7]].map(([label, n]) => (
                <TouchableOpacity key={label} style={[s.snoozeBtn, { backgroundColor: colors.surface, borderColor: colors.border }]} onPress={() => snooze(t, n)} accessibilityRole="button">
                  <Text style={[s.link, { color: colors.text }]}>{label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>
      ))}
      {list.length > 8 && <Text style={[s.note, { color: colors.textTertiary }]}>+ {list.length - 8} more in Planner</Text>}
    </View>
  );

  const textBlock = (sec, i) => {
    const wide = sec.rows.some((r) => r.when.length > 7) ? 92 : 56;
    const anyWhen = sec.rows.some((r) => !!r.when);
    return (
      <View key={`${sec.kind}-${i}`} style={s.sec}>
        {head(sec.icon, sec.title, sec.count, sec.kind)}
        {sec.rows.map((r, j) => (
          <View key={j} style={[s.row, line(j)]}>
            {anyWhen && <Text style={[s.when, { width: wide, color: TONE[sec.kind] }]} numberOfLines={1}>{r.when}</Text>}
            <Text style={[s.rowTitle, { color: colors.text }]}>{r.title}</Text>
            {r.prio > 0 && <View style={[s.prio, { backgroundColor: DOT[r.prio] }]} />}
          </View>
        ))}
        {sec.notes.map((n, k) => <Text key={k} style={[s.note, { color: colors.textTertiary }]}>{n}</Text>)}
      </View>
    );
  };

  // fixed order: schedule, today's tasks, overdue, then the rest
  const fromText = (kind) => b.sections.map((sec, i) => (sec.kind === kind ? textBlock(sec, i) : null));
  const blocks = live
    ? [fromText('schedule'),
      live.today.length > 0 && taskBlock('todo', '✅', 'To do', live.today),
      live.overdue.length > 0 && taskBlock('overdue', '⚠️', 'Overdue', live.overdue),
      b.sections.map((sec, i) => (['schedule', 'todo', 'overdue'].includes(sec.kind) ? null : textBlock(sec, i)))]
    : b.sections.map(textBlock);

  return (
    <View style={[s.card, { backgroundColor: colors.background, borderColor: colors.border, width }]}>
      <View style={s.top}>
        {b.week ? <View style={s.weekMark}><Ionicons name="calendar-outline" size={24} color={colors.primary} /></View> : <CoffeeMark />}
        <View style={{ flex: 1 }}>
          <Text style={[s.hello, { color: colors.text }]}>{b.week ? `Your week, ${b.name}` : `Good morning, ${b.name}`}</Text>
          <Text style={[s.date, { color: colors.textSecondary }]}>{b.date}</Text>
          {!b.week && <Text style={[s.date, { color: colors.textSecondary }]}>Coffee first, then the day</Text>}
        </View>
      </View>

      {!!quote && (
        <View style={[s.quote, { backgroundColor: colors.surface }]}>
          <Text style={[s.quoteText, { color: colors.text }]}>{quote}</Text>
          {!!author && <Text style={[s.author, { color: colors.textSecondary }]}>— {author}</Text>}
        </View>
      )}

      {tiles.length > 0 && (
        <View style={s.tiles}>
          {tiles.map((t) => (
            <TouchableOpacity key={t.key} style={[s.tile, { backgroundColor: t.n > 0 ? t.tone + '22' : colors.surface }]} onPress={openPlanner} accessibilityRole="button" accessibilityLabel={`${t.n} ${t.label}. Open planner`}>
              <Text style={[s.tileNum, { color: t.n > 0 ? t.tone : colors.textTertiary }]}>{t.n}</Text>
              <Text style={[s.tileLabel, { color: colors.textSecondary }]}>{t.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
      {b.week && b.chips.length > 0 && (
        <View style={s.chips}>
          {b.chips.map((c) => <View key={c} style={[s.chip, { backgroundColor: colors.surface }]}><Text style={[s.chipText, { color: colors.text }]}>{c}</Text></View>)}
        </View>
      )}

      {!!next && (
        <View style={[s.next, { borderColor: colors.primary }]}>
          <Text style={[s.nextLabel, { color: colors.primary }]}>NEXT UP · {next.when}</Text>
          <Text style={[s.nextTitle, { color: colors.text }]} numberOfLines={2}>{next.title}</Text>
        </View>
      )}

      {blocks}

      {waiting.length > 0 && (
        <View style={s.sec}>
          {head('⏳', 'Waiting on', waiting.length, 'waiting')}
          {waiting.slice(0, 5).map((w, j) => (
            <View key={w.id} style={[s.row, line(j)]}>
              <Text style={[s.rowTitle, { color: colors.text }]}>{w.who} · {w.topic}</Text>
              <Text style={[s.right, { color: TONE.waiting }]}>{dayLabel(w.checkAfter)}</Text>
            </View>
          ))}
        </View>
      )}

      {!!b.empty && <Text style={[s.empty, { color: colors.textSecondary }]}>{b.empty}</Text>}

      {!b.week && (
        <TouchableOpacity style={[s.button, { backgroundColor: colors.surface }]} onPress={openPlanner} accessibilityRole="button">
          <Text style={[s.link, { color: colors.text }]}>Open Planner</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  card: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 14, maxWidth: '100%' },
  top: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  weekMark: { width: 46, height: 46, borderRadius: 14, backgroundColor: '#60a5fa2e', alignItems: 'center', justifyContent: 'center' },
  hello: { fontFamily: 'InstrumentSerif', fontSize: 24, lineHeight: 28 },
  date: { fontSize: 13, marginTop: 1 },
  quote: { borderRadius: 12, padding: 12, marginTop: 12 },
  quoteText: { fontFamily: 'InstrumentSerif', fontSize: 18, lineHeight: 23 },
  author: { fontSize: 12, marginTop: 6, textAlign: 'right' },
  tiles: { flexDirection: 'row', gap: 8, marginTop: 10 },
  tile: { flex: 1, borderRadius: 12, alignItems: 'center', paddingVertical: 10 },
  tileNum: { fontSize: 24, fontWeight: '800', fontVariant: ['tabular-nums'] },
  tileLabel: { fontSize: 11, fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  chip: { borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 },
  chipText: { fontSize: 12, fontWeight: '700' },
  next: { borderWidth: 1, borderRadius: 12, padding: 10, marginTop: 10 },
  nextLabel: { fontSize: 11, fontWeight: '800', letterSpacing: 0.6 },
  nextTitle: { fontSize: 16, fontWeight: '600', marginTop: 2 },
  sec: { marginTop: 16 },
  secHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  icon: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  secTitle: { fontSize: 13, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase' },
  badge: { borderRadius: 9, paddingHorizontal: 7, paddingVertical: 1 },
  badgeText: { fontSize: 11, fontWeight: '800' },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9, gap: 10 },
  tick: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  snooze: { flexDirection: 'row', gap: 8, paddingBottom: 10, paddingLeft: 32 },
  snoozeBtn: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 7 },
  when: { width: 52, fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  rowTitle: { flex: 1, fontSize: 15, lineHeight: 20 },
  struck: { textDecorationLine: 'line-through' },
  right: { fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  prio: { width: 8, height: 8, borderRadius: 4 },
  note: { fontSize: 12, marginTop: 4 },
  link: { fontSize: 13, fontWeight: '700' },
  button: { borderRadius: 12, alignItems: 'center', paddingVertical: 10, marginTop: 14 },
  empty: { fontSize: 15, marginTop: 16 },
});
