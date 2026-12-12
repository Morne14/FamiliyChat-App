import React, { useCallback, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Modal, TextInput, Alert, Switch, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../contexts/ThemeContext';
import { logError } from '../../utils/logger';
import {
  homeOverview, homeAutomations, homeSaveScene, homeDeleteScene, homeRunScene, homeSaveSchedule, homeToggleSchedule, homeDeleteSchedule,
  homeArmReminderTime, homeAlertPrefs, homeSetAlertPrefs, homeSetArmReminder,
} from '../../api/home.api';

// Scenes (one tap does several things) and schedules (things that happen by themselves at a time or at sunset).
// For safety neither can disarm the alarm or unlock a door: the server refuses, and those options aren't offered here.
export const SCENE_ICONS = ['moon', 'airplane', 'sunny', 'home', 'film', 'gift', 'bed', 'cafe'];
const DAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// what each kind of device can be told to do in a scene/schedule
const OPTIONS = {
  alarm: [['arm_home', 'Arm stay'], ['arm_away', 'Arm away']],
  light: [['turn_on', 'On'], ['turn_off', 'Off']],
  switch: [['turn_on', 'On'], ['turn_off', 'Off']],
  lock: [['lock', 'Lock']],
  climate: [['set_temperature', 'Set °']],
};

const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
export const describeAction = (a, devices) => {
  const d = devices.find((x) => x.id === a.deviceId);
  const name = d ? d.name : 'removed device';
  const what = a.action === 'set_temperature' ? `${a.params?.target}°` : (OPTIONS[d?.kind] || []).find(([k]) => k === a.action)?.[1] || a.action.replace('_', ' ');
  return `${name}: ${what.toLowerCase()}`;
};
const describeWhen = (s) => {
  const days = s.days.length === 7 ? 'every day' : s.days.join() === '1,2,3,4,5' ? 'weekdays' : s.days.join() === '0,6' ? 'weekends' : s.days.map((d) => DAY_NAMES[d]).join(' ');
  if (s.atKind === 'time') return `${s.atTime}, ${days}`;
  const off = s.offsetMin ? ` ${s.offsetMin > 0 ? '+' : '−'}${Math.abs(s.offsetMin)} min` : '';
  return `${s.atKind === 'sunset' ? 'Sunset' : 'Sunrise'}${off}, ${days}`;
};

// starters built from the devices this house actually has
function starters(devices) {
  const by = (k) => devices.filter((d) => d.kind === k);
  const alarm = by('alarm')[0], lights = [...by('light'), ...by('switch')], climate = by('climate')[0], locks = by('lock');
  const off = lights.map((d) => ({ deviceId: d.id, action: 'turn_off', params: {} }));
  const out = [];
  const night = [...(alarm ? [{ deviceId: alarm.id, action: 'arm_home', params: {} }] : []), ...off,
    ...(climate ? [{ deviceId: climate.id, action: 'set_temperature', params: { target: 19 } }] : []), ...locks.map((d) => ({ deviceId: d.id, action: 'lock', params: {} }))];
  if (night.length) out.push({ type: 'scene', name: 'Goodnight', icon: 'moon', actions: night, note: 'Arm stay, lights off, heat 19°, lock up' });
  const away = [...(alarm ? [{ deviceId: alarm.id, action: 'arm_away', params: {} }] : []), ...off,
    ...(climate ? [{ deviceId: climate.id, action: 'set_temperature', params: { target: 17 } }] : []), ...locks.map((d) => ({ deviceId: d.id, action: 'lock', params: {} }))];
  if (away.length) out.push({ type: 'scene', name: 'Away', icon: 'airplane', actions: away, note: 'Arm away, everything off, heat 17°' });
  const porch = lights.find((d) => /porch|outside|front|garden|yard/i.test(d.name)) || lights[0];
  if (porch) out.push({ type: 'schedule', name: `${porch.name} on at sunset`, atKind: 'sunset', offsetMin: 0, days: [0, 1, 2, 3, 4, 5, 6], actions: [{ deviceId: porch.id, action: 'turn_on', params: {} }], note: 'Every evening' });
  if (porch) out.push({ type: 'schedule', name: `${porch.name} off at 23:00`, atKind: 'time', atTime: '23:00', days: [0, 1, 2, 3, 4, 5, 6], actions: [{ deviceId: porch.id, action: 'turn_off', params: {} }], note: 'Every night' });
  const tree = lights.find((d) => /tree|christmas|xmas/i.test(d.name));
  if (tree) {
    out.push({ type: 'schedule', name: `${tree.name} on at 17:00`, atKind: 'time', atTime: '17:00', days: [0, 1, 2, 3, 4, 5, 6], actions: [{ deviceId: tree.id, action: 'turn_on', params: {} }], note: 'Every day' });
    out.push({ type: 'schedule', name: `${tree.name} off at 22:00`, atKind: 'time', atTime: '22:00', days: [0, 1, 2, 3, 4, 5, 6], actions: [{ deviceId: tree.id, action: 'turn_off', params: {} }], note: 'Every day' });
  }
  return out;
}

export default function HomeAutomationScreen({ navigation }) {
  const { colors } = useTheme();
  const s = styles(colors);
  const [auto, setAuto] = useState(null);
  const [isOwner, setIsOwner] = useState(false);
  const [reminder, setReminder] = useState(null);            // 'HH:MM' or null = off
  const [reminderEdit, setReminderEdit] = useState(null);    // text while editing
  const [devices, setDevices] = useState([]);
  const [prefs, setPrefs] = useState(null);
  const [quietEdit, setQuietEdit] = useState(null);       // {start, end} while editing
  const [err, setErr] = useState(null);
  const [sceneEdit, setSceneEdit] = useState(null);       // scene being edited (or {} for new)
  const [schedEdit, setSchedEdit] = useState(null);

  const load = useCallback(async () => {
    try {
      const [a, o, rt, ap] = await Promise.all([homeAutomations(), homeOverview(), homeArmReminderTime().catch(() => null), homeAlertPrefs().catch(() => null)]);
      setAuto(a); setDevices(o.devices.filter((d) => OPTIONS[d.kind])); setIsOwner(!!o.isOwner); setReminder(rt); setPrefs(ap); setErr(null);
    } catch (e) { setErr(e.message || 'Could not load'); logError('screens/main/HomeAutomationScreen.js', e); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const run = async (scene) => {
    try {
      const r = await homeRunScene(scene.id);
      Alert.alert(scene.name, r.skipped.length ? `Done ${r.queued}, skipped ${r.skipped.length}:\n${r.skipped.join('\n')}` : `Sent ${r.queued} ${r.queued === 1 ? 'thing' : 'things'} to the house.`);
    } catch (e) { Alert.alert(scene.name, e.message); }
  };
  const addStarter = async (t) => {
    try {
      if (t.type === 'scene') await homeSaveScene(null, t.name, t.icon, t.actions);
      else await homeSaveSchedule(t);
      load();
    } catch (e) { Alert.alert(t.name, e.message); }
  };
  const savePrefs = async (p) => { const prev = prefs; setPrefs({ ...prefs, ...p }); try { await homeSetAlertPrefs({ ...prefs, ...p }); return true; } catch (e) { setPrefs(prev); Alert.alert('Alerts', e.message); return false; } };
  const remove = (what, name, fn) => Alert.alert(`Delete ${what}?`, what === 'scene' ? `"${name}" and any schedules that use it will be deleted.` : `"${name}" will stop.`, [
    { text: 'Cancel' }, { text: 'Delete', style: 'destructive', onPress: async () => { try { await fn(); load(); } catch (e) { Alert.alert('Delete', e.message); } } },
  ]);

  const header = (
    <View style={s.header}>
      <TouchableOpacity onPress={() => navigation.goBack()} accessibilityLabel="Back" style={{ padding: 4 }}><Ionicons name="chevron-back" size={26} color={colors.text} /></TouchableOpacity>
      <Text style={s.headerTitle}>Scenes & schedules</Text>
    </View>
  );
  if (!auto) return <SafeAreaView style={s.root} edges={['top']}>{header}<View style={s.center}>{err ? <Text style={s.muted}>{err}</Text> : <ActivityIndicator color={colors.primary} />}</View></SafeAreaView>;

  const names = new Set([...auto.scenes.map((x) => x.name), ...auto.schedules.map((x) => x.name)]);
  const ideas = starters(devices).filter((t) => !names.has(t.name));

  return (
    <SafeAreaView style={s.root} edges={['top']}>
      {header}
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        <Text style={s.muted}>For safety, scenes and schedules can arm the alarm and lock doors, but never disarm or unlock. Those always need you and your PIN.</Text>

        <View style={s.sectionRow}>
          <Text style={s.section}>Scenes</Text>
          <TouchableOpacity onPress={() => setSceneEdit({ name: '', icon: 'home', actions: [] })}><Text style={s.link}>+ New scene</Text></TouchableOpacity>
        </View>
        {auto.scenes.length === 0 && <Text style={s.muted}>No scenes yet.</Text>}
        {auto.scenes.map((sc) => (
          <View key={sc.id} style={s.card}>
            <View style={s.rowTop}>
              <Ionicons name={sc.icon || 'home'} size={22} color={colors.primary} />
              <Text style={s.cardTitle}>{sc.name}</Text>
              <TouchableOpacity onPress={() => run(sc)} style={s.runBtn}><Text style={s.runText}>Run</Text></TouchableOpacity>
            </View>
            <Text style={s.muted}>{sc.actions.map((a) => describeAction(a, devices)).join(' · ')}</Text>
            <View style={s.rowBtns}>
              <TouchableOpacity onPress={() => setSceneEdit(sc)}><Text style={s.link}>Edit</Text></TouchableOpacity>
              <TouchableOpacity onPress={() => remove('scene', sc.name, () => homeDeleteScene(sc.id))}><Text style={[s.link, { color: colors.error }]}>Delete</Text></TouchableOpacity>
            </View>
          </View>
        ))}

        <View style={s.sectionRow}>
          <Text style={s.section}>Schedules</Text>
          <TouchableOpacity onPress={() => setSchedEdit({ name: '', atKind: 'time', atTime: '22:00', offsetMin: 0, days: [0, 1, 2, 3, 4, 5, 6], actions: [], sceneId: null })}><Text style={s.link}>+ New schedule</Text></TouchableOpacity>
        </View>
        <Text style={[s.muted, { marginBottom: 8 }]}>Today: sunrise {clock(auto.sun.sunrise)}, sunset {clock(auto.sun.sunset)}</Text>
        {auto.schedules.length === 0 && <Text style={s.muted}>No schedules yet.</Text>}
        {auto.schedules.map((sc) => {
          const scene = auto.scenes.find((x) => x.id === sc.sceneId);
          return (
            <View key={sc.id} style={[s.card, !sc.enabled && { opacity: 0.55 }]}>
              <View style={s.rowTop}>
                <Ionicons name={sc.atKind === 'time' ? 'time-outline' : sc.atKind === 'sunset' ? 'moon-outline' : 'sunny-outline'} size={22} color={colors.primary} />
                <Text style={s.cardTitle}>{sc.name}</Text>
                <Switch value={sc.enabled} onValueChange={async (v) => { try { await homeToggleSchedule(sc.id, v); load(); } catch (e) { Alert.alert(sc.name, e.message); } }} />
              </View>
              <Text style={s.muted}>{describeWhen(sc)} → {scene ? `scene "${scene.name}"` : sc.actions.map((a) => describeAction(a, devices)).join(' · ')}</Text>
              {sc.enabled && sc.nextRunAt && <Text style={s.next}>Next: {new Date(sc.nextRunAt).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}</Text>}
              <View style={s.rowBtns}>
                <TouchableOpacity onPress={() => setSchedEdit(sc)}><Text style={s.link}>Edit</Text></TouchableOpacity>
                <TouchableOpacity onPress={() => remove('schedule', sc.name, () => homeDeleteSchedule(sc.id))}><Text style={[s.link, { color: colors.error }]}>Delete</Text></TouchableOpacity>
              </View>
            </View>
          );
        })}

        <Text style={s.section}>Nightly reminder</Text>
        <View style={s.card}>
          <View style={s.rowTop}>
            <Ionicons name="notifications-outline" size={22} color={colors.primary} />
            <Text style={s.cardTitle}>{reminder ? `Alarm still off at ${reminder}` : 'Off'}</Text>
            {isOwner && <Switch value={!!reminder} onValueChange={async (v) => { try { await homeSetArmReminder(v ? '23:00' : null); load(); } catch (e) { Alert.alert('Reminder', e.message); } }} />}
          </View>
          <Text style={s.muted}>If the alarm is still disarmed at this time, you and the other adults get a message in Jarvis, with any doors or windows left open.</Text>
          {isOwner && reminder && (reminderEdit === null
            ? <TouchableOpacity onPress={() => setReminderEdit(reminder)}><Text style={[s.link, { marginTop: 10 }]}>Change time</Text></TouchableOpacity>
            : (
              <View style={[s.chips, { marginTop: 10, alignItems: 'center' }]}>
                <TextInput value={reminderEdit} onChangeText={(t) => setReminderEdit(t.replace(/[^0-9:]/g, '').slice(0, 5))} keyboardType="numbers-and-punctuation"
                  style={[s.input, { width: 100, textAlign: 'center' }]} placeholder="23:00" placeholderTextColor={colors.textTertiary} />
                <TouchableOpacity onPress={async () => { try { await homeSetArmReminder(reminderEdit); setReminderEdit(null); load(); } catch (e) { Alert.alert('Reminder', e.message); } }} style={s.runBtn}><Text style={s.runText}>Save</Text></TouchableOpacity>
                <TouchableOpacity onPress={() => setReminderEdit(null)}><Text style={s.muted}>Cancel</Text></TouchableOpacity>
              </View>
            ))}
          {!isOwner && <Text style={[s.muted, { marginTop: 6 }]}>The family owner can change it.</Text>}
        </View>

        {prefs && (
          <>
            <Text style={s.section}>My alerts</Text>
            <View style={s.card}>
              <Text style={s.muted}>Just for you. The alarm going off, doors opening while armed and PIN lockouts always come through, day or night.</Text>
              {[['photo', 'Camera pictures with alerts'], ['hub', 'Hub offline / back online'], ['reminder', 'Nightly "alarm still off" reminder']].map(([k, label]) => (
                <View key={k} style={[s.rowTop, { marginTop: 10 }]}>
                  <Text style={[s.label, { flex: 1 }]}>{label}</Text>
                  <Switch value={!!prefs[k]} onValueChange={(v) => savePrefs({ [k]: v })} />
                </View>
              ))}
              <View style={[s.rowTop, { marginTop: 14 }]}>
                <Ionicons name="moon-outline" size={20} color={colors.primary} />
                <Text style={[s.label, { flex: 1 }]}>{prefs.quietStart ? `Quiet hours ${prefs.quietStart}–${prefs.quietEnd}` : 'Quiet hours off'}</Text>
                <Switch value={!!prefs.quietStart} onValueChange={(v) => savePrefs(v ? { quietStart: '23:00', quietEnd: '07:00' } : { quietStart: null, quietEnd: null })} />
              </View>
              <Text style={s.muted}>The others wait and arrive together as one message when quiet hours end.{prefs.held ? ` ${prefs.held} waiting now.` : ''}</Text>
              {prefs.quietStart && (quietEdit === null
                ? <TouchableOpacity onPress={() => setQuietEdit({ start: prefs.quietStart, end: prefs.quietEnd })}><Text style={[s.link, { marginTop: 10 }]}>Change times</Text></TouchableOpacity>
                : (
                  <View style={[s.chips, { marginTop: 10, alignItems: 'center' }]}>
                    {['start', 'end'].map((k) => (
                      <TextInput key={k} value={quietEdit[k]} onChangeText={(t) => setQuietEdit({ ...quietEdit, [k]: t.replace(/[^0-9:]/g, '').slice(0, 5) })} keyboardType="numbers-and-punctuation"
                        style={[s.input, { width: 80, textAlign: 'center' }]} placeholder={k === 'start' ? '23:00' : '07:00'} placeholderTextColor={colors.textTertiary} />
                    ))}
                    <TouchableOpacity onPress={async () => { if (await savePrefs({ quietStart: quietEdit.start, quietEnd: quietEdit.end })) setQuietEdit(null); }} style={s.runBtn}><Text style={s.runText}>Save</Text></TouchableOpacity>
                    <TouchableOpacity onPress={() => setQuietEdit(null)}><Text style={s.muted}>Cancel</Text></TouchableOpacity>
                  </View>
                ))}
            </View>
          </>
        )}

        {ideas.length > 0 && (
          <>
            <Text style={s.section}>Quick start</Text>
            {ideas.map((t) => (
              <TouchableOpacity key={t.name} style={s.idea} onPress={() => addStarter(t)}>
                <Ionicons name={t.type === 'scene' ? (t.icon || 'home') : 'time-outline'} size={20} color={colors.primary} />
                <View style={{ flex: 1 }}><Text style={s.label}>{t.name}</Text><Text style={s.muted}>{t.note}</Text></View>
                <Ionicons name="add-circle" size={24} color={colors.primary} />
              </TouchableOpacity>
            ))}
          </>
        )}
        {devices.length === 0 && <Text style={[s.muted, { marginTop: 16 }]}>Your devices appear here once the home hub is connected.</Text>}
      </ScrollView>

      {sceneEdit && <SceneEditor s={s} colors={colors} scene={sceneEdit} devices={devices} onClose={() => setSceneEdit(null)} onSaved={() => { setSceneEdit(null); load(); }} />}
      {schedEdit && <ScheduleEditor s={s} colors={colors} sched={schedEdit} devices={devices} scenes={auto.scenes} onClose={() => setSchedEdit(null)} onSaved={() => { setSchedEdit(null); load(); }} />}
    </SafeAreaView>
  );
}

// pick, per device, what should happen (or nothing)
function ActionPicker({ s, colors, devices, actions, onChange }) {
  const get = (id) => actions.find((a) => a.deviceId === id);
  const set = (id, action, params = {}) => onChange([...actions.filter((a) => a.deviceId !== id), ...(action ? [{ deviceId: id, action, params }] : [])]);
  if (!devices.length) return <Text style={s.muted}>No devices yet.</Text>;
  return devices.map((d) => {
    const cur = get(d.id);
    return (
      <View key={d.id} style={s.pickRow}>
        <Text style={[s.label, { flex: 1 }]} numberOfLines={1}>{d.name}</Text>
        <View style={s.chips}>
          <TouchableOpacity onPress={() => set(d.id, null)} style={[s.chip, !cur && s.chipOn]}><Text style={[s.chipText, !cur && s.chipTextOn]}>—</Text></TouchableOpacity>
          {OPTIONS[d.kind].map(([k, label]) => (
            <TouchableOpacity key={k} onPress={() => set(d.id, k, k === 'set_temperature' ? { target: cur?.params?.target || 19 } : {})} style={[s.chip, cur?.action === k && s.chipOn]}>
              <Text style={[s.chipText, cur?.action === k && s.chipTextOn]}>{k === 'set_temperature' && cur?.action === k ? `${cur.params.target}°` : label}</Text>
            </TouchableOpacity>
          ))}
          {cur?.action === 'set_temperature' && (
            <>
              <TouchableOpacity onPress={() => set(d.id, 'set_temperature', { target: Math.max(10, cur.params.target - 0.5) })} style={s.chip}><Text style={s.chipText}>−</Text></TouchableOpacity>
              <TouchableOpacity onPress={() => set(d.id, 'set_temperature', { target: Math.min(30, cur.params.target + 0.5) })} style={s.chip}><Text style={s.chipText}>+</Text></TouchableOpacity>
            </>
          )}
        </View>
      </View>
    );
  });
}

function Sheet({ s, title, onClose, onSave, busy, children }) {
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.overlay}>
        <View style={s.sheet}>
          <View style={s.sheetHead}>
            <TouchableOpacity onPress={onClose}><Text style={s.muted}>Cancel</Text></TouchableOpacity>
            <Text style={s.cardTitle}>{title}</Text>
            <TouchableOpacity onPress={onSave} disabled={busy}>{busy ? <ActivityIndicator /> : <Text style={s.link}>Save</Text>}</TouchableOpacity>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled">{children}</ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function SceneEditor({ s, colors, scene, devices, onClose, onSaved }) {
  const [name, setName] = useState(scene.name || '');
  const [icon, setIcon] = useState(scene.icon || 'home');
  const [actions, setActions] = useState(scene.actions || []);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await homeSaveScene(scene.id, name, icon, actions); onSaved(); } catch (e) { Alert.alert('Scene', e.message); } finally { setBusy(false); }
  };
  return (
    <Sheet s={s} title={scene.id ? 'Edit scene' : 'New scene'} onClose={onClose} onSave={save} busy={busy}>
      <TextInput value={name} onChangeText={setName} placeholder="Name, e.g. Movie night" placeholderTextColor={colors.textTertiary} style={s.input} maxLength={40} />
      <View style={[s.chips, { marginVertical: 10 }]}>
        {SCENE_ICONS.map((i) => <TouchableOpacity key={i} onPress={() => setIcon(i)} style={[s.iconPick, icon === i && s.chipOn]}><Ionicons name={i} size={20} color={icon === i ? '#111' : colors.text} /></TouchableOpacity>)}
      </View>
      <Text style={s.section}>What it does</Text>
      <ActionPicker s={s} colors={colors} devices={devices} actions={actions} onChange={setActions} />
    </Sheet>
  );
}

function ScheduleEditor({ s, colors, sched, devices, scenes, onClose, onSaved }) {
  const [v, setV] = useState({ ...sched });
  const [useScene, setUseScene] = useState(!!sched.sceneId);
  const [busy, setBusy] = useState(false);
  const up = (k, val) => setV((x) => ({ ...x, [k]: val }));
  const save = async () => {
    setBusy(true);
    try { await homeSaveSchedule({ ...v, sceneId: useScene ? v.sceneId : null }); onSaved(); } catch (e) { Alert.alert('Schedule', e.message); } finally { setBusy(false); }
  };
  const toggleDay = (d) => up('days', v.days.includes(d) ? v.days.filter((x) => x !== d) : [...v.days, d].sort());
  return (
    <Sheet s={s} title={sched.id ? 'Edit schedule' : 'New schedule'} onClose={onClose} onSave={save} busy={busy}>
      <TextInput value={v.name} onChangeText={(t) => up('name', t)} placeholder="Name, e.g. Porch light on" placeholderTextColor={colors.textTertiary} style={s.input} maxLength={60} />

      <Text style={s.section}>When</Text>
      <View style={s.chips}>
        {[['time', 'At a time'], ['sunset', 'Sunset'], ['sunrise', 'Sunrise']].map(([k, label]) => (
          <TouchableOpacity key={k} onPress={() => up('atKind', k)} style={[s.chip, v.atKind === k && s.chipOn]}><Text style={[s.chipText, v.atKind === k && s.chipTextOn]}>{label}</Text></TouchableOpacity>
        ))}
      </View>
      {v.atKind === 'time' ? (
        <TextInput value={v.atTime || ''} onChangeText={(t) => up('atTime', t.replace(/[^0-9:]/g, '').slice(0, 5))} placeholder="23:00" keyboardType="numbers-and-punctuation"
          placeholderTextColor={colors.textTertiary} style={[s.input, { width: 110, marginTop: 10, textAlign: 'center', fontSize: 20 }]} />
      ) : (
        <View style={[s.chips, { marginTop: 10, alignItems: 'center' }]}>
          <TouchableOpacity onPress={() => up('offsetMin', Math.max(-180, (v.offsetMin || 0) - 15))} style={s.chip}><Text style={s.chipText}>− 15 min</Text></TouchableOpacity>
          <Text style={[s.label, { minWidth: 110, textAlign: 'center' }]}>{v.offsetMin ? `${Math.abs(v.offsetMin)} min ${v.offsetMin > 0 ? 'after' : 'before'}` : `at ${v.atKind}`}</Text>
          <TouchableOpacity onPress={() => up('offsetMin', Math.min(180, (v.offsetMin || 0) + 15))} style={s.chip}><Text style={s.chipText}>+ 15 min</Text></TouchableOpacity>
        </View>
      )}
      <View style={[s.chips, { marginTop: 12 }]}>
        {DAYS.map((d, i) => (
          <TouchableOpacity key={i} accessibilityLabel={DAY_NAMES[i]} onPress={() => toggleDay(i)} style={[s.day, v.days.includes(i) && s.chipOn]}>
            <Text style={[s.chipText, v.days.includes(i) && s.chipTextOn]}>{d}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <Text style={s.section}>What happens</Text>
      {scenes.length > 0 && (
        <View style={[s.chips, { marginBottom: 10 }]}>
          <TouchableOpacity onPress={() => setUseScene(false)} style={[s.chip, !useScene && s.chipOn]}><Text style={[s.chipText, !useScene && s.chipTextOn]}>Pick devices</Text></TouchableOpacity>
          <TouchableOpacity onPress={() => setUseScene(true)} style={[s.chip, useScene && s.chipOn]}><Text style={[s.chipText, useScene && s.chipTextOn]}>Run a scene</Text></TouchableOpacity>
        </View>
      )}
      {useScene
        ? <View style={s.chips}>{scenes.map((sc) => <TouchableOpacity key={sc.id} onPress={() => up('sceneId', sc.id)} style={[s.chip, v.sceneId === sc.id && s.chipOn]}><Text style={[s.chipText, v.sceneId === sc.id && s.chipTextOn]}>{sc.name}</Text></TouchableOpacity>)}</View>
        : <ActionPicker s={s} colors={colors} devices={devices} actions={v.actions || []} onChange={(a) => up('actions', a)} />}
    </Sheet>
  );
}

const styles = (c) => StyleSheet.create({
  root: { flex: 1, backgroundColor: c.background },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 10 },
  headerTitle: { color: c.text, fontSize: 20, fontWeight: '700' },
  muted: { color: c.textSecondary, fontSize: 13 },
  label: { color: c.text, fontSize: 15 },
  link: { color: c.primary, fontSize: 14, fontWeight: '600' },
  next: { color: c.primary, fontSize: 12, marginTop: 4 },
  section: { color: c.textSecondary, fontSize: 13, fontWeight: '600', textTransform: 'uppercase', marginTop: 20, marginBottom: 8, letterSpacing: 0.5 },
  sectionRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  card: { backgroundColor: c.surface, borderRadius: 16, padding: 14, marginBottom: 10 },
  cardTitle: { color: c.text, fontSize: 17, fontWeight: '700', flex: 1 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 6 },
  rowBtns: { flexDirection: 'row', gap: 20, marginTop: 10 },
  runBtn: { backgroundColor: c.primary, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 7 },
  runText: { color: '#111', fontWeight: '700' },
  idea: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: c.surface, borderRadius: 14, padding: 12, marginBottom: 8, borderWidth: 1, borderColor: c.border, borderStyle: 'dashed' },
  overlay: { flex: 1, backgroundColor: c.overlay, justifyContent: 'flex-end' },
  sheet: { backgroundColor: c.background, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 18, paddingBottom: 30, maxHeight: '90%' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, gap: 10 },
  input: { backgroundColor: c.surface, color: c.text, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11, fontSize: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 14, borderWidth: 1, borderColor: c.border },
  chipOn: { backgroundColor: c.primary, borderColor: c.primary },
  chipText: { color: c.text, fontSize: 13, fontWeight: '600' },
  chipTextOn: { color: '#111' },
  iconPick: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: c.border, alignItems: 'center', justifyContent: 'center' },
  day: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, borderColor: c.border, alignItems: 'center', justifyContent: 'center' },
  pickRow: { paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border, gap: 6 },
});
