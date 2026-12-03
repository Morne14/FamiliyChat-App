import React, { useState, useEffect } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet,
  ScrollView, Alert, Modal,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { palettes, paletteOrder } from '../../theme/colors';
import { checkForAppUpdate, describeCurrentVersion } from '../../utils/appUpdates';
import { useAuth } from '../../contexts/AuthContext';
import { getPlannerPrefs, setPlannerPrefs } from '../../api/chat.api';
import Avatar from '../../components/common/Avatar';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function SettingsScreen({ navigation }) {
  const { colors, theme, changeTheme, palette, changePalette } = useTheme();
  const { user, logout } = useAuth();
  const [remindHour, setRemindHour] = useState(undefined); // undefined = loading, null = off
  const [hourPicker, setHourPicker] = useState(false);
  useEffect(() => { getPlannerPrefs().then((p) => setRemindHour(p?.taskRemindHour ?? null)).catch(() => {}); }, []);
  const hourText = (h) => (h === null ? 'Off' : `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`);
  const chooseHour = async (h) => {
    setHourPicker(false);
    try { await setPlannerPrefs(h === null ? { clearHour: true } : { remindHour: h }); setRemindHour(h); }
    catch (e) { Alert.alert('Couldn’t save', e.message || 'Try again.'); }
  };

  const handleLogout = () => {
    Alert.alert('Log out', 'Are you sure?', [
      { text: 'Cancel' },
      { text: 'Log out', style: 'destructive', onPress: logout },
    ]);
  };

  const sections = [
    {
      items: [
        { icon: 'person-outline', label: 'Edit Profile', onPress: () => navigation.navigate('EditProfile') },
        { icon: 'star-outline', label: 'Starred Messages', onPress: () => navigation.navigate('StarredMessages') },
        { icon: 'key-outline', label: 'Change Password', onPress: () => navigation.navigate('ChangePassword') },
        { icon: 'shield-checkmark-outline', label: 'Privacy', onPress: () => navigation.navigate('EditProfile', { section: 'privacy' }) },
        { icon: 'notifications-outline', label: 'Notifications', onPress: () => navigation.navigate('EditProfile', { section: 'notifications' }) },
      ],
    },
    {
      title: 'Colour theme',
      items: paletteOrder.map((id) => ({
        swatch: palettes[id].swatch, label: palettes[id].name, isTheme: true, value: palette === id,
        onPress: () => changePalette(id),
      })),
    },
    {
      title: 'Appearance',
      items: [
        {
          icon: 'sunny-outline', label: 'Light', isTheme: true, value: theme === 'light',
          onPress: () => changeTheme('light'),
        },
        {
          icon: 'moon-outline', label: 'Dark', isTheme: true, value: theme === 'dark',
          onPress: () => changeTheme('dark'),
        },
        {
          icon: 'phone-portrait-outline', label: 'Use system theme', isTheme: true, value: theme === 'system',
          onPress: () => changeTheme('system'),
        },
      ],
    },
    ...(user?.role === 'ADMIN' ? [{
      title: 'Admin',
      items: [
        { icon: 'people-outline', label: 'Manage Family', onPress: () => navigation.navigate('Admin') },
        { icon: 'hardware-chip-outline', label: 'Bots', onPress: () => navigation.navigate('Bots') },
      ],
    }] : []),
    {
      title: 'App',
      items: [
        { icon: 'alarm-outline', label: `Task reminders: ${remindHour === undefined ? '…' : hourText(remindHour)}`, onPress: () => setHourPicker(true) },
        { icon: 'cloud-download-outline', label: 'Check for updates', onPress: () => checkForAppUpdate({ manual: true }) },
      ],
    },
    {
      title: 'Troubleshooting',
      items: [
        { icon: 'bug-outline', label: 'Debug Log', onPress: () => navigation.navigate('DebugLog') },
      ],
    },
    {
      items: [
        { icon: 'log-out-outline', label: 'Log Out', onPress: handleLogout, danger: true },
      ],
    },
  ];

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <Text style={s.headerTitle}>Settings</Text>
      </View>
      <ScrollView>
        <TouchableOpacity style={s.profile} onPress={() => navigation.navigate('Profile')}>
          <Avatar uri={user?.avatar} name={user?.name} size={64} />
          <View style={s.profileInfo}>
            <Text style={s.profileName}>{user?.name}</Text>
            <Text style={s.profileAbout} numberOfLines={1}>{user?.about || 'Hey there!'}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.textTertiary} />
        </TouchableOpacity>

        {sections.map((section, si) => (
          <View key={si} style={s.section}>
            {section.title && <Text style={s.sectionTitle}>{section.title}</Text>}
            <View style={s.sectionCard}>
              {section.items.map((item, ii) => (
                <React.Fragment key={item.label}>
                  <TouchableOpacity style={s.item} onPress={item.onPress}>
                    {item.swatch ? (
                      <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: item.swatch, borderWidth: 1, borderColor: colors.border }} />
                    ) : (
                      <Ionicons name={item.icon} size={22} color={item.danger ? colors.error : colors.primary} />
                    )}
                    <Text style={[s.itemLabel, item.danger && { color: colors.error }]}>{item.label}</Text>
                    {item.isTheme ? (
                      <View style={[s.radio, item.value && { borderColor: colors.accent }]}>
                        {item.value && <View style={[s.radioDot, { backgroundColor: colors.accent }]} />}
                      </View>
                    ) : (
                      <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
                    )}
                  </TouchableOpacity>
                  {ii < section.items.length - 1 && <View style={s.divider} />}
                </React.Fragment>
              ))}
            </View>
          </View>
        ))}

        <Text style={s.version}>FamilyChat · {describeCurrentVersion()}</Text>
      </ScrollView>
      <Modal visible={hourPicker} transparent animationType="fade" onRequestClose={() => setHourPicker(false)}>
        <TouchableOpacity activeOpacity={1} onPress={() => setHourPicker(false)} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 28 }}>
          <View style={{ backgroundColor: colors.surface, borderRadius: 16, padding: 8 }}>
            <Text style={{ color: colors.text, fontSize: 18, fontWeight: '700', padding: 12 }}>Remind me about tasks due today at…</Text>
            {[null, 6, 7, 8, 9, 10, 12, 18].map((h) => (
              <TouchableOpacity key={String(h)} style={{ padding: 14, flexDirection: 'row', justifyContent: 'space-between' }} onPress={() => chooseHour(h)} accessibilityLabel={`Remind at ${hourText(h)}`}>
                <Text style={{ color: colors.text, fontSize: 16 }}>{hourText(h)}</Text>
                {remindHour === h && <Ionicons name="checkmark" size={20} color={colors.primary} />}
              </TouchableOpacity>
            ))}
            <Text style={{ color: colors.textSecondary, fontSize: 12, padding: 12 }}>Uses your phone’s time zone.</Text>
          </View>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.surfaceAlt },
  header: { backgroundColor: c.headerBg, padding: 16 },
  headerTitle: { fontSize: 20, fontWeight: '700', color: c.headerText },
  profile: {
    flexDirection: 'row', alignItems: 'center', padding: 16,
    backgroundColor: c.background, marginBottom: 8, gap: 14,
  },
  profileInfo: { flex: 1 },
  profileName: { fontSize: 18, fontWeight: '700', color: c.text },
  profileAbout: { fontSize: 14, color: c.textSecondary, marginTop: 2 },
  section: { marginBottom: 8 },
  sectionTitle: { fontSize: 12, fontWeight: '600', color: c.textTertiary, paddingHorizontal: 16, paddingVertical: 8 },
  sectionCard: { backgroundColor: c.background },
  item: {
    flexDirection: 'row', alignItems: 'center', gap: 14,
    paddingHorizontal: 16, paddingVertical: 14,
  },
  itemLabel: { flex: 1, fontSize: 15, color: c.text },
  divider: { height: 1, backgroundColor: c.border, marginLeft: 52 },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: c.border, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 10, height: 10, borderRadius: 5 },
  version: { textAlign: 'center', color: c.textTertiary, fontSize: 12, padding: 24 },
});
