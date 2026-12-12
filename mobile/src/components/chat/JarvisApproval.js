import React, { useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native';
import { useTheme } from '../../contexts/ThemeContext';
import { jarvisDecide } from '../../api/chat.api';

const DONE_TEXT = { done: '✓ Approved', cancelled: 'Cancelled', expired: 'Expired', denied: 'Not allowed', failed: 'Didn’t work' };

// Approve / Cancel under a Jarvis reply that wants to do something (e.g. add a calendar event).
// Only the person who asked can decide; the server checks that and the 10-minute limit.
export default function JarvisApproval({ actionId }) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const decide = async (approve) => {
    setBusy(true);
    try { const r = await jarvisDecide(actionId, approve); setStatus(r?.status || 'done'); }
    catch (e) { setStatus(/not found/i.test(e.message) ? 'other' : 'failed'); }
    finally { setBusy(false); }
  };
  if (status) return <Text style={[st.result, { color: colors.textSecondary }]}>{status === 'other' ? 'Only the person who asked can approve this' : DONE_TEXT[status] || status}</Text>;
  return (
    <View style={st.row}>
      {busy ? <ActivityIndicator color={colors.primary} /> : (
        <>
          <TouchableOpacity accessibilityRole="button" style={[st.btn, { backgroundColor: colors.primary }]} onPress={() => decide(true)}>
            <Text style={st.btnText}>Approve</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" style={[st.btn, { borderWidth: 1, borderColor: colors.border }]} onPress={() => decide(false)}>
            <Text style={[st.btnText, { color: colors.text }]}>Cancel</Text>
          </TouchableOpacity>
        </>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8, marginTop: 8 },
  btn: { paddingVertical: 7, paddingHorizontal: 16, borderRadius: 16 },
  btnText: { color: '#fff', fontWeight: '600', fontSize: 14 },
  result: { marginTop: 6, fontSize: 13, fontStyle: 'italic' },
});
