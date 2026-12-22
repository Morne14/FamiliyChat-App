import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, Modal, ScrollView, Image, Keyboard, Platform, ActivityIndicator, StyleSheet, Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { compressImage } from '../../utils/imageCompress';
import { sendProblemReport } from '../../utils/errorReporter';

const MAX_SHOTS = 3;

// "Report a problem": write what is wrong, attach up to 3 screenshots (take a normal phone screenshot first, then pick it here).
// Goes to the developer with the app version, the screen and the recent app log. Screenshots are only opened when you ask.
// A Modal on Android is not resized by the keyboard, so the form pads itself by the keyboard height (same method as the email editor).
export default function ReportProblem({ visible, onClose, screenHint }) {
  const { colors } = useTheme();
  const [note, setNote] = useState('');
  const [shots, setShots] = useState([]);   // { uri, data }
  const [busy, setBusy] = useState(false);
  const [kb, setKb] = useState(0);
  const scroller = useRef(null);
  useEffect(() => {
    const a = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (e) => setKb(e.endCoordinates?.height || 0));
    const b = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKb(0));
    return () => { a.remove(); b.remove(); };
  }, []);
  useEffect(() => { if (visible) { setNote(''); setShots([]); } }, [visible]);

  const pick = async () => {
    try {
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, allowsMultipleSelection: true, selectionLimit: MAX_SHOTS - shots.length, quality: 1 });
      if (r.canceled || !r.assets?.length) return;
      setBusy(true);
      const added = [];
      for (const a of r.assets.slice(0, MAX_SHOTS - shots.length)) {
        const c = await compressImage(a.uri, a.mimeType || 'image/jpeg', { maxEdge: 1000, quality: 0.5 });
        const data = await FileSystem.readAsStringAsync(c.uri, { encoding: FileSystem.EncodingType.Base64 });
        if (data.length > 1400000) { Alert.alert('Screenshot', 'One of those is too large to send. Try a smaller one.'); continue; }
        added.push({ uri: c.uri, data, mime: c.mimeType === 'image/png' ? 'image/png' : 'image/jpeg' });
      }
      setShots((s) => [...s, ...added].slice(0, MAX_SHOTS));
    } catch (e) {
      Alert.alert('Screenshot', 'Could not open your photos. Try again.');
    } finally { setBusy(false); }
  };

  const send = async () => {
    if (!note.trim() && !shots.length) { Alert.alert('Report a problem', 'Write a short comment or add a screenshot first.'); return; }
    setBusy(true);
    try {
      await sendProblemReport({ note, shots: shots.map((s) => ({ mime: s.mime, data: s.data })), screen: screenHint });
      Alert.alert('Thanks', 'Your report was sent to the developer.');
      onClose();
    } catch (e) {
      Alert.alert('Could not send', e?.message || 'Check your connection and try again.');
    } finally { setBusy(false); }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: colors.background, paddingTop: Platform.OS === 'android' ? 28 : 0 }}>
        <View style={[st.bar, { borderColor: colors.border }]}>
          <TouchableOpacity onPress={onClose} accessibilityRole="button"><Text style={{ color: colors.text, fontSize: 16 }}>Cancel</Text></TouchableOpacity>
          <Text style={{ color: colors.text, fontWeight: '600', fontSize: 16 }}>Report a problem</Text>
          <TouchableOpacity onPress={send} disabled={busy} accessibilityRole="button" accessibilityLabel="Send report">
            {busy ? <ActivityIndicator color={colors.primary} /> : <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 16 }}>Send</Text>}
          </TouchableOpacity>
        </View>
        <ScrollView ref={scroller} contentContainerStyle={{ padding: 16, paddingBottom: 40 + kb }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          <Text style={[st.label, { color: colors.textSecondary }]}>What is wrong?</Text>
          <TextInput style={[st.input, { color: colors.text, borderColor: colors.border }]} value={note} onChangeText={setNote} multiline maxLength={1500}
            placeholder="e.g. the Approve button does nothing on the Dave email" placeholderTextColor={colors.textSecondary}
            onFocus={() => setTimeout(() => scroller.current?.scrollTo({ y: 0, animated: true }), 120)} accessibilityLabel="What is wrong" />
          <Text style={[st.label, { color: colors.textSecondary, marginTop: 16 }]}>Screenshots ({shots.length}/{MAX_SHOTS})</Text>
          <View style={st.thumbs}>
            {shots.map((s, i) => (
              <View key={i} style={st.thumbWrap}>
                <Image source={{ uri: s.uri }} style={[st.thumb, { borderColor: colors.border }]} />
                <TouchableOpacity accessibilityRole="button" accessibilityLabel="Remove screenshot" onPress={() => setShots((x) => x.filter((_, j) => j !== i))} style={st.x}>
                  <Ionicons name="close" size={14} color="#fff" />
                </TouchableOpacity>
              </View>
            ))}
            {shots.length < MAX_SHOTS && (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Add a screenshot" onPress={pick} disabled={busy} style={[st.add, { borderColor: colors.border }]}>
                <Ionicons name="image-outline" size={24} color={colors.text} />
                <Text style={{ color: colors.text, fontSize: 12, marginTop: 4 }}>Add</Text>
              </TouchableOpacity>
            )}
          </View>
          <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 14, lineHeight: 17 }}>
            Tip: take a normal phone screenshot of the problem first, then add it here.{'\n'}
            Sent with this report: the app version, which screen you were on and the recent app log. Screenshots can show names and emails, so only add ones you are happy to share. They are only opened when you ask me to.
          </Text>
        </ScrollView>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  bar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  label: { fontSize: 12, marginBottom: 6 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, minHeight: 130, textAlignVertical: 'top' },
  thumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  thumbWrap: { width: 96, height: 140 },
  thumb: { width: 96, height: 140, borderRadius: 10, borderWidth: 1 },
  x: { position: 'absolute', top: -6, right: -6, width: 22, height: 22, borderRadius: 11, backgroundColor: '#333', alignItems: 'center', justifyContent: 'center' },
  add: { width: 96, height: 140, borderRadius: 10, borderWidth: 1, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
});
