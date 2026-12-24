import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, TextInput, ActivityIndicator, ScrollView, Image, Alert, KeyboardAvoidingView, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import * as DocumentPicker from 'expo-document-picker';
import { Audio } from 'expo-av';
import { useTheme } from '../../contexts/ThemeContext';
import { useSignedUrl } from '../../utils/media';
import { logError } from '../../utils/logger';
import { recipeImportUrl, recipeImportText, recipeImportPhoto, recipeImportDocument, recipeSave, recipeUpload, recipeGet, recipeSetPhoto } from '../../api/cookbook.api';
import { parseIngredient, ingredientLine, timerFrom, documentKind } from '../../utils/recipe';

// Add or edit a recipe. Imports (link / photo / document / text) arrive as a DRAFT: nothing is saved until you check it and tap Save.
// params: { mode: 'link'|'photo'|'file'|'text' }  or  { id } to edit an existing recipe
const STAGES = ['Fetching the page…', 'Reading the recipe…', 'Sorting ingredients and steps…', 'Almost there…'];

function Pic({ url, style }) {
  const uri = useSignedUrl(url);
  return uri ? <Image source={{ uri }} style={style} /> : <View style={[style, { backgroundColor: '#0002' }]} />;
}

const toEditable = (r) => ({
  title: r.title || '', description: r.description || '', servings: r.servings ? String(r.servings) : '',
  prepMin: r.prepMin ? String(r.prepMin) : '', cookMin: r.cookMin ? String(r.cookMin) : '',
  tags: (r.tags || []).join(', '), story: r.story || '',
  photoUrl: r.photoUrl || null, originalPhotoUrl: r.originalPhotoUrl || null, voiceNoteUrl: r.voiceNoteUrl || null,
  sourceUrl: r.sourceUrl || null, sourceKind: r.sourceKind || 'manual',
  ing: (r.ingredients || []).map((i) => ({ text: ingredientLine(i), orig: i })),
  steps: (r.steps || []).map((st) => ({ text: st.text, orig: st })),
});

export default function RecipeImportScreen({ navigation, route }) {
  const { colors } = useTheme();
  const s = styles(colors);
  const editId = route.params?.id || null;
  const [mode, setMode] = useState(route.params?.mode || 'link');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState(0);
  const [error, setError] = useState(null);
  const [warnings, setWarnings] = useState([]);
  const [d, setD] = useState(null);               // the editable draft
  const [saving, setSaving] = useState(false);
  const [rec, setRec] = useState(null);           // voice-note recording in progress
  const linkRef = useRef(null);

  useEffect(() => {
    if (editId) recipeGet(editId).then((r) => setD(toEditable(r))).catch((e) => setError(e.message));
    else if (route.params?.mode === 'photo') pickPhoto();
    else if (route.params?.mode === 'file') pickDocument();
  }, []);
  useEffect(() => {
    if (!busy) return;
    setStage(0);
    const t = setInterval(() => setStage((x) => Math.min(x + 1, STAGES.length - 1)), 3500);
    return () => clearInterval(t);
  }, [busy]);

  const take = (r) => {
    if (!r || r.error) {
      setError(r?.error || 'Could not read that');
      if (r?.needsText) setMode('text');
      return;
    }
    setWarnings(r.warnings || []);
    setD(toEditable(r.recipe));
  };
  const run = async (fn) => {
    setError(null); setBusy(true);
    try { take(await fn()); } catch (e) { logError('RecipeImport', e); setError(e.message || 'Something went wrong'); }
    finally { setBusy(false); }
  };

  async function pickPhoto(fromCamera) {
    const ask = fromCamera === undefined
      ? await new Promise((res) => Alert.alert('Recipe photo', 'Take a photo or choose one?', [
        { text: 'Camera', onPress: () => res(true) }, { text: 'Gallery', onPress: () => res(false) }, { text: 'Cancel', style: 'cancel', onPress: () => res(null) }]))
      : fromCamera;
    if (ask === null) return;
    const perm = ask ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { setError('FamilyChat needs permission to use the ' + (ask ? 'camera' : 'photos')); return; }
    const res = ask ? await ImagePicker.launchCameraAsync({ quality: 0.9 }) : await ImagePicker.launchImageLibraryAsync({ quality: 0.9, mediaTypes: ImagePicker.MediaTypeOptions.Images });
    if (res.canceled || !res.assets?.[0]) return;
    // shrink to keep it fast and under the size limit, but sharp enough for handwriting
    const small = await ImageManipulator.manipulateAsync(res.assets[0].uri, [{ resize: { width: 1800 } }], { compress: 0.82, format: ImageManipulator.SaveFormat.JPEG });
    setMode('photo');
    run(() => recipeImportPhoto(small.uri));
  }

  async function pickDocument() {
    try {
      setError(null);
      const res = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
      const doc = res.canceled ? null : res.assets?.[0];
      if (!doc) return;
      const kind = documentKind(doc.name, doc.mimeType);
      if (!kind) { setError('Choose a PDF, a Word (.docx) or a text file. For a picture, use Photo.'); return; }
      if (doc.size > 4000000) { setError('That file is over 4 MB. Save just the recipe pages, or take a photo of the page.'); return; }
      run(() => recipeImportDocument(doc.uri, kind));
    } catch (e) { logError('RecipeImport', e); setError(e.message || 'Could not open that file'); }
  }

  const choosePicture = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return;
    const res = await ImagePicker.launchImageLibraryAsync({ quality: 0.9, mediaTypes: ImagePicker.MediaTypeOptions.Images });
    if (res.canceled || !res.assets?.[0]) return;
    try {
      const small = await ImageManipulator.manipulateAsync(res.assets[0].uri, [{ resize: { width: 1400 } }], { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG });
      const { url } = await recipeUpload(small.uri, 'image/jpeg');
      setD((x) => ({ ...x, photoUrl: url }));
      if (editId) { await recipeSetPhoto(editId, url); Alert.alert('Picture saved ✓'); }   // no need to tap Save for the picture
    } catch (e) { Alert.alert('Could not add the picture', e.message); }
  };

  const recordVoice = async () => {
    try {
      if (rec) {
        await rec.stopAndUnloadAsync();
        const uri = rec.getURI(); setRec(null);
        const { url } = await recipeUpload(uri, 'audio/m4a');
        setD((x) => ({ ...x, voiceNoteUrl: url }));
        return;
      }
      const p = await Audio.requestPermissionsAsync();
      if (!p.granted) return;
      await Audio.setAudioModeAsync({ allowsRecordingIOS: true, playsInSilentModeIOS: true });
      const { recording } = await Audio.Recording.createAsync(Audio.RecordingOptionsPresets.HIGH_QUALITY);
      setRec(recording);
    } catch (e) { setRec(null); Alert.alert('Voice note', e.message); }
  };

  const save = async () => {
    if (!d.title.trim()) { Alert.alert('Give it a name first'); return; }
    const ing = d.ing.filter((x) => x.text.trim());
    if (!ing.length && !d.steps.some((x) => x.text.trim())) { Alert.alert('Add at least one ingredient or step'); return; }
    // keep what the importer worked out (sections, step links) unless the line was changed
    const ingredients = ing.map((x) => (x.orig && x.text === ingredientLine(x.orig) ? x.orig : parseIngredient(x.text, x.orig?.section || null)));
    const steps = d.steps.filter((x) => x.text.trim()).map((x) => (x.orig && x.text === x.orig.text ? x.orig
      : { text: x.text.trim(), timerSec: timerFrom(x.text), ingredientRefs: x.orig?.ingredientRefs || [] }));
    const num = (v) => (v && isFinite(+v) && +v > 0 ? +v : null);
    setSaving(true);
    try {
      const id = await recipeSave(editId, {
        title: d.title.trim(), description: d.description.trim() || null, servings: num(d.servings), prepMin: num(d.prepMin), cookMin: num(d.cookMin),
        tags: d.tags.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean), story: d.story.trim() || null,
        photoUrl: d.photoUrl, originalPhotoUrl: d.originalPhotoUrl, voiceNoteUrl: d.voiceNoteUrl,
        sourceUrl: d.sourceUrl, sourceKind: d.sourceKind, ingredients, steps,
      });
      if (editId) navigation.goBack(); else navigation.replace('Recipe', { id, title: d.title.trim() });
    } catch (e) { Alert.alert('Could not save', e.message); } finally { setSaving(false); }
  };

  const set = (k) => (v) => setD((x) => ({ ...x, [k]: v }));
  const setLine = (list, i, text) => setD((x) => ({ ...x, [list]: x[list].map((row, j) => (j === i ? { ...row, text } : row)) }));
  const delLine = (list, i) => setD((x) => ({ ...x, [list]: x[list].filter((_, j) => j !== i) }));
  const addLine = (list) => setD((x) => ({ ...x, [list]: [...x[list], { text: '', orig: null }] }));
  const move = (list, i, dir) => setD((x) => { const a = [...x[list]]; const j = i + dir; if (j < 0 || j >= a.length) return x; [a[i], a[j]] = [a[j], a[i]]; return { ...x, [list]: a }; });

  const Header = (
    <View style={s.header}>
      <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={10}><Ionicons name="arrow-back" size={24} color={colors.text} /></TouchableOpacity>
      <Text style={s.headerTitle}>{editId ? 'Edit recipe' : d ? 'Check the recipe' : 'Add a recipe'}</Text>
      {d ? (
        <TouchableOpacity onPress={save} disabled={saving} style={s.saveBtn}>
          {saving ? <ActivityIndicator color="#fff" /> : <Text style={s.saveText}>Save</Text>}
        </TouchableOpacity>
      ) : <View style={{ width: 60 }} />}
    </View>
  );

  // ---------- step 1: what to import ----------
  if (!d) {
    return (
      <SafeAreaView style={s.root} edges={['top']}>
        {Header}
        <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }} keyboardShouldPersistTaps="handled">
          {busy ? (
            <View style={s.busy}>
              <ActivityIndicator size="large" color={colors.primary} />
              <Text style={s.busyText}>{STAGES[stage]}</Text>
              <Text style={s.hint}>Usually under 20 seconds.</Text>
            </View>
          ) : editId ? <ActivityIndicator color={colors.primary} /> : (
            <>
              <View style={s.tabs}>
                {[['link', 'Link'], ['photo', 'Photo'], ['file', 'File'], ['text', 'Text']].map(([k, label]) => (
                  <TouchableOpacity key={k} style={[s.tab, mode === k && s.tabOn]} onPress={() => { setMode(k); setError(null); }}>
                    <Text style={[s.tabText, mode === k && { color: '#fff' }]}>{label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              {mode === 'link' && (
                <>
                  <Text style={s.label}>Paste the link</Text>
                  <TextInput ref={linkRef} style={s.input} value={input} onChangeText={setInput} autoFocus autoCapitalize="none" keyboardType="url"
                    placeholder="https://… (recipe site, Instagram, Pinterest)" placeholderTextColor={colors.textTertiary}
                    onSubmitEditing={() => input.trim() && run(() => recipeImportUrl(input.trim()))} />
                  <Text style={s.hint}>Tip: in Instagram or Pinterest, tap Share → Copy link, then long-press here and Paste.</Text>
                  <TouchableOpacity style={[s.big, !input.trim() && { opacity: 0.5 }]} disabled={!input.trim()} onPress={() => run(() => recipeImportUrl(input.trim()))}>
                    <Text style={s.bigText}>Get recipe</Text>
                  </TouchableOpacity>
                </>
              )}
              {mode === 'photo' && (
                <>
                  <Text style={s.hint}>Grandma’s card, a cookbook page, a magazine — handwriting works. Hold the phone straight above it, in good light.</Text>
                  <TouchableOpacity style={s.big} onPress={() => pickPhoto(true)}><Text style={s.bigText}>Take a photo</Text></TouchableOpacity>
                  <TouchableOpacity style={[s.big, s.bigAlt]} onPress={() => pickPhoto(false)}><Text style={[s.bigText, { color: colors.primary }]}>Choose from gallery</Text></TouchableOpacity>
                </>
              )}
              {mode === 'file' && (
                <>
                  <Text style={s.hint}>A PDF, Word (.docx) or text file, up to 4 MB. If it holds several recipes, I read the first one.</Text>
                  <TouchableOpacity style={s.big} onPress={pickDocument}><Text style={s.bigText}>Choose a document</Text></TouchableOpacity>
                </>
              )}
              {mode === 'text' && (
                <>
                  <Text style={s.label}>Paste or type the recipe</Text>
                  <TextInput style={[s.input, { minHeight: 180, textAlignVertical: 'top' }]} value={input} onChangeText={setInput} multiline autoFocus
                    placeholder={'e.g. the Instagram caption\n\n3 ripe bananas\n1/3 cup melted butter\n…'} placeholderTextColor={colors.textTertiary} />
                  <TouchableOpacity style={[s.big, !input.trim() && { opacity: 0.5 }]} disabled={!input.trim()}
                    onPress={() => run(() => recipeImportText(input.trim(), /^https?:\/\//.test(route.params?.url || '') ? route.params.url : undefined))}>
                    <Text style={s.bigText}>Sort it out for me</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => setD(toEditable({ title: '', ingredients: [], steps: [] }))}>
                    <Text style={s.link}>Or start from a blank recipe</Text>
                  </TouchableOpacity>
                </>
              )}
              {!!error && <View style={s.errBox}><Ionicons name="alert-circle" size={20} color={colors.error} /><Text style={s.errText}>{error}</Text></View>}
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    );
  }

  // ---------- step 2: check and edit the draft ----------
  return (
    <SafeAreaView style={s.root} edges={['top']}>
      {Header}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
          {warnings.length > 0 && (
            <View style={s.warnBox}>
              <Text style={s.warnTitle}>Please check these — I wasn’t sure:</Text>
              {warnings.map((w, i) => <Text key={i} style={s.warnText}>• {w}</Text>)}
            </View>
          )}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TouchableOpacity onPress={choosePicture} style={s.picBox}>
              {d.photoUrl ? <Pic url={d.photoUrl} style={s.pic} /> : <Ionicons name="image-outline" size={28} color={colors.textTertiary} />}
              <Text style={s.picLabel}>{d.photoUrl ? 'Change' : 'Add picture'}</Text>
            </TouchableOpacity>
            {d.originalPhotoUrl && (
              <View style={s.picBox}><Pic url={d.originalPhotoUrl} style={s.pic} /><Text style={s.picLabel}>Original card</Text></View>
            )}
          </View>
          <Text style={s.label}>Name</Text>
          <TextInput style={s.input} value={d.title} onChangeText={set('title')} placeholder="e.g. Ouma’s milk tart" placeholderTextColor={colors.textTertiary} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {[['servings', 'Serves'], ['prepMin', 'Prep min'], ['cookMin', 'Cook min']].map(([k, label]) => (
              <View key={k} style={{ flex: 1 }}>
                <Text style={s.label}>{label}</Text>
                <TextInput style={s.input} value={d[k]} onChangeText={set(k)} keyboardType="numeric" />
              </View>
            ))}
          </View>

          <Text style={s.section}>Ingredients</Text>
          <Text style={s.hint}>One per line, amount first: “1½ cups flour, sifted”.</Text>
          {d.ing.map((row, i) => (
            <View key={i} style={s.lineRow}>
              <TextInput style={[s.input, { flex: 1 }]} value={row.text} onChangeText={(t) => setLine('ing', i, t)} placeholder="2 eggs" placeholderTextColor={colors.textTertiary} />
              <TouchableOpacity onPress={() => delLine('ing', i)} hitSlop={8}><Ionicons name="close" size={20} color={colors.textTertiary} /></TouchableOpacity>
            </View>
          ))}
          <TouchableOpacity onPress={() => addLine('ing')}><Text style={s.link}>+ Add ingredient</Text></TouchableOpacity>

          <Text style={s.section}>Steps</Text>
          {d.steps.map((row, i) => (
            <View key={i} style={s.lineRow}>
              <Text style={s.stepNo}>{i + 1}</Text>
              <TextInput style={[s.input, { flex: 1, textAlignVertical: 'top' }]} value={row.text} multiline onChangeText={(t) => setLine('steps', i, t)} />
              <View style={{ gap: 6 }}>
                <TouchableOpacity onPress={() => move('steps', i, -1)} hitSlop={6}><Ionicons name="chevron-up" size={18} color={colors.textTertiary} /></TouchableOpacity>
                <TouchableOpacity onPress={() => delLine('steps', i)} hitSlop={6}><Ionicons name="close" size={18} color={colors.textTertiary} /></TouchableOpacity>
                <TouchableOpacity onPress={() => move('steps', i, 1)} hitSlop={6}><Ionicons name="chevron-down" size={18} color={colors.textTertiary} /></TouchableOpacity>
              </View>
            </View>
          ))}
          <TouchableOpacity onPress={() => addLine('steps')}><Text style={s.link}>+ Add step</Text></TouchableOpacity>
          <Text style={s.hint}>Mention a time (“bake 25 minutes”) and the recipe gets a timer button for that step.</Text>

          <Text style={s.label}>Tags (comma separated)</Text>
          <TextInput style={s.input} value={d.tags} onChangeText={set('tags')} placeholder="dinner, chicken, quick" placeholderTextColor={colors.textTertiary} autoCapitalize="none" />
          <Text style={s.label}>Short description</Text>
          <TextInput style={s.input} value={d.description} onChangeText={set('description')} multiline />

          <Text style={s.section}>The story</Text>
          <Text style={s.hint}>Whose recipe is it? When do you make it? This is what makes it a family recipe.</Text>
          <TextInput style={[s.input, { minHeight: 80, textAlignVertical: 'top' }]} value={d.story} onChangeText={set('story')} multiline
            placeholder="Ouma made this every Christmas in Pretoria…" placeholderTextColor={colors.textTertiary} />
          <TouchableOpacity style={[s.voice, rec && { backgroundColor: colors.error }]} onPress={recordVoice}>
            <Ionicons name={rec ? 'stop' : 'mic'} size={20} color="#fff" />
            <Text style={s.voiceText}>{rec ? 'Recording… tap to stop' : d.voiceNoteUrl ? 'Re-record voice note' : 'Record a voice note'}</Text>
          </TouchableOpacity>
          {d.voiceNoteUrl && !rec && <Text style={s.hint}>✓ Voice note added</Text>}
          {d.sourceUrl ? <Text style={s.hint} numberOfLines={1}>From: {d.sourceUrl}</Text> : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  root: { flex: 1, backgroundColor: c.background },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 10, gap: 10 },
  headerTitle: { color: c.text, fontSize: 18, fontWeight: '700', flex: 1 },
  saveBtn: { backgroundColor: c.primary, borderRadius: 18, paddingHorizontal: 18, paddingVertical: 8, minWidth: 60, alignItems: 'center' },
  saveText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  tabs: { flexDirection: 'row', backgroundColor: c.surface, borderRadius: 12, padding: 4 },
  tab: { flex: 1, paddingVertical: 8, borderRadius: 9, alignItems: 'center' },
  tabOn: { backgroundColor: c.primary },
  tabText: { color: c.text, fontWeight: '600' },
  label: { color: c.textSecondary, fontSize: 13, fontWeight: '600', marginTop: 4 },
  section: { color: c.text, fontSize: 18, fontWeight: '700', marginTop: 14 },
  input: { backgroundColor: c.surface, color: c.text, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 },
  hint: { color: c.textSecondary, fontSize: 13, lineHeight: 18 },
  link: { color: c.primary, fontWeight: '700', fontSize: 15, paddingVertical: 6 },
  big: { backgroundColor: c.primary, borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  bigAlt: { backgroundColor: 'transparent', borderWidth: 2, borderColor: c.primary },
  bigText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  busy: { alignItems: 'center', gap: 12, paddingVertical: 60 },
  busyText: { color: c.text, fontSize: 17, fontWeight: '600' },
  errBox: { flexDirection: 'row', gap: 8, backgroundColor: c.surface, borderRadius: 10, padding: 12, alignItems: 'flex-start' },
  errText: { color: c.text, flex: 1, fontSize: 14, lineHeight: 20 },
  warnBox: { backgroundColor: '#FFF4D6', borderRadius: 10, padding: 12, gap: 4 },
  warnTitle: { color: '#7a5300', fontWeight: '700' },
  warnText: { color: '#7a5300', fontSize: 13 },
  picBox: { width: 110, height: 110, borderRadius: 12, backgroundColor: c.surface, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  pic: { position: 'absolute', width: '100%', height: '100%' },
  picLabel: { position: 'absolute', bottom: 0, left: 0, right: 0, textAlign: 'center', color: '#fff', backgroundColor: 'rgba(0,0,0,0.5)', fontSize: 12, paddingVertical: 3 },
  lineRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepNo: { color: c.primary, fontWeight: '800', fontSize: 16, width: 20, textAlign: 'center' },
  voice: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.primary, alignSelf: 'flex-start', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10 },
  voiceText: { color: '#fff', fontWeight: '600' },
});
