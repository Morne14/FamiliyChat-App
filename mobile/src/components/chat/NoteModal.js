import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, Modal, Keyboard, Platform, ActivityIndicator, StyleSheet } from 'react-native';
import { useTheme } from '../../contexts/ThemeContext';
import { onColor } from '../../utils/onColor';

// "✏️ Something else": a full-screen box to tell Jarvis what else to do with an item. One shared component, so every pencil
// behaves the same: it opens on its own screen and pads itself by the keyboard height (a Modal on Android is not resized by
// the keyboard), so you can always see what you type.
export default function NoteModal({ visible, onClose, onSend, title = 'Something else', hint, placeholder = 'e.g. reply saying yes · move it to Friday · archive it', maxLength = 1000 }) {
  const { colors } = useTheme();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [kb, setKb] = useState(0);
  useEffect(() => {
    const a = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (e) => setKb(e.endCoordinates?.height || 0));
    const b = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKb(0));
    return () => { a.remove(); b.remove(); };
  }, []);
  useEffect(() => { if (visible) setText(''); }, [visible]);
  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    try { await onSend(t); onClose(); } catch { /* the caller shows its own error and the text stays so nothing is lost */ }
    finally { setBusy(false); }
  };
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: colors.background, paddingTop: Platform.OS === 'android' ? 28 : 0, paddingBottom: kb }}>
        <View style={[s.bar, { borderColor: colors.border }]}>
          <TouchableOpacity onPress={onClose} accessibilityRole="button"><Text style={{ color: colors.text, fontSize: 16 }}>Cancel</Text></TouchableOpacity>
          <Text style={{ color: colors.text, fontWeight: '600', fontSize: 16 }}>{title}</Text>
          <TouchableOpacity onPress={send} disabled={busy || !text.trim()} accessibilityRole="button" accessibilityLabel="Send to Jarvis">
            {busy ? <ActivityIndicator color={colors.primary} /> : <Text style={{ color: text.trim() ? colors.primary : colors.textTertiary, fontWeight: '700', fontSize: 16 }}>Send</Text>}
          </TouchableOpacity>
        </View>
        <View style={{ padding: 16, flex: 1 }}>
          {!!hint && <Text style={{ color: colors.textSecondary, fontSize: 13, marginBottom: 8 }} numberOfLines={3}>{hint}</Text>}
          <TextInput
            style={[s.input, { color: colors.text, borderColor: colors.border }]} value={text} onChangeText={setText} autoFocus multiline maxLength={maxLength}
            placeholder={placeholder} placeholderTextColor={colors.textSecondary} textAlignVertical="top" accessibilityLabel="Note for Jarvis"
          />
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, borderWidth: 1, borderRadius: 14, padding: 12, fontSize: 16, minHeight: 120 },
});
