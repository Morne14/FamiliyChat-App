import React, { useState } from 'react';
import {
  View, Text, TextInput, FlatList, TouchableOpacity,
  StyleSheet, ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { searchMessages } from '../../api/chat.api';
import { formatMessageTime } from '../../utils/formatters';
import { useDebounce } from '../../hooks/useDebounce';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function SearchChatScreen({ navigation, route }) {
  const { conversationId } = route.params;
  const { colors } = useTheme();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const debouncedQuery = useDebounce(query, 400);

  React.useEffect(() => {
    if (debouncedQuery.length < 2) { setResults([]); return; }
    setLoading(true);
    searchMessages(conversationId, debouncedQuery)
      .then((r) => setResults(Array.isArray(r) ? r : []))
      .catch(() => setResults([]))
      .finally(() => setLoading(false));
  }, [debouncedQuery]);

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color={colors.headerText} />
        </TouchableOpacity>
        <TextInput
          style={s.searchInput}
          value={query}
          onChangeText={setQuery}
          placeholder="Search in chat..."
          placeholderTextColor="rgba(255,255,255,0.6)"
          color="#fff"
          autoFocus
        />
      </View>

      {loading && <ActivityIndicator color={colors.primary} style={{ marginTop: 20 }} />}

      <FlatList
        data={results}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <TouchableOpacity style={s.item} onPress={() => navigation.goBack()}>
            <View style={s.itemInfo}>
              <Text style={s.sender}>{item.sender?.name}</Text>
              <Text style={s.content} numberOfLines={2}>{item.content}</Text>
            </View>
            <Text style={s.time}>{formatMessageTime(item.createdAt)}</Text>
          </TouchableOpacity>
        )}
        ListEmptyComponent={!loading && query.length >= 2 ? (
          <View style={s.empty}><Text style={s.emptyText}>No results found</Text></View>
        ) : null}
        ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: colors.border }} />}
      />
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: { backgroundColor: c.headerBg, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 10, gap: 8 },
  searchInput: { flex: 1, fontSize: 16, paddingVertical: 6 },
  item: { flexDirection: 'row', alignItems: 'flex-start', padding: 14, gap: 12 },
  itemInfo: { flex: 1 },
  sender: { fontSize: 13, fontWeight: '600', color: c.primary, marginBottom: 2 },
  content: { fontSize: 14, color: c.text },
  time: { fontSize: 11, color: c.textTertiary },
  empty: { padding: 32, alignItems: 'center' },
  emptyText: { fontSize: 14, color: c.textSecondary },
});
