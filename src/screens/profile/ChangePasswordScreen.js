import React, { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, ActivityIndicator, Alert, ScrollView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';

export default function ChangePasswordScreen({ navigation }) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [show, setShow] = useState(false);

  const handleChange = async () => {
    if (!currentPassword) return Alert.alert('Error', 'Enter your current password');
    if (password.length < 8) return Alert.alert('Error', 'New password must be at least 8 characters');
    if (password !== confirmPassword) return Alert.alert('Error', 'New passwords do not match');
    if (password === currentPassword) return Alert.alert('Error', 'New password must be different from the current one');

    setLoading(true);
    try {
      // Verify the current password before allowing the change —
      // signInWithPassword fails if it's wrong, and refreshes the session if right.
      const { error: verifyError } = await supabase.auth.signInWithPassword({
        email: user.email,
        password: currentPassword,
      });
      if (verifyError) throw new Error('Current password is incorrect');

      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;

      Alert.alert('Password Changed', 'Your password has been updated.', [
        { text: 'OK', onPress: () => navigation.goBack() },
      ]);
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not change password');
    } finally {
      setLoading(false);
    }
  };

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => navigation.goBack()} style={s.backBtn}>
          <Ionicons name="arrow-back" size={24} color={colors.headerText} />
        </TouchableOpacity>
        <Text style={s.headerTitle}>Change Password</Text>
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
          <Text style={s.desc}>Choose a strong password you don't use anywhere else.</Text>

          <Text style={s.label}>Current Password</Text>
          <TextInput style={s.input} value={currentPassword} onChangeText={setCurrentPassword}
            secureTextEntry={!show} placeholder="Current password"
            placeholderTextColor={colors.textTertiary} autoCapitalize="none" color={colors.text} />

          <Text style={s.label}>New Password</Text>
          <TextInput style={s.input} value={password} onChangeText={setPassword}
            secureTextEntry={!show} placeholder="At least 8 characters"
            placeholderTextColor={colors.textTertiary} autoCapitalize="none" color={colors.text} />

          <Text style={s.label}>Confirm New Password</Text>
          <TextInput style={s.input} value={confirmPassword} onChangeText={setConfirmPassword}
            secureTextEntry={!show} placeholder="Repeat new password"
            placeholderTextColor={colors.textTertiary} autoCapitalize="none" color={colors.text} />

          <TouchableOpacity style={s.showRow} onPress={() => setShow((v) => !v)}>
            <Ionicons name={show ? 'eye-off-outline' : 'eye-outline'} size={18} color={colors.textSecondary} />
            <Text style={s.showText}>{show ? 'Hide passwords' : 'Show passwords'}</Text>
          </TouchableOpacity>

          <TouchableOpacity style={[s.btn, loading && { opacity: 0.6 }]} onPress={handleChange} disabled={loading}>
            {loading ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>Update Password</Text>}
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: { backgroundColor: c.headerBg, flexDirection: 'row', alignItems: 'center', padding: 12, gap: 4 },
  backBtn: { padding: 4 },
  headerTitle: { fontSize: 18, fontWeight: '700', color: c.headerText },
  body: { padding: 24 },
  desc: { fontSize: 15, color: c.textSecondary, marginBottom: 16, lineHeight: 22 },
  label: { fontSize: 13, fontWeight: '600', color: c.textSecondary, marginBottom: 6, marginTop: 16 },
  input: {
    backgroundColor: c.inputBg, borderWidth: 1, borderColor: c.border,
    borderRadius: 12, padding: 14, fontSize: 15,
  },
  showRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 16 },
  showText: { fontSize: 14, color: c.textSecondary },
  btn: { backgroundColor: c.accent, borderRadius: 14, padding: 16, alignItems: 'center', marginTop: 32 },
  btnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});
