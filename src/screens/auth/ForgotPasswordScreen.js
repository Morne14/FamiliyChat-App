import React, { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, ActivityIndicator, Alert,
} from 'react-native';
import { forgotPassword } from '../../api/auth.api';
import { useTheme } from '../../contexts/ThemeContext';

export default function ForgotPasswordScreen({ navigation }) {
  const { colors } = useTheme();
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  const handleSubmit = async () => {
    if (!email.trim()) return;
    setLoading(true);
    try {
      await forgotPassword(email.trim().toLowerCase());
      setSent(true);
    } catch {
      Alert.alert('Error', 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const s = styles(colors);
  return (
    <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <TouchableOpacity style={s.backBtn} onPress={() => navigation.goBack()}>
        <Text style={{ color: colors.accent, fontSize: 15 }}>← Back</Text>
      </TouchableOpacity>

      {sent ? (
        <View style={s.center}>
          <Text style={s.emoji}>📧</Text>
          <Text style={s.title}>Check your email</Text>
          <Text style={s.desc}>If that email is registered, we've sent a reset link. It expires in 1 hour.</Text>
          <TouchableOpacity style={s.btn} onPress={() => navigation.navigate('Login')}>
            <Text style={s.btnText}>Back to Login</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={s.form}>
          <Text style={s.title}>Forgot Password?</Text>
          <Text style={s.desc}>Enter your email and we'll send you a reset link.</Text>
          <Text style={s.label}>Email</Text>
          <TextInput style={s.input} value={email} onChangeText={setEmail}
            placeholder="Enter your email" placeholderTextColor={colors.textTertiary}
            keyboardType="email-address" autoCapitalize="none" color={colors.text} />
          <TouchableOpacity style={s.btn} onPress={handleSubmit} disabled={loading}>
            {loading ? <ActivityIndicator color={colors.background} /> : <Text style={s.btnText}>Send Reset Link</Text>}
          </TouchableOpacity>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background, padding: 24 },
  backBtn: { paddingTop: Platform.OS === 'ios' ? 50 : 20, marginBottom: 32 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  form: { flex: 1 },
  emoji: { fontSize: 64, marginBottom: 16 },
  title: { fontSize: 26, fontWeight: '700', color: c.text, marginBottom: 8 },
  desc: { fontSize: 15, color: c.textSecondary, marginBottom: 24, lineHeight: 22 },
  label: { fontSize: 13, fontWeight: '600', color: c.textSecondary, marginBottom: 6 },
  input: {
    backgroundColor: c.inputBg, borderWidth: 1, borderColor: c.border,
    borderRadius: 12, padding: 14, fontSize: 15, marginBottom: 16,
  },
  btn: { backgroundColor: c.accent, borderRadius: 14, padding: 16, alignItems: 'center' },
  btnText: { color: c.background, fontSize: 16, fontWeight: '700' },
});
