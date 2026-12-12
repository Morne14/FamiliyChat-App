import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';

// Shown to an account that exists but isn't active: either a brand-new sign-up waiting for the family admin
// to approve it, or a member the admin has disabled. The server refuses all data requests for such accounts.
export default function PendingApprovalScreen() {
  const { colors } = useTheme();
  const { user, refreshProfile, logout } = useAuth();
  const [checking, setChecking] = useState(false);
  const [stillPending, setStillPending] = useState(false);

  const check = async () => {
    setChecking(true);
    setStillPending(false);
    try { await refreshProfile(); setStillPending(true); } finally { setChecking(false); }
  };

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      <Ionicons name="time-outline" size={72} color={colors.primary} />
      <Text style={s.title}>Waiting for approval</Text>
      <Text style={s.body}>
        {user?.name ? `Hi ${user.name.split(' ')[0]}, your` : 'Your'} account isn’t active yet. A family admin needs to approve it
        before you can chat. If you think this is a mistake, ask them to check Settings → Manage Family.
      </Text>
      <TouchableOpacity style={s.primaryBtn} onPress={check} disabled={checking}>
        {checking ? <ActivityIndicator color={colors.background} /> : <Text style={s.primaryText}>Check again</Text>}
      </TouchableOpacity>
      {stillPending && !checking && <Text style={s.hint}>Not approved yet.</Text>}
      <TouchableOpacity onPress={logout} style={s.linkBtn}>
        <Text style={s.linkText}>Log out</Text>
      </TouchableOpacity>
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background, alignItems: 'center', justifyContent: 'center', padding: 32 },
  title: { fontSize: 22, fontWeight: '700', color: c.text, marginTop: 16 },
  body: { fontSize: 15, color: c.textSecondary, textAlign: 'center', marginTop: 12, lineHeight: 22 },
  primaryBtn: { backgroundColor: c.accent, borderRadius: 24, paddingHorizontal: 36, paddingVertical: 13, marginTop: 28, minWidth: 160, alignItems: 'center' },
  primaryText: { color: c.background, fontWeight: '700', fontSize: 15 },
  hint: { color: c.textTertiary, marginTop: 12, fontSize: 13 },
  linkBtn: { marginTop: 20, padding: 8 },
  linkText: { color: c.textSecondary, fontSize: 14 },
});
