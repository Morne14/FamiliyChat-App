import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useTheme } from '../../contexts/ThemeContext';

const TONE = { schedule: '#60a5fa', todo: '#4ade80', overdue: '#f87171', reminders: '#fbbf24', tomorrow: '#a78bfa', dinner: '#fb923c' };

export function NoticeCard({ n, width, children }) {
  const { colors } = useTheme();
  const c = TONE[n.tone] || colors.primary;
  return (
    <View style={[s.card, { backgroundColor: colors.background, borderColor: colors.border, width }]}>
      <View style={s.head}>
        <View style={[s.icon, { backgroundColor: c + '2e' }]}><Text style={{ fontSize: 15 }}>{n.icon}</Text></View>
        <Text style={[s.title, { color: n.tone === 'overdue' ? '#f87171' : colors.text }]} numberOfLines={2}>{n.title}</Text>
      </View>
      {n.body.map((b, i) => <Text key={i} style={[s.body, { color: colors.text }]}>{b}</Text>)}
      {n.rows.map((r, i) => (
        <View key={i} style={[s.row, i > 0 && { borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
          {!!r.when && <Text style={[s.when, { color: c }]}>{r.when}</Text>}
          <Text style={[s.rowText, { color: colors.text }]}>{r.title}</Text>
        </View>
      ))}
      {n.paras.map((p, i) => <Text key={i} style={[s.para, { color: colors.textSecondary }]}>{p}</Text>)}
      {children}
    </View>
  );
}

// small muted line for "expired", "cancelled" and similar
export function SystemLine({ text }) {
  const { colors } = useTheme();
  return <Text style={{ color: colors.textSecondary, fontSize: 13, fontStyle: 'italic' }}>{text}</Text>;
}

const s = StyleSheet.create({
  card: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 14, maxWidth: '100%' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  icon: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontSize: 13, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase' },
  body: { fontSize: 16, lineHeight: 22, marginTop: 8 },
  row: { flexDirection: 'row', gap: 10, paddingVertical: 7, marginTop: 2 },
  when: { width: 48, fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  rowText: { flex: 1, fontSize: 15, lineHeight: 20 },
  para: { fontSize: 13, lineHeight: 19, marginTop: 8 },
});
