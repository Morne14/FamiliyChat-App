import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ScrollView, Modal, TextInput, Alert, Share, ActivityIndicator, RefreshControl, Image, Switch, Linking,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../contexts/ThemeContext';
import { serif } from '../../theme/fonts';
import { logError } from '../../utils/logger';
import {
  homeOverview, homeCommand, homeSetPin, homeRequestSnapshot, homeSnapshot, homeCreateHub, homeDeleteHub, homeCommandResult, homeAutomations, homeRunScene,
} from '../../api/home.api';

const ALARM = {
  disarmed: { label: 'Disarmed', icon: 'lock-open-outline', tone: 'muted' },
  armed_home: { label: 'Armed · Stay', icon: 'home', tone: 'ok' },
  armed_away: { label: 'Armed · Away', icon: 'shield-checkmark', tone: 'ok' },
  arming: { label: 'Arming… leave now', icon: 'timer-outline', tone: 'warn' },
  pending: { label: 'Entry delay: disarm now', icon: 'warning', tone: 'warn' },
  triggered: { label: 'ALARM', icon: 'alarm', tone: 'bad' },
};
const MODES = ['heat', 'cool', 'auto', 'off'];
const ago = (iso) => {
  if (!iso) return 'never';
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
};

export default function HomeScreen({ navigation }) {
  const { colors } = useTheme();
  const s = styles(colors);
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [pinFor, setPinFor] = useState(null);          // {device, action} waiting for a PIN
  const [pinSetup, setPinSetup] = useState(false);
  const [camera, setCamera] = useState(null);           // camera open full screen
  const [token, setToken] = useState(null);             // new hub token, shown once
  const [showAllEvents, setShowAllEvents] = useState(false);
  const fastUntil = useRef(0);
  const [scenes, setScenes] = useState([]);
  const [runningScene, setRunningScene] = useState(null);

  const load = useCallback(async () => {
    try { setData(await homeOverview()); setErr(null); }
    catch (e) { setErr(e.message || 'Could not load'); logError('screens/main/HomeScreen.js', e); }
    setRefreshing(false);
  }, []);

  // refresh every 3 s while this tab is open, every second for a few seconds after a command
  useFocusEffect(useCallback(() => {
    let alive = true, timer;
    const tick = async () => { await load(); if (alive) timer = setTimeout(tick, Date.now() < fastUntil.current ? 1000 : 3000); };
    tick();
    homeAutomations().then((a) => alive && setScenes(a.scenes)).catch(() => {});
    return () => { alive = false; clearTimeout(timer); };
  }, [load]));

  // follow a command for up to 20 s and say so if the house refused it (e.g. "can't arm: Back door open")
  const watchResult = async (device, action, id) => {
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      try {
        const r = await homeCommandResult(id);
        if (r.status === 'done') return;
        if (r.status === 'failed') { Alert.alert(device.name, `${action[0].toUpperCase()}${action.slice(1).replace('_', ' ')} didn’t work${r.error ? `: ${r.error}` : ''}`); return; }
        if (r.status === 'expired') { Alert.alert(device.name, 'The house didn’t answer in time. Nothing was changed.'); return; }
      } catch { return; }
    }
  };

  const send = async (device, action, params = {}, pin = null) => {
    try {
      const r = await homeCommand(device.id, action, params, pin);
      if (r?.error) {
        if (r.error === 'Set your security PIN first') { setPinFor(null); setPinSetup(true); return false; }
        Alert.alert(device.name, r.error);
        return false;
      }
      fastUntil.current = Date.now() + 10000;
      load();
      watchResult(device, action, r.id);
      return true;
    } catch (e) { Alert.alert(device.name, e.message || 'Could not send'); return false; }
  };

  if (!data) {
    return (
      <SafeAreaView style={s.root} edges={['top']}>
        <View style={s.header}><Text style={s.headerTitle}>Home</Text></View>
        <View style={s.center}>{err ? <Text style={s.muted}>{err}</Text> : <ActivityIndicator color={colors.primary} />}</View>
      </SafeAreaView>
    );
  }

  const dev = data.devices;
  const alarm = dev.find((d) => d.kind === 'alarm');
  const zones = dev.filter((d) => d.kind === 'zone');
  const cams = dev.filter((d) => d.kind === 'camera');
  const climates = dev.filter((d) => d.kind === 'climate');
  const toggles = dev.filter((d) => ['light', 'switch', 'lock'].includes(d.kind));
  const rooms = [...new Set(toggles.map((d) => d.room || 'Other'))];
  const hub = data.hubs.find((h) => h.online) || data.hubs[0];   // with several hubs, show the one that is up
  const offline = hub && !hub.online;

  const runScene = async (sc) => {
    setRunningScene(sc.id);
    try {
      const r = await homeRunScene(sc.id);
      fastUntil.current = Date.now() + 10000; load();
      if (r.skipped.length) Alert.alert(sc.name, `Skipped ${r.skipped.length}:\n${r.skipped.join('\n')}`);
    } catch (e) { Alert.alert(sc.name, e.message); } finally { setRunningScene(null); }
  };

  const addHub = async () => {
    try { const r = await homeCreateHub('Home'); setToken(r.token); load(); }
    catch (e) { Alert.alert('Add hub', e.message); }
  };
  const removeHub = () => Alert.alert('Remove the home hub?', 'The app stops showing the house until you pair a hub again. The alarm itself is not affected.', [
    { text: 'Cancel' }, { text: 'Remove', style: 'destructive', onPress: async () => { try { await homeDeleteHub(hub.id); load(); } catch (e) { Alert.alert('Remove hub', e.message); } } },
  ]);

  return (
    <SafeAreaView style={s.root} edges={['top']}>
      <View style={s.header}>
        <Text style={s.headerTitle}>Home</Text>
        {hub && (
          <TouchableOpacity onLongPress={data.isOwner ? removeHub : undefined} style={[s.hubChip, offline && { borderColor: colors.error }]}>
            <View style={[s.dot, { backgroundColor: offline ? colors.error : colors.online }]} />
            <Text style={s.hubText}>{offline ? `Offline · ${ago(hub.lastSeenAt)}` : hub.name}</Text>
          </TouchableOpacity>
        )}
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}>

        {!hub && (
          <View style={s.card}>
            <Text style={s.cardTitle}>No home hub yet</Text>
            <Text style={s.muted}>The hub is a small box at home running Home Assistant. It connects the alarm, cameras and smart devices to this tab.</Text>
            {data.isOwner
              ? <TouchableOpacity style={s.primaryBtn} onPress={addHub}><Text style={s.primaryText}>Add hub</Text></TouchableOpacity>
              : <Text style={[s.muted, { marginTop: 8 }]}>Ask the family owner to set it up.</Text>}
          </View>
        )}

        {offline && (
          <View style={[s.banner, { borderColor: colors.error }]}>
            <Ionicons name="cloud-offline-outline" size={18} color={colors.error} />
            <Text style={[s.bannerText, { color: colors.error }]}>Can't reach the house. Showing the last known state. The alarm keeps working on its own.</Text>
          </View>
        )}

        {alarm && <AlarmCard s={s} colors={colors} alarm={alarm} zones={zones}
          onArm={(mode) => {
            const open = zones.filter((z) => z.state.open && !z.state.unavailable);
            if (!open.length) return send(alarm, mode);
            const names = open.map((z) => z.name).join(', ');
            Alert.alert(`${names} ${open.length === 1 ? 'is' : 'are'} open`,
              `Arm anyway and bypass ${open.length === 1 ? 'it' : 'them'}? A bypassed zone isn’t watched until the next disarm.`, [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Bypass & arm', onPress: () => send(alarm, mode, { bypass: open.map((z) => z.id) }) },
              ]);
          }}
          onDisarm={() => (data.pinLockedUntil ? Alert.alert('PIN locked', 'Too many wrong tries. Try again in a few minutes, or use the keypad.') : data.hasPin ? setPinFor({ device: alarm, action: 'disarm' }) : setPinSetup(true))} />}

        {hub && (
          <>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={s.section}>Scenes</Text>
              <TouchableOpacity onPress={() => navigation.navigate('HomeAutomation')}><Text style={[s.link, { paddingTop: 14 }]}>Scenes & schedules</Text></TouchableOpacity>
            </View>
            {scenes.length === 0
              ? <TouchableOpacity onPress={() => navigation.navigate('HomeAutomation')} style={s.card}><Text style={s.muted}>Set up "Goodnight", "Away", or the porch light at sunset →</Text></TouchableOpacity>
              : (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                  {scenes.map((sc) => (
                    <TouchableOpacity key={sc.id} disabled={!!runningScene || offline} onPress={() => runScene(sc)} accessibilityLabel={`Run scene ${sc.name}`}
                      style={[s.sceneBtn, offline && { opacity: 0.5 }]}>
                      {runningScene === sc.id ? <ActivityIndicator color={colors.primary} /> : <Ionicons name={sc.icon || 'home'} size={20} color={colors.primary} />}
                      <Text style={s.sceneText}>{sc.name}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              )}
          </>
        )}

        {zones.length > 0 && (
          <>
            <Text style={s.section}>Doors, windows & motion</Text>
            <View style={s.zoneGrid}>
              {zones.map((z) => (
                <View key={z.id} style={[s.zone, z.state.open && s.zoneOpen]}>
                  <Ionicons name={z.state.open ? 'alert-circle' : 'checkmark-circle'} size={16} color={z.state.open ? colors.error : colors.online} />
                  <Text style={s.zoneName} numberOfLines={1}>{z.name}</Text>
                  <Text style={[s.zoneState, z.state.open && { color: colors.error }]}>{z.state.unavailable ? '?' : z.state.bypassed ? 'Bypassed' : z.state.open ? 'Open' : 'OK'}</Text>
                </View>
              ))}
            </View>
          </>
        )}

        {cams.length > 0 && (
          <>
            <Text style={s.section}>Cameras</Text>
            {cams.map((c) => <CameraTile key={c.id} s={s} colors={colors} cam={c} onOpen={() => setCamera(c)} />)}
          </>
        )}

        {climates.map((c) => <ClimateCard key={c.id} s={s} colors={colors} dev={c} send={send} />)}

        {rooms.map((room) => (
          <View key={room}>
            <Text style={s.section}>{room}</Text>
            <View style={s.card}>
              {toggles.filter((d) => (d.room || 'Other') === room).map((d) => (
                <ToggleRow key={d.id} s={s} colors={colors} dev={d}
                  onChange={(v) => (d.kind === 'lock'
                    ? (v ? send(d, 'lock') : (data.hasPin ? setPinFor({ device: d, action: 'unlock' }) : setPinSetup(true)))
                    : send(d, v ? 'turn_on' : 'turn_off'))} />
              ))}
            </View>
          </View>
        ))}

        {data.events.length > 0 && (
          <>
            <Text style={s.section}>Activity</Text>
            <View style={s.card}>
              {(showAllEvents ? data.events : data.events.slice(0, 8)).map((e) => (
                <View key={e.id} style={s.eventRow}>
                  <Text style={s.eventMsg}>{e.message}{e.by ? <Text style={s.muted}>  · {e.by.split(' ')[0]}</Text> : null}</Text>
                  <Text style={s.eventTime}>{ago(e.at)}</Text>
                </View>
              ))}
              {data.events.length > 8 && !showAllEvents && (
                <TouchableOpacity onPress={() => setShowAllEvents(true)}><Text style={s.link}>Show more</Text></TouchableOpacity>
              )}
              <TouchableOpacity onPress={() => navigation.navigate('HomeHistory')}><Text style={[s.link, { marginTop: 8 }]}>Full history & search →</Text></TouchableOpacity>
            </View>
          </>
        )}

        {hub && (
          <TouchableOpacity onPress={() => setPinSetup(true)} style={{ marginTop: 20, alignItems: 'center' }}>
            <Text style={s.link}>{data.hasPin ? 'Change my security PIN' : 'Set my security PIN'}</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity onPress={() => navigation.navigate('CyncTest')} style={{ marginTop: 14, alignItems: 'center' }}>
          <Text style={s.link}>Connect Cync lights (test)</Text>
        </TouchableOpacity>
      </ScrollView>

      <PinSheet visible={!!pinFor} s={s} colors={colors} title={pinFor?.action === 'unlock' ? `Unlock ${pinFor?.device.name}` : 'Disarm the alarm'}
        onClose={() => setPinFor(null)}
        onSubmit={async (pin) => { const done = await send(pinFor.device, pinFor.action, {}, pin); if (done) setPinFor(null); return done; }} />
      <PinSetup visible={pinSetup} s={s} colors={colors} hasPin={data.hasPin} onClose={() => { setPinSetup(false); load(); }} />
      <CameraModal cam={camera} s={s} colors={colors} onClose={() => setCamera(null)} />
      <Modal visible={!!token} transparent animationType="fade" onRequestClose={() => setToken(null)}>
        <View style={s.overlay}><View style={s.sheet}>
          <Text style={s.cardTitle}>Hub token</Text>
          <Text style={s.muted}>Put this in the home bridge settings (FC_HUB_TOKEN). It is shown only once and lets the hub update the house, so keep it private.</Text>
          <Text selectable style={s.token}>{token}</Text>
          <TouchableOpacity style={s.primaryBtn} onPress={() => Share.share({ message: token })}><Text style={s.primaryText}>Share / copy</Text></TouchableOpacity>
          <TouchableOpacity onPress={() => setToken(null)} style={{ padding: 12 }}><Text style={[s.muted, { textAlign: 'center' }]}>Done</Text></TouchableOpacity>
        </View></View>
      </Modal>
    </SafeAreaView>
  );
}

function AlarmCard({ s, colors, alarm, zones, onArm, onDisarm }) {
  const st = alarm.state.state || 'unknown';
  const a = ALARM[st] || { label: st, icon: 'help-circle-outline', tone: 'muted' };
  const tone = { ok: colors.online, warn: colors.warning, bad: colors.error, muted: colors.textSecondary }[a.tone];
  const open = zones.filter((z) => z.state.open);
  const busy = !!alarm.pending;
  const armed = st !== 'disarmed';
  return (
    <View style={[s.alarmCard, { borderColor: tone }, st === 'triggered' && { backgroundColor: `${colors.error}22` }]}>
      <View style={s.alarmTop}>
        <View style={[s.alarmIcon, { backgroundColor: `${tone}22` }]}><Ionicons name={a.icon} size={30} color={tone} /></View>
        <View style={{ flex: 1 }}>
          <Text style={[s.alarmLabel, { color: tone }]}>{a.label}</Text>
          <Text style={s.muted}>{busy ? 'Sending…' : open.length ? `${open.length} open: ${open.map((z) => z.name).join(', ')}` : 'All zones closed'}</Text>
        </View>
        {busy && <ActivityIndicator color={colors.primary} />}
      </View>
      <View style={s.alarmBtns}>
        {armed ? (
          <TouchableOpacity accessibilityRole="button" style={[s.bigBtn, { backgroundColor: colors.primary }]} onPress={onDisarm} disabled={busy}>
            <Ionicons name="keypad-outline" size={18} color="#111" /><Text style={s.bigBtnText}>Disarm</Text>
          </TouchableOpacity>
        ) : (
          <>
            <TouchableOpacity accessibilityRole="button" style={[s.bigBtn, s.bigBtnAlt]} onPress={() => onArm('arm_home')} disabled={busy}>
              <Ionicons name="home-outline" size={18} color={colors.text} /><Text style={[s.bigBtnText, { color: colors.text }]}>Arm Stay</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" style={[s.bigBtn, { backgroundColor: colors.primary }]} onPress={() => onArm('arm_away')} disabled={busy}>
              <Ionicons name="shield-checkmark-outline" size={18} color="#111" /><Text style={s.bigBtnText}>Arm Away</Text>
            </TouchableOpacity>
          </>
        )}
      </View>
    </View>
  );
}

function CameraTile({ s, colors, cam, onOpen }) {
  const [img, setImg] = useState(null);
  // thumbnail: show the last picture now, ask for a fresh one every 30 s while the tab is open
  useFocusEffect(useCallback(() => {
    let alive = true, fetchT;
    const show = () => homeSnapshot(cam.id).then((r) => { if (alive && r) setImg(r); }).catch(() => {});
    const refresh = () => { homeRequestSnapshot(cam.id).catch(() => {}); clearTimeout(fetchT); fetchT = setTimeout(show, 3500); };
    show(); refresh();
    const every = setInterval(refresh, 30000);
    return () => { alive = false; clearInterval(every); clearTimeout(fetchT); };
  }, [cam.id]));
  // the bridge reports why a camera can't send pictures (unreachable, wrong camera account…)
  const problem = cam.state?.online === false ? 'Camera offline' : cam.state?.error ? 'No picture: tap for details' : null;
  return (
    <TouchableOpacity activeOpacity={0.85} onPress={onOpen} style={s.camTile}>
      {img ? <Image source={{ uri: `data:image/jpeg;base64,${img.jpeg}` }} style={s.camImg} resizeMode="cover" />
        : <View style={[s.camImg, s.center]}><Ionicons name="videocam-outline" size={32} color={colors.textSecondary} /></View>}
      <View style={s.camLabel}><Text style={s.camName}>{cam.name}</Text><Text style={[s.camAgo, problem && { color: '#ffb4a8' }]} numberOfLines={1}>{problem || (img ? ago(img.takenAt) : '…')}</Text></View>
    </TouchableOpacity>
  );
}

function CameraModal({ cam, s, colors, onClose }) {
  const [img, setImg] = useState(null);
  useEffect(() => {
    if (!cam) { setImg(null); return undefined; }
    let alive = true;
    const tick = async () => {
      homeRequestSnapshot(cam.id).catch(() => {});
      try { const r = await homeSnapshot(cam.id); if (alive && r) setImg(r); } catch { /* keep last */ }
    };
    tick();
    const t = setInterval(tick, 2000);
    return () => { alive = false; clearInterval(t); };
  }, [cam]);
  return (
    <Modal visible={!!cam} animationType="fade" onRequestClose={onClose} supportedOrientations={['portrait', 'landscape']}>
      <View style={{ flex: 1, backgroundColor: '#000', justifyContent: 'center' }}>
        {img ? <Image source={{ uri: `data:image/jpeg;base64,${img.jpeg}` }} style={{ width: '100%', aspectRatio: 16 / 9 }} resizeMode="contain" fadeDuration={0} />
          : cam?.state?.error || cam?.state?.online === false
            ? <Text style={{ color: '#fff', textAlign: 'center', paddingHorizontal: 30, fontSize: 15 }}>{cam.state.online === false ? 'The hub can’t reach this camera. Check it has power and Wi-Fi.' : `No picture: ${cam.state.error}`}</Text>
            : <ActivityIndicator color="#fff" />}
        <View style={s.camBar}>
          <Text style={{ color: '#fff', fontWeight: '600', flex: 1 }}>{cam?.name}  <Text style={{ color: '#aaa', fontWeight: '400' }}>{img ? ago(img.takenAt) : ''}</Text></Text>
          <TouchableOpacity onPress={() => Linking.openURL('tapo://').catch(() => Alert.alert('Tapo', 'The Tapo app isn’t installed on this phone.'))} style={{ marginRight: 18 }}>
            <Text style={{ color: '#fff' }}>Live in Tapo</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityLabel="Close camera" onPress={onClose}><Ionicons name="close" size={28} color="#fff" /></TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

function ClimateCard({ s, colors, dev, send }) {
  const st = dev.state;
  const [target, setTarget] = useState(st.target);
  const timer = useRef(null);
  useEffect(() => { if (!timer.current) setTarget(st.target); }, [st.target]);
  const bump = (d) => {
    const next = Math.max(10, Math.min(30, Math.round(((target ?? 20) + d) * 2) / 2));
    setTarget(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; send(dev, 'set_temperature', { target: next }); }, 900);   // wait for the last tap
  };
  return (
    <>
      <Text style={s.section}>{dev.name}</Text>
      <View style={s.card}>
        {st.error ? (
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginBottom: st.current != null ? 10 : 0 }}>
            <Ionicons name="warning-outline" size={16} color={colors.warning} />
            <Text style={[s.muted, { flex: 1, color: colors.warning }]}>{st.error === 'the thermostat no longer accepts this pairing: pair again'
              ? 'The thermostat forgot the hub. Pair it again on the hub computer.' : 'The hub can’t reach the thermostat right now.'}</Text>
          </View>
        ) : null}
        {st.current == null && st.error ? null : (<>
        <View style={s.climateRow}>
          <View>
            <Text style={s.climateNow}>{st.current != null ? `${st.current}°` : '–'}</Text>
            <Text style={s.muted}>{st.action ? `${st.action}` : 'inside'}{st.humidity != null ? ` · ${st.humidity}% humidity` : ''}</Text>
          </View>
          <View style={s.stepper}>
            <TouchableOpacity accessibilityLabel="Colder" style={s.stepBtn} onPress={() => bump(-0.5)} disabled={st.mode === 'off'}><Ionicons name="remove" size={22} color={colors.text} /></TouchableOpacity>
            <View style={{ alignItems: 'center', minWidth: 64 }}><Text style={s.target}>{st.mode === 'off' ? 'Off' : `${target ?? '–'}°`}</Text><Text style={s.muted}>set to</Text></View>
            <TouchableOpacity accessibilityLabel="Warmer" style={s.stepBtn} onPress={() => bump(0.5)} disabled={st.mode === 'off'}><Ionicons name="add" size={22} color={colors.text} /></TouchableOpacity>
          </View>
        </View>
        <View style={s.modes}>
          {MODES.map((m) => (
            <TouchableOpacity key={m} onPress={() => m !== st.mode && send(dev, 'set_mode', { mode: m })} style={[s.mode, st.mode === m && s.modeOn]}>
              <Text style={[s.modeText, st.mode === m && { color: '#111' }]}>{m[0].toUpperCase() + m.slice(1)}</Text>
            </TouchableOpacity>
          ))}
        </View>
        </>)}
      </View>
    </>
  );
}

function ToggleRow({ s, colors, dev, onChange }) {
  const on = dev.kind === 'lock' ? !!dev.state.locked : !!dev.state.on;
  const icon = dev.kind === 'lock' ? (on ? 'lock-closed' : 'lock-open') : dev.kind === 'light' ? (on ? 'bulb' : 'bulb-outline') : 'power';
  return (
    <View style={s.toggleRow}>
      <Ionicons name={icon} size={20} color={on ? colors.primary : colors.textSecondary} />
      <View style={{ flex: 1 }}>
        <Text style={s.label}>{dev.name}</Text>
        {dev.pending ? <Text style={s.muted}>Sending…</Text>
          : dev.kind === 'light' && on && dev.state.brightness != null ? <Text style={s.muted}>{dev.state.brightness}%</Text>
            : dev.kind === 'lock' ? <Text style={s.muted}>{dev.state.jammed ? 'Jammed!' : on ? 'Locked' : 'Unlocked'}</Text> : null}
      </View>
      <Switch value={on} onValueChange={onChange} disabled={!!dev.pending} trackColor={{ true: colors.primary }} thumbColor="#fff" />
    </View>
  );
}

function PinPad({ s, colors, value, onChange }) {
  const press = (k) => onChange(k === '⌫' ? value.slice(0, -1) : (value + k).slice(0, 6));
  return (
    <>
      <View style={s.pinDots}>{[0, 1, 2, 3, 4, 5].map((i) => <View key={i} style={[s.pinDot, i < value.length && { backgroundColor: colors.primary, borderColor: colors.primary }]} />)}</View>
      <View style={s.pad}>
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((k, i) => (
          k === '' ? <View key={i} style={s.key} /> : (
            <TouchableOpacity key={i} accessibilityLabel={k === '⌫' ? 'Delete' : k} style={s.key} onPress={() => press(k)}>
              <Text style={s.keyText}>{k}</Text>
            </TouchableOpacity>)
        ))}
      </View>
    </>
  );
}

function PinSheet({ visible, s, colors, title, onClose, onSubmit }) {
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!visible) setPin(''); }, [visible]);
  useEffect(() => {
    if (pin.length !== 6 || busy) return;
    setBusy(true);
    onSubmit(pin).then((done) => { if (!done) setPin(''); }).finally(() => setBusy(false));
  }, [pin]);   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={s.overlay}><View style={s.sheet}>
        <Text style={[s.cardTitle, { textAlign: 'center' }]}>{title}</Text>
        <Text style={[s.muted, { textAlign: 'center' }]}>Enter your 6-digit security PIN</Text>
        <PinPad s={s} colors={colors} value={pin} onChange={setPin} />
        {busy && <ActivityIndicator color={colors.primary} />}
        <TouchableOpacity onPress={onClose} style={{ padding: 12 }}><Text style={[s.muted, { textAlign: 'center' }]}>Cancel</Text></TouchableOpacity>
      </View></View>
    </Modal>
  );
}

function PinSetup({ visible, s, colors, hasPin, onClose }) {
  const [step, setStep] = useState(0);         // 0 current (if any), 1 new, 2 confirm
  const [oldPin, setOld] = useState('');
  const [pin, setPin] = useState('');
  const [val, setVal] = useState('');
  useEffect(() => { if (visible) { setStep(hasPin ? 0 : 1); setOld(''); setPin(''); setVal(''); } }, [visible, hasPin]);
  useEffect(() => {
    if (val.length !== 6) return;
    if (step === 0) { setOld(val); setVal(''); setStep(1); return; }
    if (step === 1) { setPin(val); setVal(''); setStep(2); return; }
    if (val !== pin) { Alert.alert('PINs don’t match', 'Try again.'); setVal(''); setPin(''); setStep(1); return; }
    homeSetPin(oldPin, pin).then(() => { Alert.alert('Security PIN set', 'You’ll need it to disarm the alarm and unlock doors from the app.'); onClose(); })
      .catch((e) => { Alert.alert('PIN not saved', e.message); setVal(''); setPin(''); setStep(hasPin ? 0 : 1); });
  }, [val]);   // eslint-disable-line react-hooks/exhaustive-deps
  const titles = ['Current PIN', 'Choose a 6-digit PIN', 'Enter it again'];
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={s.overlay}><View style={s.sheet}>
        <Text style={[s.cardTitle, { textAlign: 'center' }]}>{titles[step]}</Text>
        {step === 1 && <Text style={[s.muted, { textAlign: 'center' }]}>Not your bank PIN or your alarm keypad code. Avoid 123456 or repeated digits.</Text>}
        <PinPad s={s} colors={colors} value={val} onChange={setVal} />
        <TouchableOpacity onPress={onClose} style={{ padding: 12 }}><Text style={[s.muted, { textAlign: 'center' }]}>Cancel</Text></TouchableOpacity>
      </View></View>
    </Modal>
  );
}

const styles = (c) => StyleSheet.create({
  root: { flex: 1, backgroundColor: c.background },
  center: { alignItems: 'center', justifyContent: 'center', flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, height: 84, paddingTop: 10 },
  headerTitle: { color: c.text, fontSize: 38, fontFamily: serif, letterSpacing: -0.6 },
  hubChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface },
  dot: { width: 8, height: 8, borderRadius: 4 },
  hubText: { color: c.text, fontSize: 13 },
  banner: { flexDirection: 'row', gap: 8, alignItems: 'center', borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 12 },
  bannerText: { flex: 1, fontSize: 13 },
  card: { backgroundColor: c.surface, borderRadius: 16, padding: 14 },
  cardTitle: { color: c.text, fontSize: 18, fontWeight: '700', marginBottom: 6 },
  muted: { color: c.textSecondary, fontSize: 13 },
  label: { color: c.text, fontSize: 15 },
  link: { color: c.primary, fontSize: 14, fontWeight: '600', paddingTop: 8 },
  section: { color: c.textSecondary, fontSize: 13, fontWeight: '600', textTransform: 'uppercase', marginTop: 22, marginBottom: 8, letterSpacing: 0.5 },
  primaryBtn: { marginTop: 14, backgroundColor: c.primary, borderRadius: 22, paddingVertical: 11, alignItems: 'center' },
  primaryText: { color: '#111', fontWeight: '700', fontSize: 15 },
  alarmCard: { backgroundColor: c.surface, borderRadius: 20, padding: 16, borderWidth: 1.5 },
  alarmTop: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  alarmIcon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  alarmLabel: { fontSize: 24, fontFamily: serif },
  alarmBtns: { flexDirection: 'row', gap: 10, marginTop: 16 },
  bigBtn: { flex: 1, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', borderRadius: 24, paddingVertical: 13 },
  bigBtnAlt: { borderWidth: 1, borderColor: c.border },
  bigBtnText: { color: '#111', fontWeight: '700', fontSize: 15 },
  zoneGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  zone: { width: '48.5%', flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: c.surface, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 10, borderWidth: 1, borderColor: 'transparent' },
  zoneOpen: { borderColor: c.error },
  zoneName: { flex: 1, color: c.text, fontSize: 13 },
  zoneState: { color: c.textSecondary, fontSize: 12, fontWeight: '600' },
  camTile: { borderRadius: 16, overflow: 'hidden', backgroundColor: c.surface, marginBottom: 10 },
  camImg: { width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000' },
  camLabel: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', justifyContent: 'space-between', padding: 10, backgroundColor: 'rgba(0,0,0,0.45)' },
  camName: { color: '#fff', fontWeight: '600' },
  camAgo: { color: '#ddd', fontSize: 12 },
  camBar: { position: 'absolute', top: 40, left: 16, right: 16, flexDirection: 'row', alignItems: 'center' },
  climateRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  climateNow: { color: c.text, fontSize: 40, fontFamily: serif },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepBtn: { width: 42, height: 42, borderRadius: 21, borderWidth: 1, borderColor: c.border, alignItems: 'center', justifyContent: 'center' },
  target: { color: c.primary, fontSize: 24, fontWeight: '700' },
  modes: { flexDirection: 'row', gap: 6, marginTop: 14 },
  mode: { flex: 1, paddingVertical: 8, borderRadius: 14, borderWidth: 1, borderColor: c.border, alignItems: 'center' },
  modeOn: { backgroundColor: c.primary, borderColor: c.primary },
  modeText: { color: c.text, fontSize: 13, fontWeight: '600' },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  sceneBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.surface, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 11, borderWidth: 1, borderColor: c.border },
  sceneText: { color: c.text, fontWeight: '600', fontSize: 15 },
  eventRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
  eventMsg: { color: c.text, fontSize: 14, flex: 1 },
  eventTime: { color: c.textTertiary, fontSize: 12 },
  overlay: { flex: 1, backgroundColor: c.overlay, justifyContent: 'flex-end' },
  sheet: { backgroundColor: c.background, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 30 },
  token: { color: c.text, fontFamily: 'monospace', fontSize: 12, padding: 12, backgroundColor: c.surface, borderRadius: 10, marginTop: 10 },
  pinDots: { flexDirection: 'row', justifyContent: 'center', gap: 14, marginVertical: 20 },
  pinDot: { width: 14, height: 14, borderRadius: 7, borderWidth: 1.5, borderColor: c.textSecondary },
  pad: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', paddingHorizontal: 30 },
  key: { width: '33.3%', height: 64, alignItems: 'center', justifyContent: 'center' },
  keyText: { color: c.text, fontSize: 28 },
});
