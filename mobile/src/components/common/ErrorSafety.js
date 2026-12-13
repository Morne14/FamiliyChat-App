import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, Modal, TextInput, StyleSheet, Animated, KeyboardAvoidingView, Platform } from 'react-native';
import * as Updates from 'expo-updates';
import { onLoggedError } from '../../utils/logger';
import { reportError, flushQueue, isNoise } from '../../utils/errorReporter';

// 1) Every real error is sent to the developer automatically (deduped and rate-limited on the server).
// 2) A small "Something went wrong · Report" bar lets the person add a note about what they were doing.
// 3) A crash shows a proper screen (Report, Restart) instead of a blank one.

const GOLD = '#F2C45A';

export function ErrorReporting() {
  const [last, setLast] = useState(null);       // the error the bar is about
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [sent, setSent] = useState(false);
  const fade = useRef(new Animated.Value(0)).current;
  const timer = useRef(null);
  const seen = useRef(new Map());

  useEffect(() => {
    flushQueue();
    const t = setInterval(flushQueue, 5 * 60 * 1000);
    const off = onLoggedError((e) => {
      if (isNoise(e.message)) return;
      reportError({ message: e.message, stack: e.stack, kind: e.level === 'fatal' ? 'fatal' : 'error', auto: true });
      // the bar: at most one every 20 s, and not for the same message again within 2 min
      const key = e.message.slice(0, 120), now = Date.now();
      if ((seen.current.get(key) || 0) > now - 120000) return;
      seen.current.set(key, now);
      if (timer.current) return;
      setLast(e); setSent(false); setNote('');
      Animated.timing(fade, { toValue: 1, duration: 200, useNativeDriver: true }).start();
      timer.current = setTimeout(() => {
        Animated.timing(fade, { toValue: 0, duration: 300, useNativeDriver: true }).start(() => { setLast(null); setTimeout(() => { timer.current = null; }, 20000); });
      }, 9000);
    });
    return () => { off(); clearInterval(t); clearTimeout(timer.current); };
  }, []);

  const submit = async () => {
    await reportError({ message: last?.message || 'Manual report', stack: last?.stack, kind: 'manual', auto: false, note });
    setSent(true); setOpen(false); setNote('');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {      // the "Thanks, sent" bar goes away by itself
      Animated.timing(fade, { toValue: 0, duration: 300, useNativeDriver: true }).start(() => { setLast(null); setTimeout(() => { timer.current = null; }, 20000); });
    }, 2500);
  };
  if (!last) return null;
  return (
    <>
      <Animated.View pointerEvents="box-none" style={[s.barWrap, { opacity: fade }]}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Report this problem to the developer" style={s.bar} onPress={() => { setOpen(true); clearTimeout(timer.current); }}>
          <Text style={s.barText}>{sent ? '✓ Thanks, sent' : '⚠️ Something went wrong · '}{!sent && <Text style={s.barLink}>Tell the developer</Text>}</Text>
        </TouchableOpacity>
      </Animated.View>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.modalBack}>
          <View style={s.card}>
            <Text style={s.title}>Tell the developer</Text>
            <Text style={s.help}>The error details are already included. What were you doing when it happened? (optional)</Text>
            <TextInput style={s.input} value={note} onChangeText={setNote} placeholder="e.g. I tapped Save on a task" placeholderTextColor="#8a9a90" multiline maxLength={1500} autoFocus />
            <View style={s.row}>
              <TouchableOpacity style={[s.btn, s.ghost]} onPress={() => setOpen(false)}><Text style={s.ghostText}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity style={s.btn} onPress={submit}><Text style={s.btnText}>Send</Text></TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

export class CrashBoundary extends React.Component {
  state = { error: null, sent: false, note: '' };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) {
    reportError({ message: `Screen crashed: ${error?.message || error}`, stack: `${error?.stack || ''}\n${info?.componentStack || ''}`, kind: 'boundary', auto: true });
  }
  render() {
    if (!this.state.error) return this.props.children;
    const { error, sent, note } = this.state;
    return (
      <View style={s.crash}>
        <Text style={s.crashEmoji}>😕</Text>
        <Text style={s.crashTitle}>Something went wrong</Text>
        <Text style={s.crashSub}>It has been sent to the developer. You can add what you were doing, or just restart.</Text>
        <Text style={s.crashErr} numberOfLines={3}>{String(error?.message || error).slice(0, 200)}</Text>
        {!sent && <TextInput style={[s.input, { width: '100%' }]} value={note} onChangeText={(t) => this.setState({ note: t })} placeholder="What were you doing? (optional)" placeholderTextColor="#8a9a90" multiline />}
        <View style={s.row}>
          {!sent
            ? <TouchableOpacity style={[s.btn, s.ghost]} onPress={async () => { await reportError({ message: `Screen crashed: ${error?.message || error}`, stack: error?.stack, kind: 'manual', auto: false, note }); this.setState({ sent: true }); }}><Text style={s.ghostText}>Send note</Text></TouchableOpacity>
            : <Text style={[s.crashSub, { color: GOLD }]}>✓ Sent, thank you</Text>}
          <TouchableOpacity style={s.btn} onPress={() => { Updates.reloadAsync().catch(() => this.setState({ error: null })); }}><Text style={s.btnText}>Restart app</Text></TouchableOpacity>
        </View>
      </View>
    );
  }
}

const s = StyleSheet.create({
  barWrap: { position: 'absolute', left: 12, right: 12, bottom: 96, alignItems: 'center' },
  bar: { backgroundColor: '#2a2a2a', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10, borderWidth: 1, borderColor: '#555' },
  barText: { color: '#fff', fontSize: 13 }, barLink: { color: GOLD, fontWeight: '700' },
  modalBack: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 20 },
  card: { backgroundColor: '#14201a', borderRadius: 16, padding: 18, gap: 10, borderWidth: 1, borderColor: '#2f4a3c' },
  title: { color: '#fff', fontSize: 18, fontWeight: '700' }, help: { color: '#b6c6bc', fontSize: 13 },
  input: { minHeight: 80, borderRadius: 10, borderWidth: 1, borderColor: '#2f4a3c', backgroundColor: '#0b1712', color: '#fff', padding: 10, textAlignVertical: 'top' },
  row: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end', alignItems: 'center' },
  btn: { backgroundColor: GOLD, borderRadius: 10, paddingHorizontal: 18, paddingVertical: 11 }, btnText: { color: '#14201a', fontWeight: '700' },
  ghost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: '#5a6a60' }, ghostText: { color: '#fff', fontWeight: '600' },
  crash: { flex: 1, backgroundColor: '#0b1712', alignItems: 'center', justifyContent: 'center', padding: 28, gap: 12 },
  crashEmoji: { fontSize: 48 }, crashTitle: { color: '#fff', fontSize: 22, fontWeight: '700' },
  crashSub: { color: '#b6c6bc', fontSize: 14, textAlign: 'center' }, crashErr: { color: '#7d8d83', fontSize: 11, textAlign: 'center', fontFamily: 'monospace' },
});
