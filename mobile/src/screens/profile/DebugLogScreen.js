import React, { useEffect, useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, Share, Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../contexts/ThemeContext';
import { getLogs, clearLogs, logError } from '../../utils/logger';
import { reportError } from '../../utils/errorReporter';

const LEVEL_COLORS = { fatal: '#d32f2f', error: '#d32f2f', warn: '#ed6c02', info: '#0288d1' };

export default function DebugLogScreen({ navigation }) {
  const { colors } = useTheme();
  const [logs, setLogs] = useState([]);
  const [boom, setBoom] = useState(false);
  if (boom) throw new Error('Test crash from Debug Log (safe to ignore)');

  const refresh = useCallback(async () => {
    setLogs(await getLogs());
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const handleShare = async () => {
    if (!logs.length) return Alert.alert('Debug Log', 'Nothing to share yet.');
    const text = logs
      .map((l) => `[${l.ts}] ${l.level.toUpperCase()}: ${l.message}`)
      .join('\n');
    try {
      await Share.share({ message: text.slice(0, 60000), title: 'FamilyChat log' });
    } catch (e) { logError('screens/profile/DebugLogScreen.js', e); }
  };

  const handleSend = async () => {
    const ok = await reportError({ message: 'Log sent from Debug Log', kind: 'manual', auto: false, note: 'Sent from Settings > Debug Log' });
    Alert.alert('Send to developer', ok ? 'Sent. Thank you.' : 'Saved. It will be sent when you are online.');
  };

  const handleClear = () => {
    Alert.alert('Clear log', 'Delete all recorded entries?', [
      { text: 'Cancel' },
      { text: 'Clear', style: 'destructive', onPress: async () => { await clearLogs(); refresh(); } },
    ]);
  };

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => navigation.goBack()} style={s.iconBtn}>
          <Ionicons name="arrow-back" size={24} color={colors.headerText} />
        </TouchableOpacity>
        <Text style={s.headerTitle} onLongPress={() => logError('Test error from Debug Log (safe to ignore)')} suppressHighlighting>Debug Log</Text>
        <TouchableOpacity onPress={refresh} style={s.iconBtn}>
          <Ionicons name="refresh" size={22} color={colors.headerText} />
        </TouchableOpacity>
        <TouchableOpacity accessibilityLabel="Send log to developer" onPress={handleSend} onLongPress={() => setBoom(true)} style={s.iconBtn}>
          <Ionicons name="paper-plane-outline" size={22} color={colors.headerText} />
        </TouchableOpacity>
        <TouchableOpacity onPress={handleShare} style={s.iconBtn}>
          <Ionicons name="share-outline" size={22} color={colors.headerText} />
        </TouchableOpacity>
        <TouchableOpacity onPress={handleClear} style={s.iconBtn}>
          <Ionicons name="trash-outline" size={22} color={colors.headerText} />
        </TouchableOpacity>
      </View>

      <FlatList
        data={logs}
        keyExtractor={(item, i) => `${item.ts}-${i}`}
        contentContainerStyle={logs.length ? { padding: 12 } : s.emptyWrap}
        ListEmptyComponent={
          <View style={s.empty}>
            <Ionicons name="checkmark-circle-outline" size={48} color={colors.textTertiary} />
            <Text style={s.emptyText}>No errors recorded</Text>
          </View>
        }
        renderItem={({ item }) => (
          <View style={s.row}>
            <View style={s.rowHead}>
              <Text style={[s.level, { color: LEVEL_COLORS[item.level] || colors.textSecondary }]}>
                {item.level.toUpperCase()}
              </Text>
              <Text style={s.ts}>{item.ts.replace('T', ' ').slice(0, 19)}</Text>
            </View>
            <Text style={s.msg} selectable>{item.message}</Text>
          </View>
        )}
      />
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: { backgroundColor: c.headerBg, flexDirection: 'row', alignItems: 'center', padding: 8 },
  headerTitle: { flex: 1, fontSize: 18, fontWeight: '700', color: c.headerText, marginLeft: 4 },
  iconBtn: { padding: 8 },
  row: {
    backgroundColor: c.surface, borderRadius: 10, padding: 10, marginBottom: 8,
    borderLeftWidth: 3, borderLeftColor: c.border,
  },
  rowHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  level: { fontSize: 11, fontWeight: '700' },
  ts: { fontSize: 11, color: c.textTertiary },
  msg: { fontSize: 12, color: c.text, fontFamily: 'monospace' },
  emptyWrap: { flexGrow: 1, justifyContent: 'center' },
  empty: { alignItems: 'center', gap: 10 },
  emptyText: { fontSize: 15, color: c.textTertiary },
});
