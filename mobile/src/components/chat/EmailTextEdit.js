import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, Modal, ScrollView, Keyboard, Platform, ActivityIndicator, StyleSheet, Alert } from 'react-native';
import { useTheme } from '../../contexts/ThemeContext';
import { jarvisEmailTextEdit } from '../../api/chat.api';

// Full-screen editor for an ordinary email/reply Jarvis drafted. A Modal on Android is not resized by the keyboard,
// so the form pads itself by the keyboard height and lifts the tapped field into view (same method as the recap editor).
export default function EmailTextEdit({ actionId, preview, onChanged }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const [kb, setKb] = useState(0);
  const scroller = useRef(null);
  const ys = useRef({});
  useEffect(() => {
    const a = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (e) => setKb(e.endCoordinates?.height || 0));
    const b = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKb(0));
    return () => { a.remove(); b.remove(); };
  }, []);
  const edit = () => { setF({ to: preview.to || '', subject: preview.subject || '', body: preview.body || '' }); setOpen(true); };
  const save = async () => {
    setBusy(true);
    try { await jarvisEmailTextEdit(actionId, f.to.trim(), f.subject.trim(), f.body); setOpen(false); onChanged?.(); }
    catch (e) { Alert.alert('Email', e.message || 'Could not save the changes'); }
    finally { setBusy(false); }
  };
  const field = (k, label, multi) => (
    <View key={k} style={{ marginBottom: 14 }} onLayout={(e) => { ys.current[k] = e.nativeEvent.layout.y; }}>
      <Text style={[st.label, { color: colors.textSecondary }]}>{label}</Text>
      <TextInput style={[st.input, { color: colors.text, borderColor: colors.border }, multi && { minHeight: 220, textAlignVertical: 'top' }]}
        value={f?.[k]} onChangeText={(v) => setF((x) => ({ ...x, [k]: v }))} multiline={!!multi} accessibilityLabel={label}
        autoCapitalize={k === 'to' ? 'none' : 'sentences'} keyboardType={k === 'to' ? 'email-address' : 'default'}
        onFocus={() => setTimeout(() => scroller.current?.scrollTo({ y: Math.max(0, (ys.current[k] || 0) - 12), animated: true }), 120)} />
    </View>
  );
  return (
    <View>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Edit email" onPress={edit} style={[st.editBtn, { borderColor: colors.border }]}>
        <Text style={{ color: colors.text, fontWeight: '600', fontSize: 14 }}>✏️ Edit email</Text>
      </TouchableOpacity>
      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)} statusBarTranslucent>
        <View style={{ flex: 1, backgroundColor: colors.background, paddingTop: Platform.OS === 'android' ? 28 : 0 }}>
          <View style={[st.bar, { borderColor: colors.border }]}>
            <TouchableOpacity onPress={() => setOpen(false)} accessibilityRole="button"><Text style={{ color: colors.text, fontSize: 16 }}>Cancel</Text></TouchableOpacity>
            <Text style={{ color: colors.text, fontWeight: '600', fontSize: 16 }}>Edit email</Text>
            <TouchableOpacity onPress={save} disabled={busy} accessibilityRole="button">{busy ? <ActivityIndicator color={colors.primary} /> : <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 16 }}>Save</Text>}</TouchableOpacity>
          </View>
          {f && (
            <ScrollView ref={scroller} contentContainerStyle={{ padding: 16, paddingBottom: 40 + kb }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
              {field('to', 'To', false)}
              {field('subject', 'Subject', false)}
              {field('body', 'Message', true)}
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>Save, then tap Approve in the chat to send exactly what you see.</Text>
            </ScrollView>
          )}
        </View>
      </Modal>
    </View>
  );
}

const st = StyleSheet.create({
  editBtn: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: 16, paddingVertical: 7, paddingHorizontal: 14, marginTop: 8 },
  bar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  label: { fontSize: 12, marginBottom: 4 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15 },
});
