import React, { useState } from 'react';
import { View, Text, TouchableOpacity, TextInput, Image, ActivityIndicator, ScrollView, Alert, StyleSheet, Pressable, useWindowDimensions } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import Sheet from './Sheet';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import { boardUpload, boardPhotoLookup, boardImportRemote } from '../../api/boards.api';
import { logError } from '../../utils/logger';

// Adds pictures to a board: from the phone's photos, the camera, a web link, or (parents) a search.
// onAdded([{ url, width, height, credit? }])
export default function AddPhotoSheet({ visible, onClose, onAdded, mode: startMode, forBackground }) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const { width: winW } = useWindowDimensions();
  const tile = Math.floor((Math.min(winW, 640) - 36 - 16) / 3);   // 3 across inside the sheet's 18dp padding
  const [mode, setMode] = useState(startMode || null);       // null | 'link' | 'search'
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState([]);
  const [err, setErr] = useState('');
  const reset = () => { setMode(startMode || null); setText(''); setResults([]); setErr(''); setBusy(false); };
  const close = () => { reset(); onClose(); };

  const fromAssets = async (assets) => {
    setBusy(true);
    try {
      const out = [];
      for (const a of assets) out.push({ url: await boardUpload(a.uri, a.mimeType || 'image/jpeg'), width: a.width || 4, height: a.height || 3 });
      onAdded(out); close();
    } catch (e) { logError('board photo', e); Alert.alert('Could not add the photo', e.message || 'Try again'); setBusy(false); }
  };
  const library = async () => {
    const p = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!p.granted) return Alert.alert('Photos', 'Allow photo access in Settings to add pictures.');
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, allowsMultipleSelection: !forBackground, selectionLimit: forBackground ? 1 : 10, quality: 0.9 });
    if (!r.canceled) fromAssets(r.assets);
  };
  const camera = async () => {
    const p = await ImagePicker.requestCameraPermissionsAsync();
    if (!p.granted) return Alert.alert('Camera', 'Allow camera access in Settings to take a picture.');
    const r = await ImagePicker.launchCameraAsync({ quality: 0.9 });
    if (!r.canceled) fromAssets(r.assets);
  };
  const lookup = async () => {
    const q = text.trim();
    if (!q) return;
    setBusy(true); setErr(''); setResults([]);
    try { const got = await boardPhotoLookup(mode === 'search' ? { search: q } : { url: q }); setResults(got); if (!got.length) setErr('No pictures found. Try different words.'); }
    catch (e) { setErr(e.message || 'Could not find pictures'); }
    setBusy(false);
  };
  const pick = async (img) => {
    setBusy(true); setErr('');
    try {
      const got = await boardImportRemote(img.url);
      onAdded([{ ...got, credit: img.credit || undefined }]); close();
    } catch (e) { setErr(e.message || 'Could not add that picture'); setBusy(false); }
  };

  const Row = ({ icon, label, sub, onPress }) => (
    <TouchableOpacity onPress={onPress} style={[s.row, { backgroundColor: colors.surface }]} accessibilityRole="button" accessibilityLabel={label}>
      <View style={[s.ico, { backgroundColor: colors.primary + '22' }]}><Ionicons name={icon} size={22} color={colors.primary} /></View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.text, fontSize: 16, fontWeight: '600' }}>{label}</Text>
        {sub ? <Text style={{ color: colors.textSecondary, fontSize: 13, marginTop: 1 }}>{sub}</Text> : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.textTertiary} />
    </TouchableOpacity>
  );

  return (
    <Sheet visible={visible} onClose={close} tall title={mode === 'link' ? 'Picture from a link' : mode === 'search' ? 'Find a picture' : forBackground ? 'Background picture' : 'Add a picture'}>
      {busy && !results.length ? <ActivityIndicator color={colors.primary} style={{ marginVertical: 24 }} /> : null}
      {!mode && !busy && (
        <View style={{ gap: 10 }}>
          <Row icon="images-outline" label="Photo library" sub={forBackground ? 'Pick one' : 'Pick one or several'} onPress={library} />
          <Row icon="camera-outline" label="Take a photo" onPress={camera} />
          {!forBackground && <Row icon="link-outline" label="From a link" sub="Pinterest, Instagram, a holiday site, any web page" onPress={() => setMode('link')} />}
          {!forBackground && !user?.isChild && <Row icon="sparkles-outline" label="Find me a picture" sub="Describe it: “white beach house”. Free photos." onPress={() => setMode('search')} />}
        </View>
      )}
      {!!mode && (
        <View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TextInput value={text} onChangeText={setText} autoFocus autoCapitalize="none" autoCorrect={mode === 'search'} keyboardType={mode === 'link' ? 'url' : 'default'}
              placeholder={mode === 'link' ? 'Paste a link' : 'What picture do you want?'} placeholderTextColor={colors.textTertiary} onSubmitEditing={lookup} returnKeyType="search"
              style={{ flex: 1, backgroundColor: colors.surface, color: colors.text, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11, fontSize: 16 }} />
            <TouchableOpacity onPress={lookup} style={{ backgroundColor: colors.primary, borderRadius: 12, paddingHorizontal: 16, justifyContent: 'center' }} accessibilityLabel={mode === 'link' ? 'Look up' : 'Search'}>
              <Ionicons name="search" size={20} color="#fff" />
            </TouchableOpacity>
          </View>
          {!!err && <Text style={{ color: colors.error, marginTop: 10 }}>{err}</Text>}
          {busy && <ActivityIndicator color={colors.primary} style={{ marginVertical: 16 }} />}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 12, marginHorizontal: -4 }}>
            {results.map((r, i) => (
              <Pressable key={r.url + i} onPress={() => !busy && pick(r)} style={{ width: tile, height: tile, margin: 4, borderRadius: 12, overflow: 'hidden', backgroundColor: colors.surface }} accessibilityLabel={r.title || 'Use this picture'}>
                <Image source={{ uri: r.thumb }} style={StyleSheet.absoluteFill} resizeMode="cover" />
              </Pressable>
            ))}
          </View>
          {mode === 'search' && results.length > 0 && <Text style={{ color: colors.textTertiary, fontSize: 12, marginTop: 10 }}>Free-to-use photos (Openverse). The photographer’s credit is kept with the picture.</Text>}
          {!startMode && <TouchableOpacity onPress={() => { setMode(null); setResults([]); setErr(''); }} style={{ marginTop: 14 }}><Text style={{ color: colors.primary, fontWeight: '600' }}>‹ Other ways to add</Text></TouchableOpacity>}
        </View>
      )}
    </Sheet>
  );
}
const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 16 },
  ico: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
});
