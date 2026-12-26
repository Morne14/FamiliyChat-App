import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Image, Alert, Modal, TextInput, ActivityIndicator, Linking, Vibration, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { useKeepAwake } from 'expo-keep-awake';
import * as Notifications from 'expo-notifications';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { Audio } from 'expo-av';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import { useSignedUrl, resolveMediaUrl } from '../../utils/media';
import { logError } from '../../utils/logger';
import { recipeGet, recipeFavorite, recipeCooked, recipeCookedDelete, recipeToGroceries, recipeDelete, recipeUpload, recipeForget, mealSet, recipeSetPhoto } from '../../api/cookbook.api';
import { showIngredient, ingredientText, minutesLabel, clock, timerLabel, sections, niceQty, BATCHES, batchNote } from '../../utils/recipe';

// One recipe, made for the kitchen: the screen stays on, text grows (A+ or pinch) up to 2.5×, amounts follow the servings,
// each step shows the ingredients it needs, timers ring even when the phone is locked.
const MIN = 1, MAX = 2.5;
const UNITS = [['as-written', 'As written'], ['metric', 'Metric'], ['us', 'Cups']];
const TIMER_TAG = 'recipe-timer';

function Pic({ url, style, resizeMode }) {
  const uri = useSignedUrl(url);
  return uri ? <Image source={{ uri }} style={style} resizeMode={resizeMode} /> : null;
}

export default function RecipeScreen({ navigation, route }) {
  useKeepAwake();                                   // the phone stays on while a recipe is open
  const { colors } = useTheme();
  const { user } = useAuth();
  const id = route.params.id;
  const [r, setR] = useState(null);
  const [err, setErr] = useState(null);
  const [scale, setScale] = useState(1);
  const [units, setUnits] = useState('as-written');
  const [servings, setServings] = useState(null);
  const [batch, setBatch] = useState(1);
  const [ticked, setTicked] = useState({});
  const [timers, setTimers] = useState([]);         // {key, label, endsAt, notif}
  const [, tick] = useState(0);
  const [cook, setCook] = useState(null);           // step index in cook mode
  const [made, setMade] = useState(null);           // "I made it" form
  const [showCard, setShowCard] = useState(false);
  const [sound, setSound] = useState(null);
  const [ringing, setRinging] = useState(null);     // label of the timer that is going off (alarm loops until Stop)
  const alarm = useRef(null);
  const [plan, setPlan] = useState(false);          // "Plan it" day picker
  const [photoBusy, setPhotoBusy] = useState(false);  // saving a cover picture (hooks must stay above the early return below)
  const pinch = useRef(null);
  const s = styles(colors, scale);

  const load = useCallback(() => recipeGet(id).then((x) => { setR(x); setErr(null); setServings((v) => v ?? x.servings ?? null); })
    .catch((e) => setErr(e.message || 'Could not open the recipe')), [id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => {
    AsyncStorage.multiGet(['recipe:scale', 'recipe:units']).then((kv) => {
      const sc = parseFloat(kv[0][1]); if (sc >= MIN && sc <= MAX) setScale(sc);
      if (kv[1][1]) setUnits(kv[1][1]);
    }).catch(() => {});
  }, []);
  useEffect(() => () => { sound?.unloadAsync(); }, [sound]);
  const stopAlarm = useCallback(async () => {
    Vibration.cancel(); setRinging(null);
    const a = alarm.current; alarm.current = null;
    if (a) { clearTimeout(a.timeout); try { await a.snd.stopAsync(); await a.snd.unloadAsync(); } catch (e) { /* already gone */ } }
  }, []);
  const startAlarm = useCallback(async (label) => {
    setRinging(label);
    Vibration.vibrate([0, 700, 400, 700, 400, 700, 400, 700], true);
    if (alarm.current) return;                       // already ringing for another timer
    try {
      await Audio.setAudioModeAsync({ playsInSilentModeIOS: true, staysActiveInBackground: true, shouldDuckAndroid: false });
      const { sound: snd } = await Audio.Sound.createAsync(require('../../../assets/timer-alarm.wav'), { shouldPlay: true, isLooping: true, volume: 1 });
      alarm.current = { snd, timeout: setTimeout(() => { stopAlarm(); }, 3 * 60 * 1000) };   // never rings forever
    } catch (e) { logError('RecipeScreen alarm', e); }
  }, [stopAlarm]);
  useEffect(() => () => { const a = alarm.current; alarm.current = null; Vibration.cancel(); if (a) { clearTimeout(a.timeout); a.snd.unloadAsync().catch(() => {}); } }, []);

  // timers: a local notification is scheduled for each, so it rings with the screen off; the screen shows the countdown
  useEffect(() => {
    if (!timers.length) return;
    const t = setInterval(() => {
      tick((n) => n + 1);
      const now = Date.now();
      timers.forEach((x) => { if (!x.rang && x.endsAt <= now) { x.rang = true; startAlarm(x.label); } });
    }, 1000);
    return () => clearInterval(t);
  }, [timers, startAlarm]);

  const zoom = (v) => { const n = Math.round(Math.min(MAX, Math.max(MIN, v)) * 20) / 20; setScale(n); AsyncStorage.setItem('recipe:scale', String(n)).catch(() => {}); };
  // two-finger pinch anywhere on the recipe
  const touch = {
    onTouchStart: (e) => { const t = e.nativeEvent.touches; if (t.length === 2) pinch.current = { d: Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY), s: scale }; },
    onTouchMove: (e) => {
      const t = e.nativeEvent.touches; if (t.length !== 2 || !pinch.current) return;
      const d = Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
      const n = Math.round(Math.min(MAX, Math.max(MIN, pinch.current.s * (d / pinch.current.d))) * 20) / 20;
      if (n !== scale) setScale(n);
    },
    onTouchEnd: () => { if (pinch.current) { AsyncStorage.setItem('recipe:scale', String(scale)).catch(() => {}); pinch.current = null; } },
  };

  if (!r) {
    return (
      <SafeAreaView style={[s.root, { alignItems: 'center', justifyContent: 'center' }]}>
        {err ? <><Text style={s.p}>{err}</Text><TouchableOpacity onPress={() => navigation.goBack()}><Text style={s.link}>Go back</Text></TouchableOpacity></>
          : <ActivityIndicator color={colors.primary} />}
      </SafeAreaView>
    );
  }

  // recipes with a serving size scale the servings; those without one keep a plain batch number
  const factor = r.servings ? (servings || r.servings) / r.servings : batch;
  const setFactor = (b) => (r.servings ? setServings(r.servings * b) : setBatch(b));
  const toBuy = r.servings ? { id, servings: servings || undefined } : { id, batch };
  const setUnit = (u) => { setUnits(u); AsyncStorage.setItem('recipe:units', u).catch(() => {}); };
  const amount = (ing) => { const x = showIngredient(ing, factor, units); return [x.approx ? `≈${x.qty}` : x.qty, x.unit].filter(Boolean).join(' '); };

  const startTimer = async (stepIdx, sec) => {
    const key = `${stepIdx}-${Date.now()}`;
    const label = `${r.title}: ${timerLabel(r.steps[stepIdx].text, stepIdx + 1)}`;
    let notif = null;
    try {
      if (Platform.OS === 'android') {      // its own loud channel: rings at ALARM volume, long buzz
        await Notifications.setNotificationChannelAsync('recipe-timer', {
          name: 'Cooking timers', importance: Notifications.AndroidImportance.MAX, sound: 'default', vibrationPattern: [0, 800, 400, 800, 400, 800, 400, 800],
          audioAttributes: { usage: Notifications.AndroidAudioUsage.ALARM, contentType: Notifications.AndroidAudioContentType.SONIFICATION },
          enableVibrate: true, lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        });
      }
      notif = await Notifications.scheduleNotificationAsync({
        content: { title: '⏰ Timer done', body: label, sound: 'default', priority: 'max', data: { type: TIMER_TAG, recipeId: id } },
        trigger: Platform.OS === 'android' ? { seconds: sec, channelId: 'recipe-timer' } : { seconds: sec },
      });
    } catch (e) { logError('RecipeScreen timer', e); }
    setTimers((t) => [...t, { key, label: timerLabel(r.steps[stepIdx].text, stepIdx + 1), endsAt: Date.now() + sec * 1000, notif }]);
  };
  const stopTimer = (x) => {
    if (x.rang) stopAlarm();
    if (x.notif) Notifications.cancelScheduledNotificationAsync(x.notif).catch(() => {});
    setTimers((t) => t.filter((y) => y.key !== x.key));
  };

  // pick a picture (gallery, so screenshots work too) and save it on the recipe straight away
  const pickPhoto = async (fromCamera = false) => {
    const perm = fromCamera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { Alert.alert('Photos', fromCamera ? 'Allow camera access in your phone settings.' : 'Allow photo access in your phone settings.'); return null; }
    const res = fromCamera ? await ImagePicker.launchCameraAsync({ quality: 0.8 })
      : await ImagePicker.launchImageLibraryAsync({ quality: 0.9, mediaTypes: ImagePicker.MediaTypeOptions.Images });
    if (res.canceled || !res.assets?.[0]) return null;
    return (await ImageManipulator.manipulateAsync(res.assets[0].uri, [{ resize: { width: 1400 } }], { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG })).uri;
  };
  const changePhoto = () => {
    const go = async (cam) => {
      try {
        const uri = await pickPhoto(cam); if (!uri) return;
        setPhotoBusy(true);
        const { url } = await recipeUpload(uri, 'image/jpeg');
        await recipeSetPhoto(id, url);
        setR((x) => ({ ...x, photoUrl: url }));
        Alert.alert('Picture saved ✓');
      } catch (e) { Alert.alert('Could not add the picture', e.message || 'Try again.'); }
      finally { setPhotoBusy(false); }
    };
    Alert.alert(r.photoUrl ? 'Change picture' : 'Add a picture', null, [
      { text: 'Choose from gallery', onPress: () => go(false) },
      { text: 'Take a photo', onPress: () => go(true) },
      ...(r.photoUrl ? [{ text: 'Remove picture', style: 'destructive', onPress: async () => { try { await recipeSetPhoto(id, null); setR((x) => ({ ...x, photoUrl: null })); } catch (e) { Alert.alert('Could not remove it', e.message); } } }] : []),
      { text: 'Cancel', style: 'cancel' },
    ]);
  };
  const toggleFav = async () => { setR({ ...r, favorite: !r.favorite }); try { await recipeFavorite(id, !r.favorite); } catch { setR(r); } };
  const groceries = () => Alert.alert('Add to Groceries?', `The ingredients for ${r.servings ? `${niceQty(servings || r.servings)} servings ` : batch !== 1 ? `${niceQty(batch)}× the recipe ` : 'this recipe '}go on the family Groceries list in the Planner.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Add', onPress: async () => {
      try { const x = await recipeToGroceries([toBuy]);
        Alert.alert('Groceries', `${x.added} added${x.alreadyThere ? `, ${x.alreadyThere} already on the list` : ''}.`); }
      catch (e) { Alert.alert('Could not add', e.message); }
    } },
  ]);
  // put this recipe on a day's dinner (or lunch) in the family meal plan
  const planOn = async (offset, slot) => {
    const d = new Date(); d.setDate(d.getDate() + offset);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    setPlan(false);
    try { await mealSet(null, { day, slot, recipeId: id, servings: servings || undefined });
      Alert.alert('Planned', `${r.title} is on ${offset === 0 ? 'today' : offset === 1 ? 'tomorrow' : d.toLocaleDateString(undefined, { weekday: 'long' })} (${slot}). See Cookbook → This week.`); }
    catch (e) { Alert.alert('Not planned', e.message); }
  };
  const share = () => navigation.navigate('ShareToChat', { share: { type: 'text', uris: [],
    text: `🍳 ${r.title}${r.by ? ` (from ${r.by})` : ''}\n\n${r.ingredients.map((i) => `• ${ingredientText(i, factor, units)}`).join('\n')}\n\nFull recipe in Cookbook 📖` } });
  const more = () => Alert.alert(r.title, undefined, [
    { text: 'Edit', onPress: () => navigation.navigate('RecipeImport', { id }) },
    { text: 'Delete', style: 'destructive', onPress: () => Alert.alert('Delete this recipe?', 'It is removed for the whole family. This can’t be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => { try { await recipeDelete(id); recipeForget(id); navigation.goBack(); } catch (e) { Alert.alert('Could not delete', e.message); } } }]) },
    { text: 'Cancel', style: 'cancel' },
  ]);
  const playVoice = async () => {
    try {
      if (sound) { await sound.unloadAsync(); setSound(null); return; }
      const url = await resolveMediaUrl(r.voiceNoteUrl);
      const { sound: snd } = await Audio.Sound.createAsync({ uri: url }, { shouldPlay: true });
      snd.setOnPlaybackStatusUpdate((st) => { if (st.didJustFinish) { snd.unloadAsync(); setSound(null); } });
      setSound(snd);
    } catch (e) { Alert.alert('Voice note', e.message); }
  };

  const stepIngredients = (st) => (st.ingredientRefs || []).map((i) => r.ingredients[i]).filter(Boolean);
  const totalMin = (r.prepMin || 0) + (r.cookMin || 0);
  const now = Date.now();

  return (
    <SafeAreaView style={s.root} edges={['top']}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={10}><Ionicons name="arrow-back" size={24} color={colors.text} /></TouchableOpacity>
        <View style={{ flex: 1 }} />
        <TouchableOpacity onPress={() => zoom(scale - 0.25)} style={s.hBtn} accessibilityLabel="Smaller text"><Text style={s.aSmall}>A−</Text></TouchableOpacity>
        <TouchableOpacity onPress={() => zoom(scale + 0.25)} style={s.hBtn} accessibilityLabel="Bigger text"><Text style={s.aBig}>A+</Text></TouchableOpacity>
        <TouchableOpacity onPress={toggleFav} style={s.hBtn}><Ionicons name={r.favorite ? 'heart' : 'heart-outline'} size={24} color={r.favorite ? '#e0245e' : colors.text} /></TouchableOpacity>
        <TouchableOpacity onPress={share} style={s.hBtn}><Ionicons name="share-social-outline" size={22} color={colors.text} /></TouchableOpacity>
        {r.canEdit && <TouchableOpacity onPress={more} style={s.hBtn}><Ionicons name="ellipsis-vertical" size={22} color={colors.text} /></TouchableOpacity>}
      </View>
      <View style={s.awake}><Ionicons name="sunny-outline" size={13} color={colors.textTertiary} /><Text style={s.awakeText}>Screen stays on · text {Math.round(scale * 100)}%{r.offline ? ' · offline copy' : ''}</Text></View>

      <Modal visible={!!ringing} transparent animationType="fade" onRequestClose={stopAlarm}>
        <View style={s.alarmBack}>
          <View style={s.alarmCard}>
            <Text style={s.alarmEmoji}>⏰</Text>
            <Text style={s.alarmTitle}>Timer done!</Text>
            <Text style={s.alarmText} numberOfLines={3}>{ringing}</Text>
            <TouchableOpacity style={s.alarmBtn} onPress={() => { const done = timers.filter((x) => x.rang); stopAlarm(); setTimers((t) => t.filter((y) => !y.rang)); done.forEach((x) => { if (x.notif) Notifications.dismissNotificationAsync(x.notif).catch(() => {}); }); }}>
              <Text style={s.alarmBtnText}>Stop alarm</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
      {timers.length > 0 && (
        <View style={s.timerBar}>
          {timers.map((x) => {
            const left = Math.max(0, (x.endsAt - now) / 1000);
            return (
              <TouchableOpacity key={x.key} style={[s.timer, left === 0 && s.timerDone]} onPress={() => stopTimer(x)}>
                <Text style={s.timerText}>{x.label} {left ? clock(left) : 'DONE'}</Text>
                <Ionicons name="close" size={16} color="#fff" />
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      <ScrollView contentContainerStyle={{ paddingBottom: 100 }} {...touch}>
        {r.photoUrl && <Pic url={r.photoUrl} style={s.hero} resizeMode="cover" />}
        {r.canEdit && (
          <TouchableOpacity onPress={changePhoto} disabled={photoBusy} style={[s.pill, { alignSelf: 'flex-start', marginHorizontal: 16, marginTop: 10 }]}>
            {photoBusy ? <ActivityIndicator size="small" color={colors.primary} /> : <Ionicons name="image-outline" size={16} color={colors.primary} />}
            <Text style={s.pillText}>{photoBusy ? 'Saving picture…' : r.photoUrl ? 'Change picture' : 'Add a picture'}</Text>
          </TouchableOpacity>
        )}
        <View style={s.body}>
          <Text style={s.title}>{r.title}</Text>
          <Text style={s.meta}>
            {[r.by && `Added by ${r.by}`, totalMin ? minutesLabel(totalMin) : null, r.rating ? `★ ${r.rating}` : null, r.cooked ? `made ${r.cooked}×` : null].filter(Boolean).join(' · ')}
          </Text>
          <View style={s.howMuch}>
            <Text style={s.howTitle}>How much are you making?</Text>
            {r.servings ? (
              <View style={s.servings}>
                <TouchableOpacity onPress={() => setServings(Math.max(1, (servings || r.servings) - 1))} style={s.round} accessibilityLabel="Fewer servings"><Ionicons name="remove" size={28} color="#fff" /></TouchableOpacity>
                <View style={{ alignItems: 'center', flex: 1 }}>
                  <Text style={s.servNum}>{niceQty(servings || r.servings)}</Text>
                  <Text style={s.servText}>servings</Text>
                </View>
                <TouchableOpacity onPress={() => setServings((servings || r.servings) + 1)} style={s.round} accessibilityLabel="More servings"><Ionicons name="add" size={28} color="#fff" /></TouchableOpacity>
              </View>
            ) : null}
            <View style={s.batchRow}>
              {BATCHES.map(([b, label]) => { const on = Math.abs(factor - b) < 0.001; return (
                <TouchableOpacity key={b} onPress={() => setFactor(b)} style={[s.batch, on && s.batchOn]} accessibilityLabel={`${label} batch`} accessibilityState={{ selected: on }}>
                  <Text style={[s.batchText, on && { color: '#fff' }]}>{label}</Text>
                </TouchableOpacity>); })}
            </View>
            <Text style={s.howNote}>{batchNote(factor) || 'As the recipe is written. Tap to make more or less.'}</Text>
          </View>

          {!!r.description && <Text style={s.p}>{r.description}</Text>}

          {(r.story || r.voiceNoteUrl || r.originalPhotoUrl) && (
            <View style={s.story}>
              <Text style={s.storyTitle}>The story</Text>
              {!!r.story && <Text style={s.p}>{r.story}</Text>}
              <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
                {r.voiceNoteUrl && <TouchableOpacity style={s.pill} onPress={playVoice}><Ionicons name={sound ? 'stop' : 'play'} size={16} color={colors.primary} /><Text style={s.pillText}>{sound ? 'Stop' : 'Voice note'}</Text></TouchableOpacity>}
                {r.originalPhotoUrl && <TouchableOpacity style={s.pill} onPress={() => setShowCard(true)}><Ionicons name="document-text-outline" size={16} color={colors.primary} /><Text style={s.pillText}>Original card</Text></TouchableOpacity>}
              </View>
            </View>
          )}

          <View style={s.ingHead}>
            <Text style={s.h2}>Ingredients</Text>
            <View style={s.unitRow}>
              {UNITS.map(([k, label]) => (
                <TouchableOpacity key={k} onPress={() => setUnit(k)} style={[s.unit, units === k && s.unitOn]}><Text style={[s.unitText, units === k && { color: '#fff' }]}>{label}</Text></TouchableOpacity>
              ))}
            </View>
          </View>
          {sections(r.ingredients).map((g) => (
            <View key={g.name || '-'}>
              {!!g.name && <Text style={s.h3}>{g.name}</Text>}
              {g.items.map((ing) => (
                <TouchableOpacity key={ing.idx} style={s.ingRow} onPress={() => setTicked((t) => ({ ...t, [ing.idx]: !t[ing.idx] }))}>
                  <Ionicons name={ticked[ing.idx] ? 'checkbox' : 'square-outline'} size={22 * scale} color={ticked[ing.idx] ? colors.primary : colors.textTertiary} />
                  <Text style={[s.ing, ticked[ing.idx] && s.done]}>
                    <Text style={s.qty}>{amount(ing)} </Text>{ing.item}{ing.note ? <Text style={s.note}>, {ing.note}</Text> : null}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          ))}
          {units !== 'as-written' && <Text style={s.small}>≈ converted amounts are approximate.</Text>}

          <View style={s.stepsHead}>
            <Text style={s.h2}>Steps</Text>
            {r.steps.length > 0 && <TouchableOpacity style={s.cookBtn} onPress={() => setCook(0)}><Ionicons name="flame" size={18} color="#fff" /><Text style={s.cookText}>Cook mode</Text></TouchableOpacity>}
          </View>
          {r.steps.map((st, i) => (
            <View key={i} style={s.step}>
              <Text style={s.stepNo}>{i + 1}</Text>
              <View style={{ flex: 1, gap: 6 }}>
                {stepIngredients(st).length > 0 && (
                  <Text style={s.stepIng}>{stepIngredients(st).map((ing) => `${amount(ing)} ${ing.item}`.trim()).join(' · ')}</Text>
                )}
                <Text style={s.p}>{st.text}</Text>
                {st.timerSec ? (
                  <TouchableOpacity style={s.timerBtn} onPress={() => startTimer(i, st.timerSec)}>
                    <Ionicons name="timer-outline" size={18} color={colors.primary} /><Text style={s.pillText}>Start {clock(st.timerSec)} timer</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>
          ))}

          <View style={s.actions}>
            <TouchableOpacity style={s.action} onPress={() => setMade({ rating: 0, note: '', photo: null, saving: false })}><Ionicons name="checkmark-circle-outline" size={22} color={colors.primary} /><Text style={s.pillText}>I made it</Text></TouchableOpacity>
            <TouchableOpacity style={s.action} onPress={groceries}><Ionicons name="cart-outline" size={22} color={colors.primary} /><Text style={s.pillText}>Add to Groceries</Text></TouchableOpacity>
            <TouchableOpacity style={s.action} onPress={() => setPlan(true)}><Ionicons name="calendar-outline" size={22} color={colors.primary} /><Text style={s.pillText}>Plan it</Text></TouchableOpacity>
          </View>
          <Modal visible={plan} transparent animationType="fade" onRequestClose={() => setPlan(false)}>
            <TouchableOpacity style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 24 }} activeOpacity={1} onPress={() => setPlan(false)}>
              <View style={{ backgroundColor: colors.background, borderRadius: 16, padding: 16 }}>
                <Text style={{ color: colors.text, fontSize: 18, fontWeight: '700', marginBottom: 4 }}>Cook it when?</Text>
                <Text style={{ color: colors.textSecondary, fontSize: 13, marginBottom: 10 }}>Goes on the family meal plan as dinner{servings ? ` for ${servings}` : ''}. Long-press a day for lunch.</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {[0, 1, 2, 3, 4, 5, 6].map((o) => { const d = new Date(); d.setDate(d.getDate() + o); return (
                    <TouchableOpacity key={o} onPress={() => planOn(o, 'dinner')} onLongPress={() => planOn(o, 'lunch')}
                      style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, borderWidth: 1, borderColor: colors.primary }}>
                      <Text style={{ color: colors.text, fontWeight: '700' }}>{o === 0 ? 'Today' : o === 1 ? 'Tomorrow' : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}</Text>
                    </TouchableOpacity>); })}
                </View>
              </View>
            </TouchableOpacity>
          </Modal>
          {r.sourceUrl && <TouchableOpacity onPress={() => Linking.openURL(r.sourceUrl)}><Text style={s.small} numberOfLines={1}>Source: {r.sourceUrl}</Text></TouchableOpacity>}

          {r.log?.length > 0 && <Text style={s.h2}>Family notes</Text>}
          {(r.log || []).map((l) => (
            <View key={l.id} style={s.logRow}>
              {l.photoUrl && <Pic url={l.photoUrl} style={s.logPic} resizeMode="cover" />}
              <View style={{ flex: 1 }}>
                <Text style={s.logBy}>{l.by}{l.rating ? ` · ${'★'.repeat(l.rating)}` : ''} · {new Date(l.at).toLocaleDateString()}</Text>
                {!!l.note && <Text style={s.p}>{l.note}</Text>}
              </View>
              {l.byId === user?.id && <TouchableOpacity onPress={async () => { await recipeCookedDelete(l.id).catch(() => {}); load(); }} hitSlop={8}><Ionicons name="trash-outline" size={18} color={colors.textTertiary} /></TouchableOpacity>}
            </View>
          ))}
        </View>
      </ScrollView>

      {/* cook mode: one big step at a time */}
      <Modal visible={cook !== null} animationType="slide" onRequestClose={() => setCook(null)}>
        {cook !== null && (
          <SafeAreaView style={[s.root, { padding: 20 }]}>
            <View style={s.header}>
              <Text style={s.cookCount}>Step {cook + 1} of {r.steps.length}</Text>
              <View style={{ flex: 1 }} />
              <TouchableOpacity onPress={() => zoom(scale - 0.25)} style={s.hBtn}><Text style={s.aSmall}>A−</Text></TouchableOpacity>
              <TouchableOpacity onPress={() => zoom(scale + 0.25)} style={s.hBtn}><Text style={s.aBig}>A+</Text></TouchableOpacity>
              <TouchableOpacity onPress={() => setCook(null)} style={s.hBtn}><Ionicons name="close" size={28} color={colors.text} /></TouchableOpacity>
            </View>
            {timers.length > 0 && <Text style={s.small}>{timers.map((x) => `${x.label} ${Math.max(0, x.endsAt - now) ? clock((x.endsAt - now) / 1000) : 'DONE'}`).join('   ')}</Text>}
            <ScrollView contentContainerStyle={{ paddingVertical: 20, gap: 18 }} {...touch}>
              {stepIngredients(r.steps[cook]).map((ing, k) => (
                <Text key={k} style={s.cookIng}><Text style={s.qty}>{amount(ing)} </Text>{ing.item}</Text>
              ))}
              <Text style={s.cookStep}>{r.steps[cook].text}</Text>
              {r.steps[cook].timerSec ? (
                <TouchableOpacity style={[s.timerBtn, { alignSelf: 'flex-start' }]} onPress={() => startTimer(cook, r.steps[cook].timerSec)}>
                  <Ionicons name="timer-outline" size={22} color={colors.primary} /><Text style={[s.pillText, { fontSize: 18 }]}>Start {clock(r.steps[cook].timerSec)} timer</Text>
                </TouchableOpacity>
              ) : null}
            </ScrollView>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <TouchableOpacity style={[s.navBtn, s.navAlt, cook === 0 && { opacity: 0.4 }]} disabled={cook === 0} onPress={() => setCook(cook - 1)}><Text style={[s.navText, { color: colors.primary }]}>Back</Text></TouchableOpacity>
              <TouchableOpacity style={s.navBtn} onPress={() => (cook + 1 < r.steps.length ? setCook(cook + 1) : setCook(null))}>
                <Text style={s.navText}>{cook + 1 < r.steps.length ? 'Next' : 'Done'}</Text>
              </TouchableOpacity>
            </View>
          </SafeAreaView>
        )}
      </Modal>

      {/* original card, full screen */}
      <Modal visible={showCard} onRequestClose={() => setShowCard(false)} animationType="fade">
        <View style={{ flex: 1, backgroundColor: '#000' }}>
          <Pic url={r.originalPhotoUrl} style={{ flex: 1 }} resizeMode="contain" />
          <TouchableOpacity onPress={() => setShowCard(false)} style={{ position: 'absolute', top: 40, right: 20 }}><Ionicons name="close" size={32} color="#fff" /></TouchableOpacity>
        </View>
      </Modal>

      {/* I made it */}
      <Modal visible={!!made} transparent animationType="slide" onRequestClose={() => setMade(null)}>
        <View style={s.sheetWrap}>
          {made && (
            <View style={s.sheet}>
              <Text style={s.h2}>How did it turn out?</Text>
              <View style={{ flexDirection: 'row', gap: 8, marginVertical: 8 }}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <TouchableOpacity key={n} onPress={() => setMade({ ...made, rating: n })}><Ionicons name={n <= made.rating ? 'star' : 'star-outline'} size={34} color="#F5A623" /></TouchableOpacity>
                ))}
              </View>
              <TextInput style={s.input} value={made.note} onChangeText={(t) => setMade({ ...made, note: t })} multiline placeholder="Notes for next time (less salt, doubled the garlic…)" placeholderTextColor={colors.textTertiary} />
              <TouchableOpacity style={s.pill} onPress={() => Alert.alert('Add a photo', null, [
                { text: 'Choose from gallery', onPress: async () => { const u = await pickPhoto(false); if (u) setMade((m) => ({ ...m, photo: u })); } },
                { text: 'Take a photo', onPress: async () => { const u = await pickPhoto(true); if (u) setMade((m) => ({ ...m, photo: u })); } },
                { text: 'Cancel', style: 'cancel' },
              ])}><Ionicons name="camera-outline" size={18} color={colors.primary} /><Text style={s.pillText}>{made.photo ? 'Photo added ✓' : 'Add a photo'}</Text></TouchableOpacity>
              <View style={{ flexDirection: 'row', gap: 12, marginTop: 14 }}>
                <TouchableOpacity style={[s.navBtn, s.navAlt]} onPress={() => setMade(null)}><Text style={[s.navText, { color: colors.primary }]}>Cancel</Text></TouchableOpacity>
                <TouchableOpacity style={s.navBtn} disabled={made.saving} onPress={async () => {
                  setMade({ ...made, saving: true });
                  try {
                    const photo = made.photo ? (await recipeUpload(made.photo, 'image/jpeg')).url : null;
                    await recipeCooked(id, made.rating, made.note.trim(), photo);
                    setMade(null); load();
                  } catch (e) { setMade({ ...made, saving: false }); Alert.alert('Could not save', e.message); }
                }}>{made.saving ? <ActivityIndicator color="#fff" /> : <Text style={s.navText}>Save</Text>}</TouchableOpacity>
              </View>
            </View>
          )}
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = (c, k) => StyleSheet.create({
  root: { flex: 1, backgroundColor: c.background },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 6, gap: 2 },
  hBtn: { padding: 8 },
  aSmall: { color: c.text, fontSize: 15, fontWeight: '700' },
  aBig: { color: c.text, fontSize: 21, fontWeight: '700' },
  awake: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 16, paddingBottom: 4 },
  awakeText: { color: c.textTertiary, fontSize: 11 },
  alarmBack: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  alarmCard: { width: '100%', maxWidth: 420, backgroundColor: c.background, borderRadius: 24, padding: 28, alignItems: 'center', gap: 8 },
  alarmEmoji: { fontSize: 64 },
  alarmTitle: { color: c.text, fontSize: 28, fontWeight: '800' },
  alarmText: { color: c.textSecondary, fontSize: 16, textAlign: 'center', marginBottom: 12 },
  alarmBtn: { alignSelf: 'stretch', backgroundColor: c.error, borderRadius: 18, paddingVertical: 18, alignItems: 'center' },
  alarmBtnText: { color: '#fff', fontSize: 20, fontWeight: '800' },
  timerBar: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 12, paddingBottom: 6 },
  timer: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: c.primary, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 },
  timerDone: { backgroundColor: c.error },
  timerText: { color: '#fff', fontWeight: '700', fontSize: 14 * Math.min(k, 1.4), fontVariant: ['tabular-nums'] },
  hero: { width: '100%', aspectRatio: 1.6, backgroundColor: c.surface },
  body: { padding: 16, gap: 8 },
  title: { color: c.text, fontSize: 26 * k, fontWeight: '800', lineHeight: 32 * k },
  meta: { color: c.textSecondary, fontSize: 13 * k },
  p: { color: c.text, fontSize: 16 * k, lineHeight: 24 * k },
  small: { color: c.textTertiary, fontSize: 12 * k, marginTop: 4 },
  link: { color: c.primary, fontWeight: '700', marginTop: 10 },
  story: { backgroundColor: c.surface, borderRadius: 12, padding: 12, gap: 8, marginTop: 6 },
  storyTitle: { color: c.textSecondary, fontWeight: '800', fontSize: 12 * k, letterSpacing: 1, textTransform: 'uppercase' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: c.primary, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 6, alignSelf: 'flex-start' },
  pillText: { color: c.primary, fontWeight: '700', fontSize: 14 * Math.min(k, 1.5) },
  howMuch: { borderWidth: 1.5, borderColor: c.primary, borderRadius: 14, padding: 12, gap: 10, marginTop: 4, marginBottom: 4 },
  howTitle: { color: c.text, fontSize: 16 * Math.min(k, 1.5), fontWeight: '800', textAlign: 'center' },
  howNote: { color: c.textSecondary, fontSize: 12 * k, textAlign: 'center' },
  servings: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  round: { width: 56, height: 56, borderRadius: 28, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' },
  servNum: { color: c.text, fontWeight: '800', fontSize: 30 * Math.min(k, 1.5) },
  servText: { color: c.textSecondary, fontSize: 13 * Math.min(k, 1.5) },
  batchRow: { flexDirection: 'row', gap: 8 },
  batch: { flex: 1, minHeight: 48, borderRadius: 10, borderWidth: 1.5, borderColor: c.primary, alignItems: 'center', justifyContent: 'center' },
  batchOn: { backgroundColor: c.primary },
  batchText: { color: c.text, fontSize: 17, fontWeight: '800' },
  ingHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 8 },
  unitRow: { flexDirection: 'row', backgroundColor: c.surface, borderRadius: 10, padding: 3 },
  unit: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 },
  unitOn: { backgroundColor: c.primary },
  unitText: { color: c.text, fontSize: 12, fontWeight: '600' },
  h2: { color: c.text, fontSize: 20 * k, fontWeight: '800', marginTop: 16 },
  h3: { color: c.textSecondary, fontSize: 14 * k, fontWeight: '700', marginTop: 8 },
  ingRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 5 },
  ing: { color: c.text, fontSize: 17 * k, lineHeight: 24 * k, flex: 1 },
  qty: { fontWeight: '800' },
  note: { color: c.textSecondary },
  done: { color: c.textTertiary, textDecorationLine: 'line-through' },
  stepsHead: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
  cookBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#E8590C', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8 },
  cookText: { color: '#fff', fontWeight: '800' },
  step: { flexDirection: 'row', gap: 12, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
  stepNo: { color: c.primary, fontSize: 20 * k, fontWeight: '800', width: 26 * k },
  stepIng: { color: c.primary, fontSize: 14 * k, fontWeight: '700', lineHeight: 20 * k },
  timerBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: c.surface, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 7, alignSelf: 'flex-start' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 18 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: c.surface, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12 },
  logRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', paddingVertical: 8 },
  logPic: { width: 64, height: 64, borderRadius: 8 },
  logBy: { color: c.textSecondary, fontWeight: '700', fontSize: 13 * k },
  cookCount: { color: c.textSecondary, fontSize: 16, fontWeight: '700' },
  cookIng: { color: c.primary, fontSize: 22 * k, lineHeight: 30 * k },
  cookStep: { color: c.text, fontSize: 26 * k, lineHeight: 38 * k, fontWeight: '500' },
  navBtn: { flex: 1, backgroundColor: c.primary, borderRadius: 14, paddingVertical: 16, alignItems: 'center' },
  navAlt: { backgroundColor: 'transparent', borderWidth: 2, borderColor: c.primary },
  navText: { color: '#fff', fontSize: 18, fontWeight: '800' },
  sheetWrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { backgroundColor: c.background, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 18, paddingBottom: 30, gap: 8 },
  input: { backgroundColor: c.surface, color: c.text, borderRadius: 10, padding: 12, fontSize: 15, minHeight: 70, textAlignVertical: 'top' },
});
