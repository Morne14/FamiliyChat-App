import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, ActivityIndicator, StyleSheet, Alert, Switch } from 'react-native';
import NoteModal from './NoteModal';
import { useTheme } from '../../contexts/ThemeContext';
import { jarvisDecide, jarvisNote, jarvisActionStatus, jarvisActionLabel, jarvisEmailPreview, jarvisEmailPick, jarvisRecapTasksSet, jarvisTaskSnooze } from '../../api/chat.api';
import EmailPreview from './EmailPreview';
import EmailTextEdit from './EmailTextEdit';
import { onColor } from '../../utils/onColor';

const DONE_TEXT = { done: '✓ Approved', cancelled: 'Cancelled', expired: 'Expired', denied: 'Not allowed', failed: 'Didn’t work' };

// Decided requests, so a redrawn bubble shows the outcome at once; the server is asked as well (after a restart).
const known = new Map();
// What the main button says, when it isn't plain "Approve" (e.g. "Move to tomorrow"); '' = Approve.
const labels = new Map();

// Approve / Cancel under a Jarvis reply that wants to do something (e.g. add a calendar event, send an email).
// Only the person who asked can decide; the server checks that and the time limit.
// ✏️ (canNote): tell Jarvis what else to do about this item, e.g. "reply saying yes" or "make it shorter".
export default function JarvisApproval({ actionId, canNote }) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(() => known.get(actionId) || null);
  useEffect(() => {
    if (known.has(actionId)) return undefined;
    let on = true;
    jarvisActionStatus(actionId).then((v) => { if (v && v !== 'pending') { known.set(actionId, v); if (on) setStatus(v); } }).catch(() => {});
    return () => { on = false; };
  }, [actionId]);
  const [label, setLabel] = useState(() => labels.get(actionId) || '');
  useEffect(() => {
    if (known.has(actionId) || labels.has(actionId)) return undefined;
    let on = true;
    jarvisActionLabel(actionId).then((v) => { labels.set(actionId, v || ''); if (on && v) setLabel(v); }).catch(() => {});
    return () => { on = false; };
  }, [actionId]);
  const [email, setEmail] = useState(null);
  // Approve waits until we know whether this sends an email, so nobody approves one without seeing who it goes to
  const [check, setCheck] = useState('loading');
  const loadEmail = () => jarvisEmailPreview(actionId).then((p) => { if (p?.recap || p?.body || p?.to) setEmail(p); setCheck('ok'); }).catch(() => setCheck((c) => (c === 'ok' ? c : 'error')));
  useEffect(() => { if (!known.has(actionId)) loadEmail(); }, [actionId]);
  const [noteOpen, setNoteOpen] = useState(false);
  const [noted, setNoted] = useState(false);
  const decide = async (approve) => {
    setBusy(true);
    try { const r = await jarvisDecide(actionId, approve); const v = r?.status || 'done'; known.set(actionId, v); setStatus(v); }
    catch (e) { setStatus(/not found/i.test(e.message) ? 'other' : 'failed'); }
    finally { setBusy(false); }
  };
  const snooze = async () => {
    setBusy(true);
    try { const r = await jarvisTaskSnooze(actionId); const v = r?.status || 'done'; known.set(actionId, v); setStatus(v); }
    catch (e) { Alert.alert('Jarvis', e.message || 'Could not move it'); }
    finally { setBusy(false); }
  };
  const meeting = label === 'Add meeting notes';
  const sendNote = async (t) => {
    try { await jarvisNote(actionId, t); setNoted(true); if (meeting) { known.set(actionId, 'done'); setStatus('done'); } }
    catch (e) { Alert.alert('Jarvis', /not found/i.test(e.message) ? 'Only the person who asked can add a note.' : e.message || 'Could not send the note'); throw e; }
  };
  if (status) return <Text style={[st.result, { color: colors.textSecondary }]}>{status === 'other' ? 'Only the person who asked can approve this' : DONE_TEXT[status] || status}</Text>;
  return (
    <View>
      {email && email.status === 'pending' && email.recap && <EmailPreview actionId={actionId} preview={email} onChanged={loadEmail} />}
      {email && email.status === 'pending' && email.recap && email.mineCount > 0 && (
        <View style={st.tasksRow}>
          <Text style={[st.tasksText, { color: colors.text }]}>Also add my {email.mineCount} {email.mineCount === 1 ? 'action' : 'actions'} to my tasks when it’s sent</Text>
          <Switch value={email.makeTasks !== false} onValueChange={(v) => { setEmail((e) => ({ ...e, makeTasks: v })); jarvisRecapTasksSet(actionId, v).catch(() => loadEmail()); }}
            accessibilityLabel="Add my actions to my tasks" />
        </View>
      )}
      {email && email.status === 'pending' && !email.recap && (
        <View style={[st.opts, { borderColor: colors.border }]}>
          <Text style={[st.optsMeta, { color: colors.textSecondary }]}>
            {email.account ? `From: ${email.account}\n` : ''}To: <Text style={{ color: colors.text, fontWeight: '700' }}>{email.to}</Text>
            {email.cc ? <Text>{'\n'}Cc: <Text style={{ color: colors.text, fontWeight: '700' }}>{email.cc}</Text></Text> : null}
            {'\n'}Subject: {email.subject || '(no subject)'}
          </Text>
          <Text style={[st.optsBody, { color: colors.text }]}>{email.body}</Text>
          {email.options?.length > 0 && <View style={st.chips}>
            {(email.options || []).map((o, i) => (
              <TouchableOpacity key={i} accessibilityRole="button" accessibilityLabel={`Use the ${o.label} wording`}
                onPress={() => jarvisEmailPick(actionId, i).then(loadEmail).catch((e) => Alert.alert('Jarvis', e.message || 'Could not change the wording'))}
                style={[st.chip, { borderColor: email.pick === i ? colors.primary : colors.border, backgroundColor: email.pick === i ? colors.primary : 'transparent' }]}>
                <Text style={{ color: email.pick === i ? onColor(colors.primary) : colors.text, fontSize: 13, fontWeight: '600' }}>{o.label}</Text>
              </TouchableOpacity>
            ))}
          </View>}
        </View>
      )}
      {check === 'error' && (
        <TouchableOpacity accessibilityRole="button" onPress={() => { setCheck('loading'); loadEmail(); }}>
          <Text style={[st.result, { color: colors.textSecondary }]}>Couldn’t load the details. Tap to try again.</Text>
        </TouchableOpacity>
      )}
      {email && email.status === 'pending' && !email.recap && !!email.body && <EmailTextEdit actionId={actionId} preview={email} onChanged={loadEmail} />}
      <View style={st.row}>
        {busy ? <ActivityIndicator color={colors.primary} /> : (
          <>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel={label || 'Approve'} disabled={check !== 'ok'} style={[st.btn, { backgroundColor: colors.primary, opacity: check === 'ok' ? 1 : 0.5 }]} onPress={() => (meeting ? setNoteOpen(true) : decide(true))}>
              <Text style={[st.btnText, { color: onColor(colors.primary) }]}>{label || 'Approve'}</Text>
            </TouchableOpacity>
            {label === 'Mark done' && (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Move it one hour" style={[st.btn, { borderWidth: 1, borderColor: colors.border }]} onPress={snooze}>
                <Ionicons name="time-outline" size={15} color={colors.text} /><Text style={[st.btnText, { color: colors.text }]}>In 1 hour</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity accessibilityRole="button" style={[st.btn, { borderWidth: 1, borderColor: colors.border }]} onPress={() => decide(false)}>
              <Ionicons name="close" size={15} color={colors.text} /><Text style={[st.btnText, { color: colors.text }]}>Cancel</Text>
            </TouchableOpacity>
            {canNote && !email && !meeting && (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Add a note for Jarvis" style={[st.btn, st.noteBtn, { borderColor: colors.border }]} onPress={() => setNoteOpen((x) => !x)}>
                <Ionicons name="create-outline" size={15} color={colors.text} /><Text style={[st.btnText, { color: colors.text }]}>Something else</Text>
              </TouchableOpacity>
            )}
          </>
        )}
      </View>
      {noted && <Text style={[st.result, { color: colors.textSecondary }]}>✏️ Sent to Jarvis</Text>}
      <NoteModal visible={noteOpen} onClose={() => setNoteOpen(false)} onSend={sendNote}
        {...(meeting ? { title: 'Meeting notes', placeholder: 'Paste or type your notes. I’ll turn the actions into tasks.', maxLength: 8000 } : {})} />
    </View>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  tasksRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 8 },
  tasksText: { flex: 1, fontSize: 13 },
  opts: { borderWidth: 1, borderRadius: 12, padding: 10, marginTop: 8 },
  optsMeta: { fontSize: 12, marginBottom: 6 },
  optsBody: { fontSize: 14, lineHeight: 20 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  chip: { borderWidth: 1, borderRadius: 14, paddingVertical: 5, paddingHorizontal: 12 },
  btn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 7, paddingHorizontal: 14, borderRadius: 16 },
  noteBtn: { borderWidth: 1, paddingHorizontal: 12 },
  btnText: { color: '#fff', fontWeight: '600', fontSize: 14 },
  result: { marginTop: 6, fontSize: 13, fontStyle: 'italic' },
  noteBox: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, marginTop: 8, borderWidth: 1, borderRadius: 14, padding: 6, minWidth: 220 },
  input: { flex: 1, fontSize: 14, maxHeight: 110, paddingHorizontal: 6, paddingVertical: 4 },
  send: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 12 },
});
