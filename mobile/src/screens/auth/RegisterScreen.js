import React, { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, ScrollView, ActivityIndicator,
  Alert, Image,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { getInitials } from '../../utils/formatters';

export default function RegisterScreen({ navigation }) {
  const { register } = useAuth();
  const { colors } = useTheme();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [avatar, setAvatar] = useState(null);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  const pickAvatar = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
    });
    if (!result.canceled) setAvatar(result.assets[0]);
  };

  const handleRegister = async () => {
    if (!name.trim() || !email.trim() || !password) return Alert.alert('Error', 'Please fill in all fields');
    if (password !== confirmPassword) return Alert.alert('Error', 'Passwords do not match');
    if (password.length < 8) return Alert.alert('Error', 'Password must be at least 8 characters');

    setLoading(true);
    try {
      const result = await register({ name: name.trim(), email: email.trim().toLowerCase(), password, avatar });
      if (result?.needsConfirmation) {
        Alert.alert(
          'Check your email',
          `We sent a confirmation link to ${email.trim().toLowerCase()}. Click it to activate your account, then log in.`,
          [{ text: 'OK', onPress: () => navigation.navigate('Login') }]
        );
      }
      // If no needsConfirmation, AuthContext already set the user and RootNavigator navigates automatically
    } catch (err) {
      Alert.alert('Registration Failed', err.message || 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const s = styles(colors);
  return (
    <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
        <TouchableOpacity style={s.backBtn} onPress={() => navigation.goBack()}>
          <Text style={{ color: colors.accent, fontSize: 15 }}>← Back</Text>
        </TouchableOpacity>

        <Text style={s.title}>Create Account</Text>
        <Text style={s.subtitle}>Join your family on FamilyChat</Text>

        <TouchableOpacity style={s.avatarPicker} onPress={pickAvatar}>
          {avatar ? (
            <Image source={{ uri: avatar.uri }} style={s.avatarImg} />
          ) : (
            <View style={[s.avatarPlaceholder, { backgroundColor: colors.primary }]}>
              <Text style={s.avatarInitials}>{getInitials(name) || '+'}</Text>
            </View>
          )}
          <Text style={{ color: colors.accent, marginTop: 8, fontWeight: '500' }}>
            {avatar ? 'Change photo' : 'Add photo (optional)'}
          </Text>
        </TouchableOpacity>

        {[
          { label: 'Full Name', value: name, onChange: setName, placeholder: 'Your name', props: {} },
          { label: 'Email', value: email, onChange: setEmail, placeholder: 'Email address', props: { keyboardType: 'email-address', autoCapitalize: 'none' } },
        ].map(({ label, value, onChange, placeholder, props }) => (
          <View key={label}>
            <Text style={s.label}>{label}</Text>
            <TextInput style={s.input} value={value} onChangeText={onChange} placeholder={placeholder}
              placeholderTextColor={colors.textTertiary} {...props} color={colors.text} />
          </View>
        ))}

        <Text style={s.label}>Password</Text>
        <View style={s.passwordRow}>
          <TextInput style={[s.input, { flex: 1, marginBottom: 0 }]} value={password}
            onChangeText={setPassword} placeholder="At least 8 characters"
            placeholderTextColor={colors.textTertiary} secureTextEntry={!showPassword}
            autoCapitalize="none" color={colors.text} />
          <TouchableOpacity style={s.eyeBtn} onPress={() => setShowPassword((v) => !v)}>
            <Text>{showPassword ? '🙈' : '👁'}</Text>
          </TouchableOpacity>
        </View>

        <Text style={s.label}>Confirm Password</Text>
        <TextInput style={s.input} value={confirmPassword} onChangeText={setConfirmPassword}
          placeholder="Repeat password" placeholderTextColor={colors.textTertiary}
          secureTextEntry={!showPassword} autoCapitalize="none" color={colors.text} />

        <TouchableOpacity style={s.btn} onPress={handleRegister} disabled={loading}>
          {loading ? <ActivityIndicator color={colors.background} /> : <Text style={s.btnText}>Create Account</Text>}
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  scroll: { flexGrow: 1, padding: 24 },
  backBtn: { paddingTop: Platform.OS === 'ios' ? 50 : 20, marginBottom: 16 },
  title: { fontSize: 28, fontWeight: '700', color: c.text },
  subtitle: { fontSize: 15, color: c.textSecondary, marginBottom: 24 },
  avatarPicker: { alignItems: 'center', marginBottom: 24 },
  avatarImg: { width: 90, height: 90, borderRadius: 45 },
  avatarPlaceholder: { width: 90, height: 90, borderRadius: 45, alignItems: 'center', justifyContent: 'center' },
  avatarInitials: { color: '#fff', fontSize: 32, fontWeight: '700' },
  label: { fontSize: 13, fontWeight: '600', color: c.textSecondary, marginBottom: 6, marginTop: 16 },
  input: {
    backgroundColor: c.inputBg, borderWidth: 1, borderColor: c.border,
    borderRadius: 12, padding: 14, fontSize: 15, marginBottom: 4,
  },
  passwordRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  eyeBtn: { padding: 14 },
  btn: { backgroundColor: c.accent, borderRadius: 14, padding: 16, alignItems: 'center', marginTop: 24 },
  btnText: { color: c.background, fontSize: 16, fontWeight: '700' },
});
