import React, { useState, useCallback } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  Alert, ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import { adminListUsers, adminSetRole, adminSetActive } from '../../api/user.api';
import { logError } from '../../utils/logger';
import Avatar from '../../components/common/Avatar';

/**
 * Family admin: promote/demote members and enable/disable accounts.
 *
 * This screen previously called a REST backend (api.get('/admin/users')) that no
 * longer exists. `api` is the Supabase client, so `api.get` was undefined and the
 * screen threw a TypeError as soon as it mounted. It now uses the fc_admin_* RPCs.
 *
 * The "Child Safety" tab and contact-approval flow were removed: they were never
 * wired to anything, and the backing ChildContactApproval table was empty and has
 * been dropped.
 */
export default function AdminScreen({ navigation }) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    try {
      const data = await adminListUsers();
      // People waiting for approval go first so a new sign-up is the first thing an admin sees
      setUsers((Array.isArray(data) ? data : []).sort((a, b) => Number(a.isActive) - Number(b.isActive)));
    } catch (e) {
      logError('screens/admin/AdminScreen.js', e);
      Alert.alert('Error', e.message || 'Could not load members');
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const changeRole = (u) => {
    const next = u.role === 'ADMIN' ? 'MEMBER' : 'ADMIN';
    Alert.alert(
      next === 'ADMIN' ? 'Make admin' : 'Remove admin',
      next === 'ADMIN'
        ? `${u.name} will be able to manage the family.`
        : `${u.name} will become a regular member.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm',
          onPress: async () => {
            setBusyId(u.id);
            try {
              await adminSetRole(u.id, next);
              setUsers((prev) => prev.map((x) => (x.id === u.id ? { ...x, role: next } : x)));
            } catch (e) {
              logError('screens/admin/AdminScreen.js', e);
              Alert.alert('Error', e.message || 'Could not change role');
            } finally {
              setBusyId(null);
            }
          },
        },
      ]
    );
  };

  const changeActive = (u) => {
    const next = !u.isActive;
    Alert.alert(
      next ? 'Enable account' : 'Disable account',
      next
        ? `${u.name} will be able to use FamilyChat again.`
        : `${u.name} will be blocked from using FamilyChat.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: next ? 'Enable' : 'Disable',
          style: next ? 'default' : 'destructive',
          onPress: async () => {
            setBusyId(u.id);
            try {
              await adminSetActive(u.id, next);
              setUsers((prev) => prev.map((x) => (x.id === u.id ? { ...x, isActive: next } : x)));
            } catch (e) {
              logError('screens/admin/AdminScreen.js', e);
              Alert.alert('Error', e.message || 'Could not update account');
            } finally {
              setBusyId(null);
            }
          },
        },
      ]
    );
  };

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => navigation.goBack()} style={s.iconBtn}>
          <Ionicons name="arrow-back" size={24} color={colors.headerText} />
        </TouchableOpacity>
        <Text style={s.headerTitle}>Family Admin</Text>
        <View style={{ width: 40 }} />
      </View>

      {loading ? (
        <ActivityIndicator style={{ flex: 1 }} color={colors.primary} />
      ) : (
        <FlatList
          data={users}
          keyExtractor={(item) => item.id}
          ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: colors.border }} />}
          ListEmptyComponent={<View style={s.empty}><Text style={s.emptyText}>No members found</Text></View>}
          renderItem={({ item }) => {
            const isMe = item.id === user?.id;
            return (
              <View style={s.userItem}>
                <Avatar uri={item.avatar} name={item.name} size={44} />
                <View style={s.userInfo}>
                  <Text style={s.userName}>{item.name}{isMe ? ' (you)' : ''}</Text>
                  <Text style={s.userEmail} numberOfLines={1}>{item.email}</Text>
                  <View style={s.badges}>
                    <View style={[s.badge, { backgroundColor: item.role === 'ADMIN' ? `${colors.primary}30` : `${colors.accent}20` }]}>
                      <Text style={[s.badgeText, { color: item.role === 'ADMIN' ? colors.primary : colors.accent }]}>{item.role}</Text>
                    </View>
                    {!item.isActive && (
                      <View style={[s.badge, { backgroundColor: `${colors.error}20` }]}>
                        <Text style={[s.badgeText, { color: colors.error }]}>Not approved — tap ✓ to let them in</Text>
                      </View>
                    )}
                  </View>
                </View>
                {busyId === item.id ? (
                  <ActivityIndicator color={colors.primary} style={{ marginRight: 12 }} />
                ) : (
                  <View style={s.actions}>
                    <TouchableOpacity style={s.actionBtn} onPress={() => changeRole(item)}>
                      <Ionicons name={item.role === 'ADMIN' ? 'person' : 'shield'} size={18} color={colors.primary} />
                    </TouchableOpacity>
                    <TouchableOpacity style={s.actionBtn} onPress={() => changeActive(item)} disabled={isMe}>
                      <Ionicons
                        name={item.isActive ? 'ban' : 'checkmark-circle'}
                        size={18}
                        color={isMe ? colors.border : (item.isActive ? colors.error : colors.accent)}
                      />
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            );
          }}
        />
      )}
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: {
    backgroundColor: c.headerBg, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', paddingHorizontal: 8, paddingVertical: 10,
  },
  headerTitle: { fontSize: 18, fontWeight: '700', color: c.headerText },
  iconBtn: { padding: 8, minWidth: 40 },
  userItem: { flexDirection: 'row', alignItems: 'center', padding: 12, gap: 10 },
  userInfo: { flex: 1 },
  userName: { fontSize: 15, fontWeight: '600', color: c.text },
  userEmail: { fontSize: 12, color: c.textSecondary },
  badges: { flexDirection: 'row', gap: 6, marginTop: 4 },
  badge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8 },
  badgeText: { fontSize: 10, fontWeight: '700' },
  actions: { flexDirection: 'row', gap: 4 },
  actionBtn: { padding: 8 },
  empty: { padding: 32, alignItems: 'center' },
  emptyText: { fontSize: 14, color: c.textSecondary },
});
