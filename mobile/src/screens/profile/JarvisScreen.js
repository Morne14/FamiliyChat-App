import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Switch, TextInput, Alert, ActivityIndicator, RefreshControl, Linking, AppState } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import Avatar from '../../components/common/Avatar';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { logError } from '../../utils/logger';
import {
  jarvisGetSettings, jarvisSaveSettings, jarvisAlertSettings, jarvisSaveAlertSettings, jarvisMemories, jarvisDeleteMemory, jarvisDeleteReminder, jarvisPlaybooks, jarvisDeletePlaybook, jarvisWaiting, jarvisCloseWaiting, jarvisOpenChat, jarvisUsage,
  googleStatus, googleConnectStart, otterStatus, otterConnectStart, otterDisconnect, googleSetScan, googleDisconnect, jarvisGetAvatar, jarvisSetAvatar,
} from '../../api/chat.api';

const TOOL_NAMES = {
  remember_fact: 'Remember things about you', set_reminder: 'Reminders', summarise_chat: 'Summarise chats',
  web_search: 'Search the web', list_tasks: 'Read your tasks', create_task: 'Add tasks', list_events: 'Read the calendar',
  create_event: 'Add calendar events (asks first)', money_summary: 'Budget summary', run_n8n_workflow: 'Run automations (asks first)',
  home_status: 'Home security', gmail_search: 'Read your Gmail (once connected)', find_free_time: 'Find free time in your Google Calendar',
  google_create_event: 'Add Google Calendar events (asks first)', gmail_send: 'Send email and replies (asks first)',
  gmail_draft: 'Save Gmail drafts', gmail_tidy: 'Archive, label and star mail', gmail_trash: 'Move mail to the Bin (asks first)',
  playbook_save: 'Learn how you like tasks done (playbooks)', waiting_add: 'Track replies you are waiting for and nudge you',
  gmail_voice: 'Learn how you write from your sent mail',
};
const LEVEL = { owner: 'Owner', adult: 'Adult', child: 'Child' };
const fmtWhen = (iso) => new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const ALERT_KINDS = [
  ['task_soon', 'Coming up', 'A task starts in 30 min and its steps aren’t done'],
  ['overdue', 'Overdue tasks', 'At midday, with one tap to move them to tomorrow'],
  ['assigned_done', 'Finished tasks', 'When someone finishes a task you gave them'],
  ['birthday', 'Birthdays', '3 days ahead, from the calendar and what Jarvis remembers'],
  ['no_dinner', 'Dinner', 'At 4pm if tomorrow has no dinner on the meal plan'],
  ['budget', 'Budget', 'When a category passes 90% or 100% this month'],
  ['evening', 'Evening preview', 'Tomorrow’s calendar, tasks and dinner'],
  ['meeting_prep', 'Before meetings', '30 min ahead, with related tasks and what you’re waiting on'],
  ['meeting_after', 'After meetings', 'Asks for your actions and turns them into tasks'],
  ['due_today', '2pm check', 'Only if something due today is still open'],
  ['wrap_up', '5pm wrap-up', 'What got done and what is still open. These four are weekdays only'],
];

export default function JarvisScreen({ navigation }) {
  const { colors } = useTheme();
  const s = styles(colors);
  const { user: me } = useAuth();
  const [pic, setPic] = useState(null);
  useEffect(() => { jarvisGetAvatar().then(setPic).catch(() => {}); }, []);
  const changePic = async () => {
    try {
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, allowsEditing: true, aspect: [1, 1], quality: 0.8 });
      if (r.canceled) return;
      await jarvisSetAvatar(r.assets[0]);
      setPic(await jarvisGetAvatar());
      Alert.alert('Picture updated ✓', 'Jarvis’s new picture is saved.');
    } catch (e) { logError('screens/profile/JarvisScreen.js:pic', e); Alert.alert('Couldn’t change the picture', e?.message || 'Try again.'); }
  };
  const [st, setSt] = useState(null);
  const [mem, setMem] = useState([]);
  const [usage, setUsage] = useState(null);
  const [briefTime, setBriefTime] = useState('07:00');
  const [refreshing, setRefreshing] = useState(false);
  const [al, setAl] = useState(null);              // proactive alert settings
  const [times, setTimes] = useState({});
  const [g, setG] = useState(null);                // Google account status
  const [gBusy, setGBusy] = useState(false);
  const [ot, setOt] = useState(null);              // Otter connection status
  const [pb, setPb] = useState([]);              // playbooks
  const [wt, setWt] = useState([]);              // waiting on

  const load = useCallback(async () => {
    try {
      const [a, m] = await Promise.all([jarvisGetSettings(), jarvisMemories()]);
      setSt(a); setMem(m || []); setBriefTime(a.briefTime);
      if (a.level === 'owner') jarvisUsage().then(setUsage).catch(() => {});
      googleStatus().then(setG).catch(() => {});
      otterStatus().then(setOt).catch(() => {});
      jarvisPlaybooks().then((x) => setPb(x || [])).catch(() => {});
      jarvisWaiting().then((x) => setWt(x || [])).catch(() => {});
      jarvisAlertSettings().then((x) => { setAl(x); setTimes({ quietFrom: x.quietFrom, quietTo: x.quietTo, eveningTime: x.eveningTime }); }).catch(() => {});
    } catch (e) { logError('screens/profile/JarvisScreen.js', e); Alert.alert('Couldn’t load Jarvis', e.message || 'Try again.'); }
    setRefreshing(false);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  // coming back from the browser after connecting Google: refresh
  useEffect(() => {
    const sub = AppState.addEventListener('change', (x) => { if (x === 'active') { googleStatus().then(setG).catch(() => {}); otterStatus().then(setOt).catch(() => {}); } });
    return () => sub.remove();
  }, []);
  const connectGoogle = async () => {
    setGBusy(true);
    try { await Linking.openURL(await googleConnectStart()); }
    catch (e) { Alert.alert('Google', e.message || 'Could not open Google'); }
    setGBusy(false);
  };
  const connectOtter = () => Alert.alert('Connect Otter',
    'Otter will ask you to sign in and allow FamilyChat to READ your meetings (it can’t change or delete anything). Jarvis then drafts a recap email in your chat after each new meeting, and can answer questions about your meetings. You can disconnect any time.',
    [{ text: 'Cancel' }, { text: 'Continue', onPress: async () => { try { await Linking.openURL(await otterConnectStart()); } catch (e) { Alert.alert('Otter', e.message || 'Could not open Otter'); } } }]);
  const disconnectOtter = () => Alert.alert('Disconnect Otter?', 'Jarvis stops reading your meetings and the saved access is deleted.', [{ text: 'Cancel' }, {
    text: 'Disconnect', style: 'destructive', onPress: async () => { try { setOt(await otterDisconnect()); } catch (e) { Alert.alert('Otter', e.message || 'Try again.'); } },
  }]);
  const askConnect = (another) => Alert.alert(another ? 'Add another Google account' : 'Connect Google',
    (another ? 'Google will ask which account to use: pick the extra one (or “Use another account”). ' : '') + 'Google will show a warning that FamilyChat isn’t verified (it’s our private family app). Tap Advanced → Go to FamilyChat, then tick every box.\n\nJarvis reads your mail to suggest tasks, writes replies and drafts, and tidies your inbox when you ask. Nothing is sent or binned until you tap Approve on it, and he never deletes mail for good. Nobody else in the family can see your mail.',
    [{ text: 'Cancel' }, { text: 'Continue', onPress: connectGoogle }]);
  const disconnectGoogle = (email) => Alert.alert(email ? `Remove ${email}?` : 'Disconnect Google?', 'Jarvis stops reading that mail and calendar, and Google is told to cancel his access.', [{ text: 'Cancel' }, {
    text: email ? 'Remove' : 'Disconnect', style: 'destructive', onPress: async () => { try { setG(await googleDisconnect(email)); } catch (e) { Alert.alert('Google', e.message || 'Try again.'); } },
  }]);
  const setScan = async (v) => { setG((x) => ({ ...x, gmailScan: v })); try { setG(await googleSetScan(v)); } catch (e) { Alert.alert('Couldn’t save', e.message || 'Try again.'); load(); } };

  const save = async (patch) => {
    const next = { ...st, ...patch };
    setSt(next);
    try { setSt(await jarvisSaveSettings(next)); }
    catch (e) { Alert.alert('Couldn’t save', e.message || 'Try again.'); load(); }
  };
  const saveTime = () => {
    const t = briefTime.trim().padStart(5, '0');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) { Alert.alert('Time', 'Use 24-hour time, like 07:00'); setBriefTime(st.briefTime); return; }
    if (t !== st.briefTime) save({ briefTime: t });
  };
  const saveAl = async (patch) => {
    const next = { ...al, ...patch };
    setAl(next);
    try { setAl(await jarvisSaveAlertSettings(next)); } catch (e) { Alert.alert('Couldn’t save', e.message || 'Try again.'); load(); }
  };
  const saveAlTime = (k) => {
    const t = (times[k] || '').trim().padStart(5, '0');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) { Alert.alert('Time', 'Use 24-hour time, like 21:30'); setTimes((x) => ({ ...x, [k]: al[k] })); return; }
    if (t !== al[k]) saveAl({ [k]: t });
  };
  const toggleKind = (k) => saveAl({ kinds: al.kinds.includes(k) ? al.kinds.filter((x) => x !== k) : [...al.kinds, k] });
  const openChat = async () => {
    try { const { id } = await jarvisOpenChat(); navigation.navigate('Chat', { conversationId: id, title: 'Jarvis' }); }
    catch (e) { Alert.alert('Jarvis', e.message || 'Could not open the chat'); }
  };
  const forget = (m) => Alert.alert('Forget this?', m.fact, [{ text: 'Cancel' }, {
    text: 'Forget', style: 'destructive', onPress: async () => { await jarvisDeleteMemory(m.id).catch(() => {}); setMem((x) => x.filter((y) => y.id !== m.id)); },
  }]);
  const forgetAll = () => Alert.alert('Forget everything?', 'Jarvis will forget every fact it has saved about you. This can’t be undone.', [{ text: 'Cancel' }, {
    text: 'Forget all', style: 'destructive', onPress: async () => { await jarvisDeleteMemory(null).catch(() => {}); setMem([]); },
  }]);
  const openPlaybook = (p) => Alert.alert(p.name + (p.scope === 'family' ? ' (family)' : ''), `${p.whenToUse}\n\n${p.steps}`, [
    { text: 'Close' },
    ...(p.canDelete ? [{ text: 'Delete', style: 'destructive', onPress: async () => { await jarvisDeletePlaybook(p.id).catch(() => {}); setPb((x) => x.filter((y) => y.id !== p.id)); } }] : []),
  ]);
  const stopWaiting = (w) => Alert.alert(`Waiting on ${w.who}`, `${w.topic}\n\nStop tracking this?`, [{ text: 'Keep' }, {
    text: 'Stop tracking', onPress: async () => { await jarvisCloseWaiting(w.id).catch(() => {}); setWt((x) => x.map((y) => (y.id === w.id ? { ...y, status: 'closed', note: 'Closed by you' } : y))); },
  }]);
  const cancelReminder = async (r) => {
    await jarvisDeleteReminder(r.id).catch(() => {});
    setSt((x) => ({ ...x, reminders: x.reminders.filter((y) => y.id !== r.id) }));
  };

  if (!st) return <View style={[s.root, { justifyContent: 'center' }]}><ActivityIndicator color={colors.primary} /></View>;
  const Row = ({ label, sub, value, onChange }) => (
    <View style={s.row}>
      <View style={{ flex: 1 }}><Text style={s.label}>{label}</Text>{!!sub && <Text style={s.sub}>{sub}</Text>}</View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.primary }} />
    </View>
  );

  return (
    <SafeAreaView style={s.root}>
    <View style={s.header}>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => navigation.goBack()}>
        <Ionicons name="arrow-back" size={24} color={colors.headerText} />
      </TouchableOpacity>
      <Text style={s.headerTitle}>Jarvis</Text>
      <View style={{ width: 24 }} />
    </View>
    <ScrollView style={s.root} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}>
      <View style={s.hero}>
        {pic ? <Avatar uri={pic} name="Jarvis" size={90} /> : <Text style={s.heroIcon}>✨</Text>}
        {me?.role === 'ADMIN' && <TouchableOpacity onPress={changePic}><Text style={{ color: colors.primary, fontWeight: '600', marginTop: 4 }}>{pic ? 'Change Jarvis’s picture' : 'Add a picture for Jarvis'}</Text></TouchableOpacity>}
        <Text style={s.heroTitle}>Jarvis</Text>
        <Text style={s.sub}>Your family assistant. Message it directly, say @jarvis in any chat, or long-press a message and tap Ask Jarvis.</Text>
        {!st.brainReady && <Text style={[s.sub, { color: colors.warning || '#d98200', marginTop: 8 }]}>Not switched on yet. Reminders and the morning brief already work.</Text>}
        <TouchableOpacity style={s.primaryBtn} onPress={openChat}><Text style={s.primaryText}>Chat with Jarvis</Text></TouchableOpacity>
      </View>

      <Text style={s.section}>Settings</Text>
      <View style={s.card}>
        <Row label="Jarvis on" sub="Off: Jarvis ignores your messages and @jarvis" value={st.enabled} onChange={(v) => save({ enabled: v })} />
        <Row label="Morning brief" sub="Today’s calendar, tasks and reminders, sent to your Jarvis chat" value={st.morningBrief} onChange={(v) => save({ morningBrief: v })} />
        {st.morningBrief && (
          <View style={s.row}>
            <Text style={[s.label, { flex: 1 }]}>Brief time</Text>
            <TextInput style={s.time} value={briefTime} onChangeText={setBriefTime} onEndEditing={saveTime} keyboardType="numbers-and-punctuation" maxLength={5} />
          </View>
        )}
      </View>

      {al && !al.child && <>
        <Text style={s.section}>Jarvis messages you first</Text>
        <View style={s.card}>
          <Row label="Alerts" sub={`Jarvis tells you when something needs you. At most 10 a day${al.alerts ? ` (${al.today} so far today)` : ''}, never in quiet hours. No AI cost.`}
            value={al.alerts} onChange={(v) => saveAl({ alerts: v })} />
          {al.alerts && <>
            {ALERT_KINDS.map(([k, label, sub]) => <Row key={k} label={label} sub={sub} value={al.kinds.includes(k)} onChange={() => toggleKind(k)} />)}
            {al.kinds.includes('evening') && (
              <View style={s.row}>
                <Text style={[s.label, { flex: 1 }]}>Evening preview time</Text>
                <TextInput style={s.time} value={times.eveningTime} onChangeText={(v) => setTimes((x) => ({ ...x, eveningTime: v }))} onEndEditing={() => saveAlTime('eveningTime')} keyboardType="numbers-and-punctuation" maxLength={5} />
              </View>
            )}
            <View style={s.row}>
              <Text style={[s.label, { flex: 1 }]}>Quiet hours</Text>
              <TextInput style={s.time} value={times.quietFrom} onChangeText={(v) => setTimes((x) => ({ ...x, quietFrom: v }))} onEndEditing={() => saveAlTime('quietFrom')} keyboardType="numbers-and-punctuation" maxLength={5} />
              <Text style={s.sub}>to</Text>
              <TextInput style={s.time} value={times.quietTo} onChangeText={(v) => setTimes((x) => ({ ...x, quietTo: v }))} onEndEditing={() => saveAlTime('quietTo')} keyboardType="numbers-and-punctuation" maxLength={5} />
            </View>
          </>}
        </View>
      </>}

      {g?.allowed && <>
        <Text style={s.section}>Google</Text>
        <View style={s.card}>
          {!g.connected ? (
            <View style={s.row}>
              <View style={{ flex: 1 }}>
                <Text style={s.label}>Connect your Google account</Text>
                <Text style={s.sub}>Jarvis checks Gmail for bills, appointments and school notes and suggests tasks, finds free time and adds events to your Google Calendar. Only you see your mail.</Text>
              </View>
              <TouchableOpacity style={s.smallBtn} onPress={() => askConnect(false)} disabled={gBusy} accessibilityRole="button" accessibilityLabel="Connect Google">
                <Text style={s.primaryText}>{gBusy ? '…' : 'Connect'}</Text>
              </TouchableOpacity>
            </View>
          ) : <>
            {(g.accounts?.length ? g.accounts : [g]).map((a) => (
              <View key={a.email} style={s.row}>
                <Ionicons name="logo-google" size={18} color={a.needsReconnect ? (colors.warning || '#d98200') : colors.primary} />
                <View style={{ flex: 1, marginLeft: 8 }}>
                  <Text style={s.label}>{a.email}</Text>
                  <Text style={[s.sub, a.needsReconnect && { color: colors.warning || '#d98200' }]}>
                    {a.needsReconnect ? 'Google stopped letting Jarvis in. Reconnect to fix it.' : [a.gmail && (a.canAct ? 'Gmail (read, reply, tidy)' : 'Gmail (read-only)'), a.calendar && 'Calendar'].filter(Boolean).join(' · ') || 'Nothing allowed'}
                  </Text>
                </View>
                {(a.needsReconnect || !a.gmail || !a.calendar || !a.canAct) && (
                  <TouchableOpacity style={s.smallBtn} onPress={() => askConnect(false)} disabled={gBusy} accessibilityRole="button" accessibilityLabel={`Reconnect ${a.email}`}>
                    <Text style={s.primaryText}>{!a.needsReconnect && a.gmail && !a.canAct ? 'Allow replies' : 'Reconnect'}</Text>
                  </TouchableOpacity>
                )}
                {(g.accounts?.length || 0) > 1 && (
                  <TouchableOpacity onPress={() => disconnectGoogle(a.email)} style={{ marginLeft: 10, padding: 6 }} accessibilityRole="button" accessibilityLabel={`Remove ${a.email}`}>
                    <Ionicons name="close-circle-outline" size={22} color={colors.error} />
                  </TouchableOpacity>
                )}
              </View>
            ))}
            {(g.accounts?.length || 1) < (g.maxAccounts || 4) && (
              <TouchableOpacity style={s.row} onPress={() => askConnect(true)} disabled={gBusy} accessibilityRole="button" accessibilityLabel="Add another Google account">
                <Ionicons name="add-circle-outline" size={20} color={colors.primary} />
                <Text style={[s.label, { marginLeft: 8, color: colors.primary }]}>Add another Google account</Text>
              </TouchableOpacity>
            )}
            {g.gmail && <Row label="Check my mail for things to do" sub={`At 8:00, 12:00 and 17:00 Jarvis sends one list of up to 4 things to do from new mail; Approve each, or tap ✏️ to tell him what else to do. About 1¢ a day.${g.lastScanAt ? ` Last check: ${fmtWhen(g.lastScanAt)}.` : ''}`}
              value={(g.accounts?.length ? g.accounts.some((a) => a.gmailScan) : g.gmailScan)} onChange={setScan} />}
            <TouchableOpacity style={s.row} onPress={() => disconnectGoogle()} accessibilityRole="button">
              <Text style={[s.label, { color: colors.error }]}>{(g.accounts?.length || 0) > 1 ? 'Disconnect all Google accounts' : 'Disconnect Google'}</Text>
            </TouchableOpacity>
          </>}
        </View>
      </>}

      {g?.allowed && <>
        <Text style={s.section}>Otter meetings</Text>
        <View style={s.card}>
          {ot?.connected ? (
            <>
              <View style={s.row}>
                <View style={{ flex: 1 }}>
                  <Text style={s.label}>{ot.status === 'expired' ? 'Otter stopped letting Jarvis in' : 'Otter is connected'}</Text>
                  <Text style={s.sub}>{ot.status === 'expired' ? 'Reconnect to fix it.' : 'After each new meeting Jarvis drafts a recap email in your chat. You edit and approve it.'}</Text>
                </View>
                {ot.status === 'expired' && <TouchableOpacity style={s.smallBtn} onPress={connectOtter} accessibilityRole="button"><Text style={s.primaryText}>Reconnect</Text></TouchableOpacity>}
              </View>
              <TouchableOpacity style={s.row} onPress={disconnectOtter} accessibilityRole="button"><Text style={[s.label, { color: colors.error }]}>Disconnect Otter</Text></TouchableOpacity>
            </>
          ) : (
            <View style={s.row}>
              <View style={{ flex: 1 }}>
                <Text style={s.label}>Connect Otter</Text>
                <Text style={s.sub}>Jarvis reads your meetings (read-only) and drafts the recap email for you after each one.</Text>
              </View>
              <TouchableOpacity style={s.smallBtn} onPress={connectOtter} accessibilityRole="button" accessibilityLabel="Connect Otter"><Text style={s.primaryText}>Connect</Text></TouchableOpacity>
            </View>
          )}
        </View>
      </>}

      <Text style={s.section}>What Jarvis can do for you ({LEVEL[st.level] || st.level})</Text>
      <View style={s.card}>
        {st.tools.filter((t) => TOOL_NAMES[t.tool]).map((t) => (
          <View key={t.tool} style={s.toolRow}><Ionicons name="checkmark" size={16} color={colors.primary} /><Text style={s.label}>{TOOL_NAMES[t.tool]}</Text></View>
        ))}
      </View>

      <Text style={s.section}>Reminders ({st.reminders.length})</Text>
      <View style={s.card}>
        {st.reminders.length === 0 && <Text style={s.empty}>None. Try “remind me to call Gran at 6pm”.</Text>}
        {st.reminders.map((r) => (
          <View key={r.id} style={s.row}>
            <View style={{ flex: 1 }}><Text style={s.label}>{r.text}</Text><Text style={s.sub}>{fmtWhen(r.dueAt)}</Text></View>
            <TouchableOpacity accessibilityLabel="Cancel reminder" onPress={() => cancelReminder(r)}><Ionicons name="close-circle-outline" size={22} color={colors.textSecondary} /></TouchableOpacity>
          </View>
        ))}
      </View>

      <View style={s.sectionRow}>
        <Text style={s.section}>Memories ({mem.length})</Text>
        {mem.length > 0 && <TouchableOpacity onPress={forgetAll}><Text style={{ color: colors.error }}>Forget all</Text></TouchableOpacity>}
      </View>
      <View style={s.card}>
        {mem.length === 0 && <Text style={s.empty}>Nothing yet. Tell Jarvis “remember that…”. Only you can see these.</Text>}
        {mem.map((m) => (
          <TouchableOpacity key={m.id} style={s.row} onLongPress={() => forget(m)} onPress={() => forget(m)}>
            <Text style={[s.label, { flex: 1 }]}>{m.fact}</Text>
            <Ionicons name="trash-outline" size={18} color={colors.textSecondary} />
          </TouchableOpacity>
        ))}
      </View>

      {st?.level !== 'child' && (
        <>
          <Text style={s.section}>Playbooks ({pb.length})</Text>
          <View style={s.card}>
            {pb.length === 0 && <Text style={s.empty}>None yet. Tell Jarvis “from now on, when I ask for the weekly report, do it like this…” and he saves it as a playbook.</Text>}
            {pb.map((p) => (
              <TouchableOpacity key={p.id} style={s.row} onPress={() => openPlaybook(p)}>
                <View style={{ flex: 1 }}>
                  <Text style={s.label}>{p.name}{p.scope === 'family' ? '  ·  family' : ''}</Text>
                  <Text style={s.sub}>{p.whenToUse}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
              </TouchableOpacity>
            ))}
          </View>

          <Text style={s.section}>Waiting on ({wt.filter((w) => w.status === 'open').length})</Text>
          <View style={s.card}>
            {wt.length === 0 && <Text style={s.empty}>Nothing. Tell Jarvis “I'm waiting on Dave for the invoice, chase Friday” and he checks your inbox that day and only nudges you if there's no reply.</Text>}
            {wt.map((w) => (
              <TouchableOpacity key={w.id} style={s.row} disabled={w.status !== 'open'} onPress={() => stopWaiting(w)}>
                <View style={{ flex: 1 }}>
                  <Text style={s.label}>{w.who} · {w.topic}</Text>
                  <Text style={s.sub}>{w.status === 'open' ? `Checks ${new Date(w.checkAfter).toLocaleDateString()}${w.nudges ? ` · ${w.nudges} nudge${w.nudges > 1 ? 's' : ''} sent` : ''}` : w.status === 'replied' ? '✅ ' + (w.note || 'Reply found') : (w.note || 'Closed')}</Text>
                </View>
                {w.status === 'open' && <Ionicons name="close-circle-outline" size={18} color={colors.textSecondary} />}
              </TouchableOpacity>
            ))}
          </View>
        </>
      )}

      {usage && (
        <>
          <Text style={s.section}>Cost this month (owner only)</Text>
          <View style={s.card}>
            <Text style={s.label}>${Number(usage.costUsd).toFixed(2)} of ${Number(usage.limitUsd).toFixed(2)} limit · {usage.requests} requests</Text>
            {usage.avgLatencyMs != null && <Text style={s.sub}>Average reply time {(usage.avgLatencyMs / 1000).toFixed(1)}s</Text>}
          </View>
        </>
      )}
    </ScrollView>
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  root: { flex: 1, backgroundColor: c.background },
  header: { backgroundColor: c.headerBg, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  headerTitle: { fontSize: 18, fontWeight: '600', color: c.headerText },
  hero: { alignItems: 'center', padding: 16, gap: 4 },
  heroIcon: { fontSize: 40 },
  heroTitle: { fontSize: 22, fontWeight: '700', color: c.text },
  primaryBtn: { marginTop: 12, backgroundColor: c.primary, paddingVertical: 10, paddingHorizontal: 24, borderRadius: 22 },
  primaryText: { color: '#fff', fontWeight: '600', fontSize: 15 },
  smallBtn: { backgroundColor: c.primary, paddingVertical: 7, paddingHorizontal: 14, borderRadius: 18 },
  section: { fontSize: 13, fontWeight: '600', color: c.textSecondary, marginTop: 20, marginBottom: 6, textTransform: 'uppercase' },
  sectionRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  card: { backgroundColor: c.surface || c.card, borderRadius: 12, paddingHorizontal: 14 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
  toolRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, gap: 8 },
  label: { fontSize: 15, color: c.text },
  sub: { fontSize: 13, color: c.textSecondary, marginTop: 2, textAlign: 'left' },
  empty: { fontSize: 14, color: c.textSecondary, paddingVertical: 14 },
  time: { borderWidth: 1, borderColor: c.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4, color: c.text, minWidth: 70, textAlign: 'center' },
});
