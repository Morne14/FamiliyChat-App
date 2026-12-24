import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Alert, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { mailWidget, mailSnooze, mailTrash, jarvisDecide, jarvisNote, googleStatus } from '../../api/chat.api';
import { onColor } from '../../utils/onColor';
import { logError } from '../../utils/logger';
import JarvisApproval from './JarvisApproval';
import NoteModal from './NoteModal';

// "Emails that need you" on the dashboard: what the daily mail check found, one row each.
// Make task / Snooze / Dismiss act at once; Delete asks first, then moves the email to the Gmail Bin.
// A reply shows its wordings and waits for Approve. Nothing is sent without it.
const ago = (d) => {
  const h = Math.round((Date.now() - new Date(d).getTime()) / 3600000);
  if (h < 1) return 'Just now';
  if (h < 24) return `${h}h ago`;
  const days = Math.round(h / 24);
  return days === 1 ? 'Yesterday' : `${days} days ago`;
};

// only: when the card stands in for one chat digest, list just that digest's items (a handled one drops out).
export default function MailCard({ width, only }) {
  const { colors } = useTheme();
  const [rows, setRows] = useState(null);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(null);
  const [snooze, setSnooze] = useState(null);
  const [noteFor, setNoteFor] = useState(null);

  const load = useCallback(() => {
    mailWidget().then((r) => setRows(Array.isArray(r) ? r : [])).catch((e) => { logError('components/chat/MailCard.js', e); setRows([]); });
  }, []);
  useEffect(() => { googleStatus().then((g) => setConnected(!!g?.connected)).catch(() => {}); load(); }, [load]);

  const run = async (r, fn) => {
    setBusy(r.id);
    try { await fn(); setRows((x) => (x || []).filter((y) => y.id !== r.id)); }
    catch (e) { Alert.alert('Email', e.message || 'That didn’t work. Try again.'); load(); }
    finally { setBusy(null); setSnooze(null); }
  };
  const makeTask = (r) => run(r, async () => { await jarvisDecide(r.id, true); if (r.replyAction) await jarvisDecide(r.replyAction, false).catch(() => {}); });
  const dismiss = (r) => run(r, async () => { await jarvisDecide(r.id, false); if (r.replyAction) await jarvisDecide(r.replyAction, false).catch(() => {}); });
  const later = (r, days) => run(r, () => mailSnooze(r.id, days));
  const remove = (r) => Alert.alert('Delete this email?', `${r.from || 'Someone'}: ${r.subject || r.title}\n\nIt moves to your Gmail Bin, where you can get it back for 30 days.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Move to Bin', style: 'destructive', onPress: () => run(r, () => mailTrash(r.id)) },
  ]);
  const sendNote = async (r, t) => {
    try { await jarvisNote(r.id, t); Alert.alert('Jarvis', 'Sent. He will answer in this chat.'); }
    catch (e) { Alert.alert('Jarvis', e.message || 'Could not send the note'); throw e; }
  };
  if (rows === null) return only ? <ActivityIndicator style={{ margin: 12, alignSelf: 'flex-start' }} color={colors.primary} /> : null;
  if (!connected && !only) return null;
  const shown = only ? rows.filter((r) => only.includes(r.id)) : rows;
  const Btn = ({ icon, label, onPress, primary }) => (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={[s.btn, { borderColor: primary ? colors.primary : colors.border, backgroundColor: primary ? colors.primary : 'transparent' }]}>
      <Ionicons name={icon} size={15} color={primary ? onColor(colors.primary) : colors.text} />
      <Text style={[s.btnText, { color: primary ? onColor(colors.primary) : colors.text }]}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <View style={[s.card, { backgroundColor: colors.background, borderColor: colors.border, width }]}>
      <View style={s.head}>
        <View style={[s.tile, { backgroundColor: colors.primary + '22' }]}><Ionicons name="mail-outline" size={17} color={colors.primary} /></View>
        <Text style={[s.title, { color: colors.text }]}>Emails that need you</Text>
        {shown.length > 0 && <View style={[s.badge, { backgroundColor: colors.primary + '22' }]}><Text style={[s.badgeText, { color: colors.primary }]}>{shown.length}</Text></View>}
      </View>
      {shown.length === 0 && <Text style={[s.empty, { color: colors.textSecondary }]}>{only ? 'All handled ✓' : 'Nothing in your inbox needs you right now. Jarvis checks at 8:00, 12:00 and 17:00.'}</Text>}
      {shown.map((r, i) => (
        <View key={r.id} style={[s.row, i > 0 && { borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
          <View style={s.rowTop}>
            <Text style={[s.from, { color: colors.text }]} numberOfLines={1}>{r.from || 'Someone'}</Text>
            <Text style={[s.when, { color: colors.textSecondary }]}>{ago(r.at)}</Text>
          </View>
          <Text style={[s.what, { color: colors.textSecondary }]} numberOfLines={2}>{r.title}</Text>
          {!!r.subject && <Text style={[s.subj, { color: colors.textTertiary }]} numberOfLines={1}>{r.subject}</Text>}
          {r.replyAction && <JarvisApproval actionId={r.replyAction} canNote={false} />}
          {busy === r.id ? <ActivityIndicator style={{ marginTop: 8, alignSelf: 'flex-start' }} color={colors.primary} /> : (
            <View style={s.actions}>
              <Btn icon="checkbox-outline" label="Make task" onPress={() => makeTask(r)} />
              <Btn icon="time-outline" label="Snooze" onPress={() => setSnooze(snooze === r.id ? null : r.id)} />
              <Btn icon="close" label="Dismiss" onPress={() => dismiss(r)} />
              <Btn icon="trash-outline" label="Delete" onPress={() => remove(r)} />
              <Btn icon="create-outline" label="Something else" onPress={() => setNoteFor(r.id)} />
            </View>
          )}
          <NoteModal visible={noteFor === r.id} onClose={() => setNoteFor(null)} hint={`${r.from || 'Email'}: ${r.title}`} onSend={(t) => sendNote(r, t)} />
          {snooze === r.id && (
            <View style={s.actions}>
              <Btn icon="moon-outline" label="Tomorrow" onPress={() => later(r, 1)} />
              <Btn icon="moon-outline" label="In 3 days" onPress={() => later(r, 3)} />
              <Btn icon="moon-outline" label="Next week" onPress={() => later(r, 7)} />
            </View>
          )}
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 14, marginTop: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  tile: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontSize: 13, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase' },
  badge: { borderRadius: 9, paddingHorizontal: 7, paddingVertical: 1 },
  badgeText: { fontSize: 11, fontWeight: '800' },
  empty: { fontSize: 13, paddingVertical: 6 },
  row: { paddingVertical: 10 },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  from: { flex: 1, fontSize: 15, fontWeight: '700' },
  when: { fontSize: 11 },
  what: { fontSize: 13, marginTop: 2 },
  subj: { fontSize: 12, marginTop: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  btn: { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderRadius: 16, paddingVertical: 6, paddingHorizontal: 12 },
  btnText: { fontSize: 13, fontWeight: '600' },
  noteBox: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, marginTop: 8, borderWidth: 1, borderRadius: 14, padding: 6 },
  noteInput: { flex: 1, fontSize: 14, maxHeight: 110, paddingHorizontal: 6, paddingVertical: 4 },
  send: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 12 },
});
