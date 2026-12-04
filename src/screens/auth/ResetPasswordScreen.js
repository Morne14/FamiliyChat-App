import React, { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, ActivityIndicator, Alert,
} from 'react-native';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';

export default function ResetPasswordScreen() {
  const { colors } = useTheme();
  const { clearPasswordReset } = useAuth();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const handleReset = async () => {
    if (password.length < 8) return Alert.alert('Error', 'Password must be at least 8 characters');
    if (password !== confirmPassword) return Alert.alert('Error', 'Passwords do not match');
    setLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      Alert.alert('Password Updated', 'Your password has been reset. Please log in.', [
        { text: 'OK', onPress: clearPasswordReset },
      ]);
    } catch (err) {
      Alert.alert('Error', err.message || 'Invalid or expired link. Please request a new reset email.');
    } finally {
      setLoading(false);
    }
  };

  const s = styles(colors);
  return (
    <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Text style={s.title}>Set New Password</Text>
      <Text style={s.desc}>Choose a strong password for your FamilyChat account.</Text>
      <Text style={s.label}>New Password</Text>
      <TextInput style={s.input} value={password} onChangeText={setPassword}
        secureTextEntry placeholder="At least 8 characters"
        placeholderTextColor={colors.textTertiary} autoCapitalize="none" color={colors.text} />
      <Text style={s.label}>Confirm Password</Text>
      <TextInput style={s.input} value={confirmPassword} onChangeText={setConfirmPassword}
        secureTextEntry placeholder="Repeat password"
        placeholderTextColor={colors.textTertiary} autoCapitalize="none" color={colors.text} />
      <TouchableOpacity style={s.btn} onPress={handleReset} disabled={loading}>
        {loading ? <ActivityIndicator color={colors.background} /> : <Text style={s.btnText}>Reset Password</Text>}
      </TouchableOpacity>
    </KeyboardAvoidingView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background, padding: 24, paddingTop: Platform.OS === 'ios' ? 80 : 60 },
  title: { fontSize: 26, fontWeight: '700', color: c.text, marginBottom: 8 },
  desc: { fontSize: 15, color: c.textSecondary, marginBottom: 32, lineHeight: 22 },
  label: { fontSize: 13, fontWeight: '600', color: c.textSecondary, marginBottom: 6, marginTop: 16 },
  input: {
    backgroundColor: c.inputBg, borderWidth: 1, borderColor: c.border,
    borderRadius: 12, padding: 14, fontSize: 15,
  },
  btn: { backgroundColor: c.accent, borderRadius: 14, padding: 16, alignItems: 'center', marginTop: 32 },
  btnText: { color: c.background, fontSize: 16, fontWeight: '700' },
});
