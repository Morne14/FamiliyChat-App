import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useTheme } from '../../contexts/ThemeContext';

// The morning brief as a card: greeting, day summary, quote, then one tidy block per section.
const TONE = { schedule: '#60a5fa', todo: '#4ade80', overdue: '#f87171', reminders: '#fbbf24', dinner: '#fb923c', tomorrow: '#a78bfa' };
const DOT = { 3: '#ef4444', 2: '#f59e0b', 1: '#3b82f6' };

export default function BriefCard({ brief, width }) {
  const { colors } = useTheme();
  const b = brief;
  return (
    <View style={[s.card, { backgroundColor: colors.background, borderColor: colors.border, width }]}>
      <View style={[s.top, { borderBottomColor: colors.border }]}>
        <Text style={s.sun}>{b.week ? '📊' : '☀️'}</Text>
        <View style={{ flex: 1 }}>
          <Text style={[s.hello, { color: colors.text }]}>{b.week ? `Your week, ${b.name}` : `Good morning, ${b.name}`}</Text>
          <Text style={[s.date, { color: colors.textSecondary }]}>{b.date}</Text>
        </View>
      </View>
      {b.chips.length > 0 && (
        <View style={s.chips}>
          {b.chips.map((c) => {
            const bad = /overdue/.test(c);
            return <View key={c} style={[s.chip, { backgroundColor: bad ? '#f8717126' : colors.surface }]}><Text style={[s.chipText, { color: bad ? '#f87171' : colors.text }]}>{c}</Text></View>;
          })}
        </View>
      )}
      {!!b.quote && (
        <View style={[s.quote, { borderLeftColor: colors.primary }]}>
          <Text style={[s.quoteText, { color: colors.textSecondary }]}>{b.quote}</Text>
        </View>
      )}
      {b.sections.map((sec, i) => {
        const wide = sec.rows.some((r) => r.when.length > 7) ? 92 : 56;
        const anyWhen = sec.rows.some((r) => !!r.when);
        return (
        <View key={i} style={s.sec}>
          <View style={s.secHead}>
            <View style={[s.icon, { backgroundColor: TONE[sec.kind] + '2e' }]}><Text style={{ fontSize: 13 }}>{sec.icon}</Text></View>
            <Text style={[s.secTitle, { color: sec.kind === 'overdue' ? '#f87171' : colors.text }]}>{sec.title}</Text>
            {sec.count != null && <View style={[s.badge, { backgroundColor: TONE[sec.kind] + '2e' }]}><Text style={[s.badgeText, { color: TONE[sec.kind] }]}>{sec.count}</Text></View>}
          </View>
          {sec.rows.map((r, j) => (
            <View key={j} style={[s.row, j > 0 && { borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
              {anyWhen && <Text style={[s.when, { width: wide, color: TONE[sec.kind] }]} numberOfLines={1}>{r.when}</Text>}
              <Text style={[s.rowTitle, { color: colors.text }]}>{r.title}</Text>
              {r.prio > 0 && <View style={[s.prio, { backgroundColor: DOT[r.prio] }]} />}
            </View>
          ))}
          {sec.notes.map((n, k) => <Text key={k} style={[s.note, { color: colors.textTertiary }]}>{n}</Text>)}
        </View>
        );
      })}
      {!!b.empty && <Text style={[s.empty, { color: colors.textSecondary }]}>{b.empty}</Text>}
    </View>
  );
}

const s = StyleSheet.create({
  card: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 14, maxWidth: '100%' },
  top: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  sun: { fontSize: 30 },
  hello: { fontFamily: 'InstrumentSerif', fontSize: 24, lineHeight: 28 },
  date: { fontSize: 13, marginTop: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  chip: { borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 },
  chipText: { fontSize: 12, fontWeight: '700' },
  quote: { borderLeftWidth: 3, paddingLeft: 10, marginTop: 12 },
  quoteText: { fontSize: 14, fontStyle: 'italic', lineHeight: 20 },
  sec: { marginTop: 16 },
  secHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  icon: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  secTitle: { fontSize: 13, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase' },
  badge: { borderRadius: 9, paddingHorizontal: 7, paddingVertical: 1 },
  badgeText: { fontSize: 11, fontWeight: '800' },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, gap: 10 },
  when: { width: 52, fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  rowTitle: { flex: 1, fontSize: 15, lineHeight: 20 },
  prio: { width: 8, height: 8, borderRadius: 4 },
  note: { fontSize: 12, marginTop: 4 },
  empty: { fontSize: 15, marginTop: 16 },
});
