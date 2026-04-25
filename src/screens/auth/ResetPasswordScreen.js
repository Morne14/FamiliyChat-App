import React, { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, ActivityIndicator, Alert,
} from 'react-native';
import { resetPassword } from '../../api/auth.api';
import { useTheme } from '../../contexts/ThemeContext';

export default function ResetPasswordScreen({ navigation, route }) {
  const { colors } = useTheme();
  const token = route.params?.token || '';
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const handleReset = async () => {
    if (password.length < 8) return Alert.alert('Error', 'Password must be at least 8 characters');
    if (password !== confirmPassword) return Alert.alert('Error', 'Passwords do not match');
    setLoading(true);
    try {
      await resetPassword({ token, password });
      Alert.alert('Success', 'Password reset! Please log in.', [
        { text: 'OK', onPress: () => navigation.navigate('Login') },
      ]);
    } catch (err) {
      Alert.alert('Error', err.response?.data?.error || 'Invalid or expired link');
    } finally {
      setLoading(false);
    }
  };

  const s = styles(colors);
  return (
    <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Text style={s.title}>Set New Password</Text>
      <Text style={s.label}>New Password</Text>
      <TextInput style={s.input} value={password} onChangeText={setPassword}
        secureTextEntry placeholder="At least 8 characters"
        placeholderTextColor={colors.textTertiary} autoCapitalize="none" color={colors.text} />
      <Text style={s.label}>Confirm Password</Text>
      <TextInput style={s.input} value={confirmPassword} onChangeText={setConfirmPassword}
        secureTextEntry placeholder="Repeat password"
        placeholderTextColor={colors.textTertiary} autoCapitalize="none" color={colors.text} />
      <TouchableOpacity style={s.btn} onPress={handleReset} disabled={loading}>
        {loading ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>Reset Password</Text>}
      </TouchableOpacity>
    </KeyboardAvoidingView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background, padding: 24, paddingTop: Platform.OS === 'ios' ? 80 : 40 },
  title: { fontSize: 26, fontWeight: '700', color: c.text, marginBottom: 24 },
  label: { fontSize: 13, fontWeight: '600', color: c.textSecondary, marginBottom: 6, marginTop: 16 },
  input: {
    backgroundColor: c.inputBg, borderWidth: 1, borderColor: c.border,
    borderRadius: 12, padding: 14, fontSize: 15,
  },
  btn: { backgroundColor: c.accent, borderRadius: 14, padding: 16, alignItems: 'center', marginTop: 32 },
  btnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});
