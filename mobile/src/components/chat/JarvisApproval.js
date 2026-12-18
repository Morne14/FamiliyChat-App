import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, ActivityIndicator, StyleSheet, Alert } from 'react-native';
import { useTheme } from '../../contexts/ThemeContext';
import { jarvisDecide, jarvisNote, jarvisActionStatus, jarvisEmailPreview } from '../../api/chat.api';
import EmailPreview from './EmailPreview';

const DONE_TEXT = { done: '✓ Approved', cancelled: 'Cancelled', expired: 'Expired', denied: 'Not allowed', failed: 'Didn’t work' };

// Decided requests, so a redrawn bubble shows the outcome at once; the server is asked as well (after a restart).
const known = new Map();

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
  const [email, setEmail] = useState(null);
  const loadEmail = () => jarvisEmailPreview(actionId).then((p) => { if (p?.recap) setEmail(p); }).catch(() => {});
  useEffect(() => { if (!known.has(actionId)) loadEmail(); }, [actionId]);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  const [noted, setNoted] = useState(false);
  const decide = async (approve) => {
    setBusy(true);
    try { const r = await jarvisDecide(actionId, approve); const v = r?.status || 'done'; known.set(actionId, v); setStatus(v); }
    catch (e) { setStatus(/not found/i.test(e.message) ? 'other' : 'failed'); }
    finally { setBusy(false); }
  };
  const sendNote = async () => {
    const t = note.trim();
    if (!t) return;
    setBusy(true);
    try { await jarvisNote(actionId, t); setNoted(true); setNoteOpen(false); setNote(''); }
    catch (e) { Alert.alert('Jarvis', /not found/i.test(e.message) ? 'Only the person who asked can add a note.' : e.message || 'Could not send the note'); }
    finally { setBusy(false); }
  };
  if (status) return <Text style={[st.result, { color: colors.textSecondary }]}>{status === 'other' ? 'Only the person who asked can approve this' : DONE_TEXT[status] || status}</Text>;
  return (
    <View>
      {email && email.status === 'pending' && <EmailPreview actionId={actionId} preview={email} onChanged={loadEmail} />}
      <View style={st.row}>
        {busy ? <ActivityIndicator color={colors.primary} /> : (
          <>
            <TouchableOpacity accessibilityRole="button" style={[st.btn, { backgroundColor: colors.primary }]} onPress={() => decide(true)}>
              <Text style={st.btnText}>Approve</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" style={[st.btn, { borderWidth: 1, borderColor: colors.border }]} onPress={() => decide(false)}>
              <Text style={[st.btnText, { color: colors.text }]}>Cancel</Text>
            </TouchableOpacity>
            {canNote && (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Add a note for Jarvis" style={[st.btn, st.noteBtn, { borderColor: colors.border }]} onPress={() => setNoteOpen((x) => !x)}>
                <Text style={[st.btnText, { color: colors.text }]}>✏️</Text>
              </TouchableOpacity>
            )}
          </>
        )}
      </View>
      {noted && !noteOpen && <Text style={[st.result, { color: colors.textSecondary }]}>✏️ Sent to Jarvis</Text>}
      {noteOpen && (
        <View style={[st.noteBox, { borderColor: colors.border }]}>
          <TextInput
            style={[st.input, { color: colors.text }]} value={note} onChangeText={setNote} autoFocus multiline maxLength={1000}
            placeholder="e.g. reply saying yes · move it to Friday · archive it" placeholderTextColor={colors.textSecondary}
            accessibilityLabel="Note for Jarvis"
          />
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Send note" onPress={sendNote} disabled={busy || !note.trim()}
            style={[st.send, { backgroundColor: note.trim() ? colors.primary : colors.border }]}>
            <Text style={st.btnText}>Send</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8, marginTop: 8 },
  btn: { paddingVertical: 7, paddingHorizontal: 16, borderRadius: 16 },
  noteBtn: { borderWidth: 1, paddingHorizontal: 12 },
  btnText: { color: '#fff', fontWeight: '600', fontSize: 14 },
  result: { marginTop: 6, fontSize: 13, fontStyle: 'italic' },
  noteBox: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, marginTop: 8, borderWidth: 1, borderRadius: 14, padding: 6, minWidth: 220 },
  input: { flex: 1, fontSize: 14, maxHeight: 110, paddingHorizontal: 6, paddingVertical: 4 },
  send: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 12 },
});
