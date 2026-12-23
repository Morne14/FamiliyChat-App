import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, Modal, ScrollView, Keyboard, Platform, ActivityIndicator, StyleSheet, Alert } from 'react-native';
import { useTheme } from '../../contexts/ThemeContext';
import { jarvisEmailPreview, jarvisEmailEdit } from '../../api/chat.api';

// The meeting recap Jarvis drafted, drawn like the email will look, with an Edit button.
// What you save here is what gets sent: the real email is rebuilt from the same slots when you approve.
const OWNER_TAGS = [['#E6F1FB', '#0C447C'], ['#EEEDFE', '#3C3489'], ['#E1F5EE', '#085041'], ['#FBEAF0', '#72243E'], ['#FAEEDA', '#633806']];
const dueTag = (due) => {
  const m = String(due || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return [String(due || 'No date'), '#F3F4F6', '#374151'];
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])), n = new Date();
  const days = Math.round((+d - Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())) / 86400000);
  const label = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return days <= 2 ? [label, '#FCEBEB', '#791F1F'] : days <= 7 ? [label, '#FAEEDA', '#633806'] : [label, '#EAF3DE', '#27500A'];
};
const lines = (t) => String(t || '').split('\n').map((x) => x.trim()).filter(Boolean);
const toForm = (p) => {
  const r = p.recap || {};
  return {
    to: p.to || '', subject: p.subject || '', title: r.title || '', when: r.when || '', summary: r.summary || '',
    decisions: (r.decisions || []).join('\n'), actions: (r.actions || []).map((a) => `${a.text} | ${a.owner || 'Unassigned'} | ${a.due || ''}`).join('\n'),
    questions: (r.questions || []).join('\n'), next: r.next_meeting || '', attendees: (r.attendees || []).join(', '), from: r.from_name || '',
  };
};
const fromForm = (f) => ({
  to: f.to.trim(), subject: f.subject.trim(),
  recap: {
    title: f.title.trim(), when: f.when.trim(), summary: f.summary.trim(), attendees: f.attendees.split(',').map((x) => x.trim()).filter(Boolean),
    decisions: lines(f.decisions), questions: lines(f.questions), next_meeting: f.next.trim(), from_name: f.from.trim(),
    actions: lines(f.actions).map((l) => { const p = l.split('|').map((x) => x.trim()); return p.length >= 3 ? { text: p.slice(0, -2).join(' | '), owner: p[p.length - 2], due: p[p.length - 1] } : { text: p[0], owner: p[1] || 'Unassigned', due: '' }; }),
  },
});

export default function EmailPreview({ actionId, preview, onChanged }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const [kb, setKb] = useState(0);          // keyboard height: a Modal on Android is not resized by it, so the form makes its own room
  const scroller = useRef(null);
  const ys = useRef({});                    // where each field sits in the form, so the tapped one can be lifted above the keyboard
  useEffect(() => {
    const a = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (e) => setKb(e.endCoordinates?.height || 0));
    const b = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKb(0));
    return () => { a.remove(); b.remove(); };
  }, []);
  const r = preview.recap;
  const owners = [];
  (r.actions || []).forEach((a) => { if (!owners.includes(a.owner)) owners.push(a.owner); });
  const edit = () => { setF(toForm(preview)); setOpen(true); };
  const save = async () => {
    setBusy(true);
    try { await jarvisEmailEdit(actionId, fromForm(f)); setOpen(false); onChanged?.(); }
    catch (e) { Alert.alert('Email', e.message || 'Could not save the changes'); }
    finally { setBusy(false); }
  };
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const field = (k, label, multi, hint) => (
    <View key={k} style={{ marginBottom: 12 }} onLayout={(e) => { ys.current[k] = e.nativeEvent.layout.y; }}>
      <Text style={[st.label, { color: colors.textSecondary }]}>{label}</Text>
      <TextInput style={[st.input, { color: colors.text, borderColor: colors.border }, multi && { minHeight: 90, textAlignVertical: 'top' }]} value={f?.[k]} onChangeText={set(k)}
        onFocus={() => setTimeout(() => scroller.current?.scrollTo({ y: Math.max(0, (ys.current[k] || 0) - 12), animated: true }), 120)}
        multiline={!!multi} placeholder={hint} placeholderTextColor={colors.textSecondary} accessibilityLabel={label} />
    </View>
  );
  return (
    <View style={{ marginTop: 6 }}>
      <Text style={[st.meta, { color: colors.textSecondary }]}>{preview.account ? `From: ${preview.account}\n` : ''}To: {preview.to}{preview.cc ? `\nCc: ${preview.cc}` : ''}{'\n'}Subject: {preview.subject}</Text>
      <View style={st.card}>
        <View style={st.head}>
          <Text style={st.headSmall}>MEETING RECAP</Text>
          <Text style={st.headTitle}>{r.title}</Text>
          {!!(r.when || (r.attendees || []).length) && <Text style={st.headSub}>{[r.when, (r.attendees || []).length ? `Attendees: ${r.attendees.join(', ')}` : ''].filter(Boolean).join(' · ')}</Text>}
        </View>
        {!!r.summary && <Sec title="SUMMARY"><Text style={st.body}>{r.summary}</Text></Sec>}
        <Sec title="DECISIONS">{(r.decisions || []).length ? r.decisions.map((d, i) => <Text key={i} style={st.body}><Text style={{ color: '#0F6E56', fontWeight: '700' }}>✓ </Text>{d}</Text>) : <Text style={st.body}>None</Text>}</Sec>
        <Sec title={`ACTIONS (${(r.actions || []).length})`}>
          {(r.actions || []).length ? r.actions.map((a, i) => {
            const [oc, ot] = OWNER_TAGS[owners.indexOf(a.owner) % OWNER_TAGS.length]; const [dl, db, dt] = dueTag(a.due);
            return (
              <View key={i} style={st.actRow}>
                <Text style={[st.body, { marginBottom: 4 }]}>{a.text}</Text>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  <Text style={[st.tag, { backgroundColor: oc, color: ot }]}>{a.owner}</Text>
                  <Text style={[st.tag, { backgroundColor: db, color: dt }]}>{dl}</Text>
                </View>
              </View>
            );
          }) : <Text style={st.body}>None</Text>}
        </Sec>
        <Sec title="OPEN QUESTIONS">{(r.questions || []).length ? r.questions.map((q, i) => <Text key={i} style={st.body}>• {q}</Text>) : <Text style={st.body}>None</Text>}</Sec>
        <View style={st.next}><Text style={st.body}><Text style={{ fontWeight: '700' }}>Next meeting: </Text>{r.next_meeting || 'Not set'}</Text></View>
        <Text style={st.foot}>Reply to this email with any corrections.{r.from_name ? ` ${r.from_name}` : ''}</Text>
      </View>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Edit email" onPress={edit} style={[st.editBtn, { borderColor: colors.border }]}>
        <Text style={{ color: colors.text, fontWeight: '600', fontSize: 14 }}>✏️ Edit email</Text>
      </TouchableOpacity>
      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)} statusBarTranslucent>
        <View style={{ flex: 1, backgroundColor: colors.background }}>
          <View style={[st.bar, { borderColor: colors.border }]}>
            <TouchableOpacity onPress={() => setOpen(false)} accessibilityRole="button"><Text style={{ color: colors.text, fontSize: 16 }}>Cancel</Text></TouchableOpacity>
            <Text style={{ color: colors.text, fontWeight: '600', fontSize: 16 }}>Edit email</Text>
            <TouchableOpacity onPress={save} disabled={busy} accessibilityRole="button">{busy ? <ActivityIndicator color={colors.primary} /> : <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 16 }}>Save</Text>}</TouchableOpacity>
          </View>
          {f && (
            <ScrollView ref={scroller} contentContainerStyle={{ padding: 16, paddingBottom: 40 + kb }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
              {field('to', 'To', false, "name@company.com")}
              {field('subject', 'Subject', false, undefined)}
              {field('title', 'Meeting title', false, undefined)}
              {field('when', 'Date, time and length', false, "Thu 18 Dec 2026 · 10:00 · 45 min")}
              {field('attendees', 'Attendees (comma separated)', false, undefined)}
              {field('summary', 'Summary', true, undefined)}
              {field('decisions', 'Decisions (one per line)', true, undefined)}
              {field('actions', 'Actions (one per line: action | owner | YYYY-MM-DD)', true, "Send the template | Sam | 2026-12-19")}
              {field('questions', 'Open questions (one per line)', true, undefined)}
              {field('next', 'Next meeting', false, undefined)}
              {field('from', 'Signed', false, undefined)}
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>Save, then tap Approve in the chat to send exactly what you see.</Text>
            </ScrollView>
          )}
        </View>
      </Modal>
    </View>
  );
}

const Sec = ({ title, children }) => (<View style={st.sec}><Text style={st.secTitle}>{title}</Text>{children}</View>);

const st = StyleSheet.create({
  meta: { fontSize: 13, marginBottom: 6 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 4, overflow: 'hidden', borderWidth: 1, borderColor: '#E5E7EB' },
  head: { backgroundColor: '#1E3A5F', padding: 16 },
  headSmall: { color: '#B5D4F4', fontSize: 11, letterSpacing: 1 },
  headTitle: { color: '#FFFFFF', fontSize: 19, fontWeight: '700', marginTop: 3 },
  headSub: { color: '#B5D4F4', fontSize: 12, marginTop: 5 },
  sec: { paddingHorizontal: 16, paddingTop: 12 },
  secTitle: { color: '#1E3A5F', fontSize: 11, fontWeight: '700', letterSpacing: 1, marginBottom: 5 },
  body: { color: '#1F2937', fontSize: 14, lineHeight: 20, marginBottom: 3 },
  actRow: { borderBottomWidth: 1, borderBottomColor: '#E5E7EB', paddingVertical: 8 },
  tag: { fontSize: 12, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden' },
  next: { backgroundColor: '#F3F4F6', margin: 16, padding: 12 },
  foot: { backgroundColor: '#F3F4F6', color: '#6B7280', fontSize: 12, padding: 12 },
  editBtn: { alignSelf: 'flex-start', marginTop: 8, borderWidth: 1, borderRadius: 16, paddingVertical: 7, paddingHorizontal: 16 },
  bar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, paddingTop: 40, borderBottomWidth: 1 },
  label: { fontSize: 12, marginBottom: 4 },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 15 },
});
