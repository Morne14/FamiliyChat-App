import React, { useState } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  TextInput, ActivityIndicator,
} from 'react-native';
import { useTheme } from '../../contexts/ThemeContext';
import { searchUsers } from '../../api/user.api';
import { getOrCreateDM, getOrCreateSaved } from '../../api/chat.api';
import Avatar from '../../components/common/Avatar';
import { Ionicons } from '@expo/vector-icons';
import { useDebounce } from '../../hooks/useDebounce';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function ContactsScreen({ navigation }) {
  const { colors } = useTheme();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const debouncedQuery = useDebounce(query, 400);

  React.useEffect(() => {
    if (debouncedQuery.length < 2) { setResults([]); return; }
    setLoading(true);
    searchUsers(debouncedQuery).then(setResults).catch(() => {}).finally(() => setLoading(false));
  }, [debouncedQuery]);

  const startChat = async (userId, name) => {
    try {
      const conv = await getOrCreateDM(userId);
      navigation.replace('Chat', { conversationId: conv.id, title: name });
    } catch (err) {
      if (err.message?.includes('403') || err.code === 403) {
        alert('Contact not approved by admin. Ask your parent to approve this contact.');
      } else {
        alert(err.message || 'Could not start chat. Please try again.');
      }
    }
  };

  const openSaved = async () => {
    try {
      const conv = await getOrCreateSaved();
      navigation.replace('Chat', { conversationId: conv.id, title: 'Saved messages' });
    } catch (err) {
      alert(err.message || 'Could not open Saved messages. Please try again.');
    }
  };

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => navigation.goBack()} style={s.backBtn}>
          <Ionicons name="arrow-back" size={24} color={colors.headerText} />
        </TouchableOpacity>
        <Text style={s.headerTitle}>New Chat</Text>
      </View>

      <View style={s.searchContainer}>
        <Ionicons name="search" size={16} color={colors.textTertiary} />
        <TextInput
          style={s.searchInput}
          value={query}
          onChangeText={setQuery}
          placeholder="Search by name or email"
          placeholderTextColor={colors.textTertiary}
          color={colors.text}
          autoFocus
        />
      </View>

      <TouchableOpacity style={s.item} onPress={openSaved} accessibilityRole="button" accessibilityLabel="Saved messages, message yourself">
        <View style={[s.savedIcon, { backgroundColor: colors.primary }]}>
          <Ionicons name="bookmark" size={22} color="#fff" />
        </View>
        <View style={s.info}>
          <Text style={s.name}>Saved messages</Text>
          <Text style={s.about}>Message yourself: links, photos, notes</Text>
        </View>
      </TouchableOpacity>

      {loading && <ActivityIndicator style={{ marginTop: 20 }} color={colors.primary} />}

      {!loading && query.length >= 2 && results.length === 0 && (
        <View style={s.empty}>
          <Text style={s.emptyText}>No users found</Text>
        </View>
      )}

      <FlatList
        data={results}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <TouchableOpacity style={s.item} onPress={() => startChat(item.id, item.name)}>
            <Avatar uri={item.avatar} name={item.name} size={48} />
            <View style={s.info}>
              <Text style={s.name}>{item.name}</Text>
              <Text style={s.about} numberOfLines={1}>{item.about || item.email}</Text>
            </View>
            {item.isChild && (
              <View style={s.childBadge}>
                <Text style={s.childText}>Child</Text>
              </View>
            )}
          </TouchableOpacity>
        )}
        ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: colors.border, marginLeft: 76 }} />}
      />
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: {
    backgroundColor: c.headerBg, flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 4, paddingVertical: 8,
  },
  backBtn: { padding: 8 },
  headerTitle: { fontSize: 18, fontWeight: '600', color: c.headerText, marginLeft: 8 },
  searchContainer: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    margin: 12, paddingHorizontal: 12, paddingVertical: 8,
    backgroundColor: c.searchBg, borderRadius: 12,
  },
  searchInput: { flex: 1, fontSize: 15 },
  item: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12 },
  savedIcon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  info: { flex: 1 },
  name: { fontSize: 16, fontWeight: '600', color: c.text },
  about: { fontSize: 13, color: c.textSecondary, marginTop: 2 },
  childBadge: { backgroundColor: `${c.warning}30`, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 },
  childText: { fontSize: 11, color: c.warning, fontWeight: '600' },
  empty: { padding: 32, alignItems: 'center' },
  emptyText: { fontSize: 14, color: c.textSecondary },
});
