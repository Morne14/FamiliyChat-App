import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../contexts/ThemeContext';
import { cyncStart, cyncFinish, cyncDevices } from '../../api/cync.api';

// Test: can FamilyChat see your Cync lights? Your login goes only to Cync and is forgotten when you leave.
export default function CyncTestScreen({ navigation }) {
  const { colors } = useTheme();
  const s = styles(colors);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState('login');      // login | code | done
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [homes, setHomes] = useState(null);

  const load = async (user) => { setHomes(await cyncDevices(user)); setStep('done'); setPassword(''); setCode(''); };
  const run = (fn) => async () => { setBusy(true); setErr(null); try { await fn(); } catch (e) { setErr(e.message || 'Something went wrong'); } setBusy(false); };

  const login = run(async () => {
    const r = await cyncStart(email.trim(), password);
    if (r.needsCode) setStep('code'); else await load(r.user);
  });
  const verify = run(async () => load(await cyncFinish(email.trim(), password, code.trim())));

  const count = homes ? homes.reduce((n, h) => n + h.devices.length, 0) : 0;

  return (
    <SafeAreaView style={s.root} edges={['top']}>
      <View style={s.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color={colors.headerText} />
        </TouchableOpacity>
        <Text style={s.headerTitle}>Connect Cync (test)</Text>
        <View style={{ width: 24 }} />
      </View>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: 18 }} keyboardShouldPersistTaps="handled">
          {step !== 'done' && (
            <Text style={s.muted}>
              Checks whether FamilyChat can see your Cync lights. Your login goes straight from this phone to Cync. It isn’t sent to FamilyChat and is forgotten when you leave this screen. Nothing is switched.
            </Text>
          )}

          {step === 'login' && (
            <>
              <Text style={s.label}>Cync email</Text>
              <TextInput style={s.input} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" placeholderTextColor={colors.textTertiary} placeholder="you@example.com" />
              <Text style={s.label}>Cync password</Text>
              <TextInput style={s.input} value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" placeholderTextColor={colors.textTertiary} placeholder="Password" />
              <TouchableOpacity style={[s.btn, (!email || !password || busy) && { opacity: 0.5 }]} disabled={!email || !password || busy} onPress={login}>
                {busy ? <ActivityIndicator color="#111" /> : <Text style={s.btnText}>Log in to Cync</Text>}
              </TouchableOpacity>
            </>
          )}

          {step === 'code' && (
            <>
              <Text style={[s.label, { marginTop: 18 }]}>Cync emailed you a code. Enter it here.</Text>
              <TextInput style={s.input} value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" placeholderTextColor={colors.textTertiary} placeholder="Code" />
              <TouchableOpacity style={[s.btn, (!code || busy) && { opacity: 0.5 }]} disabled={!code || busy} onPress={verify}>
                {busy ? <ActivityIndicator color="#111" /> : <Text style={s.btnText}>Check code</Text>}
              </TouchableOpacity>
            </>
          )}

          {err && <Text style={s.err}>{err}</Text>}

          {step === 'done' && homes && (
            <>
              <View style={s.result}>
                <Ionicons name={count ? 'checkmark-circle' : 'alert-circle'} size={22} color={count ? colors.online : colors.warning} />
                <Text style={s.resultText}>{count ? `Connected. FamilyChat can see ${count} Cync device${count === 1 ? '' : 's'}.` : 'Logged in, but no devices were found on this account.'}</Text>
              </View>
              {homes.map((h) => (
                <View key={h.name} style={{ marginTop: 16 }}>
                  <Text style={s.section}>{h.name}</Text>
                  <View style={s.card}>
                    {h.devices.map((d) => (
                      <View key={d.id} style={s.row}>
                        <Ionicons name="bulb-outline" size={18} color={colors.textSecondary} />
                        <View style={{ flex: 1 }}>
                          <Text style={s.name}>{d.name}</Text>
                          <Text style={s.muted}>{[d.room, `type ${d.type}`, d.wifi ? 'Wi-Fi' : 'Bluetooth (via a Wi-Fi Cync device)'].filter(Boolean).join(' · ')}</Text>
                        </View>
                        {d.online === false && <Text style={[s.muted, { color: colors.error }]}>offline</Text>}
                      </View>
                    ))}
                  </View>
                </View>
              ))}
              <Text style={[s.muted, { marginTop: 16 }]}>Send this list (names and types, not your login) so the next step can be built: switching them from the Home tab.</Text>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  root: { flex: 1, backgroundColor: c.background },
  header: { backgroundColor: c.headerBg, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  headerTitle: { fontSize: 18, fontWeight: '600', color: c.headerText },
  muted: { color: c.textSecondary, fontSize: 13, lineHeight: 18 },
  label: { color: c.text, fontSize: 14, fontWeight: '600', marginTop: 14, marginBottom: 6 },
  input: { backgroundColor: c.inputBg || c.surface, color: c.text, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, borderWidth: 1, borderColor: c.border },
  btn: { marginTop: 18, backgroundColor: c.primary, borderRadius: 22, paddingVertical: 13, alignItems: 'center' },
  btnText: { color: '#111', fontWeight: '700', fontSize: 15 },
  err: { color: c.error, marginTop: 14, fontSize: 14 },
  result: { flexDirection: 'row', gap: 10, alignItems: 'center', backgroundColor: c.surface, borderRadius: 14, padding: 14 },
  resultText: { color: c.text, fontSize: 15, flex: 1 },
  section: { color: c.textSecondary, fontSize: 13, fontWeight: '600', textTransform: 'uppercase', marginBottom: 8 },
  card: { backgroundColor: c.surface, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9 },
  name: { color: c.text, fontSize: 15 },
});
