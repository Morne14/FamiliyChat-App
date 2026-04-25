import React, { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  SafeAreaView, ScrollView, ActivityIndicator, Alert, Image,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import { updateProfile, updatePrivacy, updateNotificationSettings } from '../../api/user.api';
import Avatar from '../../components/common/Avatar';

export default function EditProfileScreen({ navigation, route }) {
  const section = route.params?.section || 'profile';
  const { colors } = useTheme();
  const { user, updateUser } = useAuth();
  const [name, setName] = useState(user?.name || '');
  const [about, setAbout] = useState(user?.about || '');
  const [avatar, setAvatar] = useState(null);
  const [loading, setLoading] = useState(false);
  const [privacy, setPrivacy] = useState({
    privacyLastSeen: user?.privacyLastSeen || 'everyone',
    privacyAvatar: user?.privacyAvatar || 'everyone',
    privacyStatus: user?.privacyStatus || 'everyone',
  });
  const [notifications, setNotifications] = useState({
    notifyMessages: user?.notifyMessages ?? true,
    notifyCalls: user?.notifyCalls ?? true,
    notifyGroups: user?.notifyGroups ?? true,
  });

  const pickAvatar = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
    });
    if (!result.canceled) setAvatar(result.assets[0]);
  };

  const saveProfile = async () => {
    setLoading(true);
    try {
      const updated = await updateProfile({ name, about, avatar });
      updateUser(updated);
      navigation.goBack();
    } catch { Alert.alert('Error', 'Failed to save'); }
    setLoading(false);
  };

  const savePrivacy = async () => {
    setLoading(true);
    try {
      const updated = await updatePrivacy(privacy);
      updateUser(updated);
      Alert.alert('Saved', 'Privacy settings updated');
    } catch {}
    setLoading(false);
  };

  const saveNotifications = async () => {
    setLoading(true);
    try {
      const updated = await updateNotificationSettings(notifications);
      updateUser(updated);
      Alert.alert('Saved', 'Notification settings updated');
    } catch {}
    setLoading(false);
  };

  const privacyOptions = ['everyone', 'contacts', 'nobody'];

  const PrivacyPicker = ({ label, value, onChange }) => (
    <View style={s.settingRow}>
      <Text style={s.settingLabel}>{label}</Text>
      <View style={s.optionRow}>
        {privacyOptions.map((opt) => (
          <TouchableOpacity key={opt} style={s.optionBtn} onPress={() => onChange(opt)}>
            <View style={[s.radio, value === opt && { borderColor: colors.accent }]}>
              {value === opt && <View style={[s.radioDot, { backgroundColor: colors.accent }]} />}
            </View>
            <Text style={s.optionLabel}>{opt.charAt(0).toUpperCase() + opt.slice(1)}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color={colors.headerText} />
        </TouchableOpacity>
        <Text style={s.headerTitle}>
          {section === 'privacy' ? 'Privacy' : section === 'notifications' ? 'Notifications' : 'Edit Profile'}
        </Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView>
        {section === 'profile' && (
          <>
            <TouchableOpacity style={s.avatarSection} onPress={pickAvatar}>
              {avatar ? (
                <Image source={{ uri: avatar.uri }} style={s.avatarImg} />
              ) : (
                <Avatar uri={user?.avatar} name={user?.name} size={90} />
              )}
              <View style={[s.editOverlay, { backgroundColor: colors.overlay }]}>
                <Ionicons name="camera" size={20} color="#fff" />
              </View>
            </TouchableOpacity>

            <View style={s.form}>
              <Text style={s.label}>Name</Text>
              <TextInput style={s.input} value={name} onChangeText={setName}
                placeholderTextColor={colors.textTertiary} color={colors.text} />
              <Text style={s.label}>About</Text>
              <TextInput style={[s.input, { height: 80 }]} value={about} onChangeText={setAbout}
                multiline maxLength={139} placeholderTextColor={colors.textTertiary} color={colors.text} />
              <Text style={s.charCount}>{about.length}/139</Text>
            </View>

            <TouchableOpacity style={s.saveBtn} onPress={saveProfile} disabled={loading}>
              {loading ? <ActivityIndicator color="#fff" /> : <Text style={s.saveBtnText}>Save</Text>}
            </TouchableOpacity>
          </>
        )}

        {section === 'privacy' && (
          <View style={s.form}>
            <PrivacyPicker label="Last seen" value={privacy.privacyLastSeen}
              onChange={(v) => setPrivacy((p) => ({ ...p, privacyLastSeen: v }))} />
            <PrivacyPicker label="Profile photo" value={privacy.privacyAvatar}
              onChange={(v) => setPrivacy((p) => ({ ...p, privacyAvatar: v }))} />
            <PrivacyPicker label="Status" value={privacy.privacyStatus}
              onChange={(v) => setPrivacy((p) => ({ ...p, privacyStatus: v }))} />
            <TouchableOpacity style={s.saveBtn} onPress={savePrivacy} disabled={loading}>
              {loading ? <ActivityIndicator color="#fff" /> : <Text style={s.saveBtnText}>Save</Text>}
            </TouchableOpacity>
          </View>
        )}

        {section === 'notifications' && (
          <View style={s.form}>
            {[
              { label: 'Message notifications', key: 'notifyMessages' },
              { label: 'Call notifications', key: 'notifyCalls' },
              { label: 'Group notifications', key: 'notifyGroups' },
            ].map(({ label, key }) => (
              <TouchableOpacity key={key} style={s.toggleRow}
                onPress={() => setNotifications((n) => ({ ...n, [key]: !n[key] }))}>
                <Text style={s.toggleLabel}>{label}</Text>
                <View style={[s.toggle, { backgroundColor: notifications[key] ? colors.accent : colors.border }]}>
                  <View style={[s.toggleThumb, { transform: [{ translateX: notifications[key] ? 22 : 2 }] }]} />
                </View>
              </TouchableOpacity>
            ))}
            <TouchableOpacity style={s.saveBtn} onPress={saveNotifications} disabled={loading}>
              {loading ? <ActivityIndicator color="#fff" /> : <Text style={s.saveBtnText}>Save</Text>}
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: {
    backgroundColor: c.headerBg, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12,
  },
  headerTitle: { fontSize: 18, fontWeight: '600', color: c.headerText },
  avatarSection: { alignItems: 'center', padding: 24, position: 'relative' },
  avatarImg: { width: 90, height: 90, borderRadius: 45 },
  editOverlay: {
    position: 'absolute', bottom: 24, right: '50%', marginRight: -45,
    width: 90, height: 90, borderRadius: 45,
    alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 8,
  },
  form: { padding: 16 },
  label: { fontSize: 13, fontWeight: '600', color: c.textSecondary, marginBottom: 6, marginTop: 16 },
  input: {
    backgroundColor: c.surface, borderRadius: 12, padding: 14,
    fontSize: 15, borderWidth: 1, borderColor: c.border,
  },
  charCount: { fontSize: 12, color: c.textTertiary, textAlign: 'right', marginTop: 4 },
  saveBtn: { backgroundColor: c.accent, borderRadius: 14, padding: 16, alignItems: 'center', margin: 16 },
  saveBtnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  settingRow: { marginBottom: 20 },
  settingLabel: { fontSize: 15, fontWeight: '600', color: c.text, marginBottom: 10 },
  optionRow: { flexDirection: 'row', gap: 16 },
  optionBtn: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: c.border, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 10, height: 10, borderRadius: 5 },
  optionLabel: { fontSize: 14, color: c.text },
  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: c.border },
  toggleLabel: { fontSize: 15, color: c.text },
  toggle: { width: 48, height: 26, borderRadius: 13 },
  toggleThumb: { position: 'absolute', width: 22, height: 22, borderRadius: 11, backgroundColor: '#fff', top: 2 },
});
