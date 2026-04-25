import React, { useState, useEffect } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  SafeAreaView, Alert, ActivityIndicator, TextInput,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import Avatar from '../../components/common/Avatar';
import api from '../../api/client';

export default function AdminScreen({ navigation }) {
  const { colors } = useTheme();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [approvals, setApprovals] = useState([]);
  const [tab, setTab] = useState('users'); // 'users' | 'children'

  useEffect(() => {
    Promise.all([
      api.get('/admin/users').then((r) => r.data),
      api.get('/admin/child-approvals').then((r) => r.data),
    ]).then(([u, a]) => { setUsers(u); setApprovals(a); }).finally(() => setLoading(false));
  }, []);

  const toggleActive = async (user) => {
    try {
      await api.put(`/admin/users/${user.id}`, { isActive: !user.isActive });
      setUsers((prev) => prev.map((u) => u.id === user.id ? { ...u, isActive: !u.isActive } : u));
    } catch {}
  };

  const toggleRole = async (user) => {
    const newRole = user.role === 'ADMIN' ? 'MEMBER' : 'ADMIN';
    try {
      await api.put(`/admin/users/${user.id}`, { role: newRole });
      setUsers((prev) => prev.map((u) => u.id === user.id ? { ...u, role: newRole } : u));
    } catch {}
  };

  const approveContact = async (childId, contactId) => {
    try {
      await api.post('/admin/child-approvals', { childId, contactId });
      Alert.alert('Approved', 'Contact approved for this child');
    } catch {}
  };

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color={colors.headerText} />
        </TouchableOpacity>
        <Text style={s.headerTitle}>Family Admin</Text>
        <View style={{ width: 40 }} />
      </View>

      <View style={s.tabs}>
        <TouchableOpacity style={[s.tab, tab === 'users' && s.tabActive]} onPress={() => setTab('users')}>
          <Text style={[s.tabText, tab === 'users' && s.tabTextActive]}>Members</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.tab, tab === 'children' && s.tabActive]} onPress={() => setTab('children')}>
          <Text style={[s.tabText, tab === 'children' && s.tabTextActive]}>Child Safety</Text>
        </TouchableOpacity>
      </View>

      {loading ? <ActivityIndicator style={{ flex: 1 }} color={colors.primary} /> : (
        <FlatList
          data={tab === 'users' ? users : users.filter((u) => u.isChild)}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <View style={s.userItem}>
              <Avatar uri={item.avatar} name={item.name} size={44} />
              <View style={s.userInfo}>
                <Text style={s.userName}>{item.name}</Text>
                <Text style={s.userEmail}>{item.email}</Text>
                <View style={s.badges}>
                  <View style={[s.badge, { backgroundColor: item.role === 'ADMIN' ? `${colors.primary}30` : `${colors.accent}20` }]}>
                    <Text style={[s.badgeText, { color: item.role === 'ADMIN' ? colors.primary : colors.accent }]}>{item.role}</Text>
                  </View>
                  {item.isChild && (
                    <View style={[s.badge, { backgroundColor: `${colors.warning}30` }]}>
                      <Text style={[s.badgeText, { color: colors.warning }]}>Child</Text>
                    </View>
                  )}
                  {!item.isActive && (
                    <View style={[s.badge, { backgroundColor: `${colors.error}20` }]}>
                      <Text style={[s.badgeText, { color: colors.error }]}>Disabled</Text>
                    </View>
                  )}
                </View>
              </View>
              <View style={s.actions}>
                <TouchableOpacity style={s.actionBtn} onPress={() => toggleRole(item)}>
                  <Ionicons name={item.role === 'ADMIN' ? 'person' : 'shield'} size={18} color={colors.primary} />
                </TouchableOpacity>
                <TouchableOpacity style={s.actionBtn} onPress={() => toggleActive(item)}>
                  <Ionicons name={item.isActive ? 'ban' : 'checkmark-circle'} size={18} color={item.isActive ? colors.error : colors.accent} />
                </TouchableOpacity>
              </View>
            </View>
          )}
          ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: colors.border }} />}
          ListEmptyComponent={<View style={s.empty}><Text style={s.emptyText}>No {tab === 'children' ? 'child accounts' : 'members'} found</Text></View>}
        />
      )}
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: { backgroundColor: c.headerBg, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  headerTitle: { fontSize: 18, fontWeight: '600', color: c.headerText },
  tabs: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: c.border },
  tab: { flex: 1, paddingVertical: 12, alignItems: 'center' },
  tabActive: { borderBottomWidth: 2, borderBottomColor: c.accent },
  tabText: { fontSize: 14, color: c.textSecondary, fontWeight: '500' },
  tabTextActive: { color: c.accent, fontWeight: '700' },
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
