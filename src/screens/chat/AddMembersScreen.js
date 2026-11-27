import React, { useState, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, FlatList,
  ActivityIndicator, Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../contexts/ThemeContext';
import { searchUsers } from '../../api/user.api';
import { addMembers } from '../../api/chat.api';
import Avatar from '../../components/common/Avatar';

/**
 * Pick people to add to an existing group.
 *
 * Group Info's "Add member" button used to navigate to Contacts, which starts a
 * direct message — it never added anyone to the group. fc_add_group_members
 * already existed and was simply never called from anywhere.
 */
export default function AddMembersScreen({ navigation, route }) {
  const { conversationId, existingIds = [] } = route.params;
  const { colors } = useTheme();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [selected, setSelected] = useState([]);
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setSearching(true);
    const t = setTimeout(() => {
      searchUsers(query.trim())
        .then((r) => { if (!cancelled) setResults(Array.isArray(r) ? r : []); })
        .catch(() => { if (!cancelled) setResults([]); })
        .finally(() => { if (!cancelled) setSearching(false); });
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [query]);

  // Anyone already in the group shouldn't appear in the picker
  const candidates = results.filter((u) => !existingIds.includes(u.id));

  const toggle = (u) =>
    setSelected((s) => s.some((x) => x.id === u.id) ? s.filter((x) => x.id !== u.id) : [...s, u]);

  const handleAdd = async () => {
    if (!selected.length) return;
    setSaving(true);
    try {
      await addMembers(conversationId, selected.map((u) => u.id));
      navigation.goBack();
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not add members');
    } finally {
      setSaving(false);
    }
  };

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => navigation.goBack()} style={s.iconBtn}>
          <Ionicons name="arrow-back" size={24} color={colors.headerText} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={s.headerTitle}>Add Members</Text>
          {selected.length > 0 && <Text style={s.headerSub}>{selected.length} selected</Text>}
        </View>
        <TouchableOpacity onPress={handleAdd} disabled={!selected.length || saving} style={s.iconBtn}>
          {saving
            ? <ActivityIndicator color={colors.headerText} />
            : <Text style={[s.add, !selected.length && { opacity: 0.4 }]}>Add</Text>}
        </TouchableOpacity>
      </View>

      <View style={s.searchRow}>
        <Ionicons name="search" size={16} color={colors.textTertiary} />
        <TextInput
          style={s.search}
          value={query}
          onChangeText={setQuery}
          placeholder="Search people"
          placeholderTextColor={colors.textTertiary}
          autoCapitalize="none"
          autoCorrect={false}
          color={colors.text}
        />
      </View>

      <FlatList
        data={candidates}
        keyExtractor={(item) => item.id}
        ListEmptyComponent={
          searching
            ? <ActivityIndicator style={{ marginTop: 24 }} color={colors.primary} />
            : <Text style={s.empty}>{query ? 'No one found' : 'Everyone is already in this group'}</Text>
        }
        renderItem={({ item }) => {
          const isSelected = selected.some((u) => u.id === item.id);
          return (
            <TouchableOpacity style={s.row} onPress={() => toggle(item)}>
              <Avatar uri={item.avatar} name={item.name} size={46} />
              <View style={{ flex: 1 }}>
                <Text style={s.name}>{item.name}</Text>
                <Text style={s.about} numberOfLines={1}>{item.about || ''}</Text>
              </View>
              <Ionicons
                name={isSelected ? 'checkmark-circle' : 'ellipse-outline'}
                size={24}
                color={isSelected ? colors.accent : colors.border}
              />
            </TouchableOpacity>
          );
        }}
      />
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: {
    backgroundColor: c.headerBg, flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 8, paddingVertical: 10,
  },
  headerTitle: { fontSize: 18, fontWeight: '700', color: c.headerText },
  headerSub: { fontSize: 12, color: c.accent },
  iconBtn: { padding: 8, minWidth: 44, alignItems: 'center' },
  add: { fontSize: 16, fontWeight: '700', color: c.headerText },
  searchRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: c.inputBg, borderRadius: 10,
    margin: 12, paddingHorizontal: 12,
  },
  search: { flex: 1, paddingVertical: 10, fontSize: 15 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 16, paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: c.border,
  },
  name: { fontSize: 15, fontWeight: '600', color: c.text },
  about: { fontSize: 13, color: c.textSecondary },
  empty: { textAlign: 'center', color: c.textTertiary, marginTop: 28, fontSize: 14 },
});
