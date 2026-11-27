import React from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';

// Placeholder call log — in production this would be persisted to the backend
const MOCK_CALLS = [];

export default function CallsScreen({ navigation }) {
  const { colors } = useTheme();
  const s = styles(colors);

  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <Text style={s.headerTitle}>Calls</Text>
        <TouchableOpacity style={s.iconBtn}>
          <Ionicons name="call-outline" size={22} color={colors.headerText} />
        </TouchableOpacity>
      </View>

      {MOCK_CALLS.length === 0 ? (
        <View style={s.empty}>
          <Ionicons name="call-outline" size={64} color={colors.border} style={{ marginBottom: 16 }} />
          <Text style={s.emptyTitle}>No calls yet</Text>
          <Text style={s.emptyDesc}>Start a voice or video call from any chat</Text>
        </View>
      ) : (
        <FlatList
          data={MOCK_CALLS}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <View style={s.callItem}>
              <Ionicons
                name={item.missed ? 'call-outline' : item.type === 'video' ? 'videocam-outline' : 'call-outline'}
                size={20}
                color={item.missed ? colors.error : colors.accent}
                style={{ marginRight: 12 }}
              />
              <View style={s.callInfo}>
                <Text style={s.callName}>{item.name}</Text>
                <Text style={[s.callMeta, item.missed && { color: colors.error }]}>
                  {item.missed ? 'Missed · ' : ''}{item.time}
                </Text>
              </View>
              <TouchableOpacity style={s.callBtn}>
                <Ionicons name={item.type === 'video' ? 'videocam-outline' : 'call-outline'} size={20} color={colors.accent} />
              </TouchableOpacity>
            </View>
          )}
        />
      )}
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: {
    backgroundColor: c.headerBg, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12,
  },
  headerTitle: { fontSize: 20, fontWeight: '700', color: c.headerText },
  iconBtn: { padding: 8 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 80 },
  emptyTitle: { fontSize: 18, fontWeight: '600', color: c.text, marginBottom: 8 },
  emptyDesc: { fontSize: 14, color: c.textSecondary, textAlign: 'center' },
  callItem: { flexDirection: 'row', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: c.border },
  callInfo: { flex: 1 },
  callName: { fontSize: 15, fontWeight: '600', color: c.text },
  callMeta: { fontSize: 13, color: c.textSecondary, marginTop: 2 },
  callBtn: { padding: 8 },
});
