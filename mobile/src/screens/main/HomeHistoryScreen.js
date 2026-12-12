import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, FlatList, TextInput, ActivityIndicator, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../contexts/ThemeContext';
import { logError } from '../../utils/logger';
import { homeHistory } from '../../api/home.api';

// A year of home activity: who armed/disarmed, doors, failures. Filter by type, person, day, or search.
const GROUPS = [[null, 'All'], ['alarm', 'Alarm'], ['doors', 'Doors'], ['commands', 'Controls'], ['problems', 'Problems']];
const ICON = { alarm: 'shield-outline', security: 'lock-closed-outline', zone: 'exit-outline', lock: 'key-outline', command: 'hand-left-outline',
  automation: 'time-outline', error: 'warning-outline', hub: 'hardware-chip-outline' };
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayLabel = (key) => {
  const today = new Date(); const y = new Date(); y.setDate(y.getDate() - 1);
  if (key === dayKey(today)) return 'Today';
  if (key === dayKey(y)) return 'Yesterday';
  const [a, b, c] = key.split('-').map(Number);
  return new Date(a, b - 1, c).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
};

export default function HomeHistoryScreen({ navigation }) {
  const { colors } = useTheme();
  const s = styles(colors);
  const [group, setGroup] = useState(null);
  const [person, setPerson] = useState(null);
  const [day, setDay] = useState(null);                // 'YYYY-MM-DD' or null
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState(null);
  const [next, setNext] = useState(null);
  const [people, setPeople] = useState([]);
  const [err, setErr] = useState(null);
  const [more, setMore] = useState(false);
  const reqId = useRef(0);

  const load = useCallback(async (before = null) => {
    const id = ++reqId.current;
    try {
      const r = await homeHistory({ before, group, user: person, day, search: search.trim() || null });
      if (id !== reqId.current) return;                // a newer filter won
      setRows((old) => (before ? [...(old || []), ...r.events] : r.events)); setNext(r.nextBefore); setPeople(r.people); setErr(null);
    } catch (e) { if (id === reqId.current) setErr(e.message || 'Could not load'); logError('screens/main/HomeHistoryScreen.js', e); }
  }, [group, person, day, search]);
  useEffect(() => { const t = setTimeout(() => load(), search ? 350 : 0); return () => clearTimeout(t); }, [load, search]);

  const shiftDay = (n) => { const d = day ? new Date(`${day}T12:00:00`) : new Date(); d.setDate(d.getDate() + n); if (d > new Date()) return setDay(null); setDay(dayKey(d)); };

  // flatten with day headers
  const items = [];
  let last = null;
  for (const e of rows || []) {
    const k = dayKey(new Date(e.at));
    if (k !== last) { items.push({ header: k, key: `h${k}` }); last = k; }
    items.push({ ...e, key: String(e.id) });
  }

  const Chip = ({ on, label, onPress }) => (
    <TouchableOpacity onPress={onPress} style={[s.chip, on && s.chipOn]}><Text style={[s.chipText, on && { color: '#111' }]}>{label}</Text></TouchableOpacity>
  );

  return (
    <SafeAreaView style={s.root} edges={['top']}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} accessibilityLabel="Back" style={{ padding: 4 }}><Ionicons name="chevron-back" size={26} color={colors.text} /></TouchableOpacity>
        <Text style={s.headerTitle}>Home activity</Text>
      </View>
      <View style={{ paddingHorizontal: 16 }}>
        <View style={s.search}>
          <Ionicons name="search" size={18} color={colors.textTertiary} />
          <TextInput value={search} onChangeText={setSearch} placeholder="Search, e.g. disarm, back door" placeholderTextColor={colors.textTertiary} style={s.searchInput} returnKeyType="search" />
          {!!search && <TouchableOpacity onPress={() => setSearch('')}><Ionicons name="close-circle" size={18} color={colors.textTertiary} /></TouchableOpacity>}
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
          {GROUPS.map(([g, label]) => <Chip key={label} on={group === g} label={label} onPress={() => setGroup(g)} />)}
        </ScrollView>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
          <Chip on={!person} label="Everyone" onPress={() => setPerson(null)} />
          {people.map((p) => <Chip key={p.id} on={person === p.id} label={p.name.split(' ')[0]} onPress={() => setPerson(person === p.id ? null : p.id)} />)}
        </ScrollView>
        <View style={s.dayRow}>
          <TouchableOpacity onPress={() => shiftDay(-1)} accessibilityLabel="Earlier day" style={s.dayBtn}><Ionicons name="chevron-back" size={20} color={colors.primary} /></TouchableOpacity>
          <TouchableOpacity onPress={() => setDay(null)} style={{ flex: 1 }}><Text style={s.dayText}>{day ? dayLabel(day) : 'Any day'}</Text></TouchableOpacity>
          <TouchableOpacity onPress={() => shiftDay(1)} accessibilityLabel="Later day" style={s.dayBtn} disabled={!day}><Ionicons name="chevron-forward" size={20} color={day ? colors.primary : colors.textTertiary} /></TouchableOpacity>
        </View>
      </View>

      {rows === null
        ? <View style={s.center}>{err ? <Text style={s.muted}>{err}</Text> : <ActivityIndicator color={colors.primary} />}</View>
        : (
          <FlatList
            data={items}
            keyExtractor={(i) => i.key}
            contentContainerStyle={{ padding: 16, paddingTop: 4, paddingBottom: 40 }}
            ListEmptyComponent={<Text style={[s.muted, { textAlign: 'center', marginTop: 30 }]}>Nothing matches.</Text>}
            onEndReachedThreshold={0.4}
            onEndReached={async () => { if (next && !more) { setMore(true); await load(next); setMore(false); } }}
            ListFooterComponent={more ? <ActivityIndicator color={colors.primary} style={{ marginTop: 10 }} /> : null}
            renderItem={({ item }) => (item.header
              ? <Text style={s.section}>{dayLabel(item.header)}</Text>
              : (
                <View style={s.row}>
                  <Ionicons name={ICON[item.kind] || 'ellipse-outline'} size={18} color={item.kind === 'error' || item.kind === 'security' ? colors.error : colors.primary} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.label}>{item.message}</Text>
                    {!!item.by && <Text style={s.muted}>by {item.by.split(' ')[0]}</Text>}
                  </View>
                  <Text style={s.time}>{new Date(item.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</Text>
                </View>
              ))}
          />
        )}
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  root: { flex: 1, backgroundColor: c.background },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 10 },
  headerTitle: { color: c.text, fontSize: 20, fontWeight: '700' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.surface, borderRadius: 12, paddingHorizontal: 12 },
  searchInput: { flex: 1, color: c.text, fontSize: 15, paddingVertical: 10 },
  chips: { gap: 6, paddingVertical: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, borderWidth: 1, borderColor: c.border },
  chipOn: { backgroundColor: c.primary, borderColor: c.primary },
  chipText: { color: c.text, fontSize: 13, fontWeight: '600' },
  dayRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.surface, borderRadius: 12, marginBottom: 4 },
  dayBtn: { padding: 10 },
  dayText: { color: c.text, textAlign: 'center', fontWeight: '600' },
  section: { color: c.textSecondary, fontSize: 13, fontWeight: '600', textTransform: 'uppercase', marginTop: 16, marginBottom: 6, letterSpacing: 0.5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: c.surface, borderRadius: 12, padding: 12, marginBottom: 6 },
  label: { color: c.text, fontSize: 15 },
  muted: { color: c.textSecondary, fontSize: 13 },
  time: { color: c.textTertiary, fontSize: 12 },
});
