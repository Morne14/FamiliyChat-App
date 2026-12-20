import React, { useCallback, useEffect, useState } from 'react';
import { Text, TouchableOpacity, ScrollView, StyleSheet, Dimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { jarvisBrief } from '../../api/chat.api';
import { parseBrief } from '../../utils/brief';
import { logError } from '../../utils/logger';
import BriefCard from './BriefCard';
import MailCard from './MailCard';

// Today's brief, pinned under a Jarvis chat's header: one slim bar, tap to open the live dashboard.
// newestId changes when a message arrives, which is when a new brief can have shown up.
const isToday = (d) => new Date(d).toDateString() === new Date().toDateString();

export default function PinnedBrief({ conversationId, newestId }) {
  const { colors } = useTheme();
  const [row, setRow] = useState(null);   // { content, createdAt }
  const [open, setOpen] = useState(false);

  const load = useCallback(() => {
    jarvisBrief(conversationId).then(setRow).catch((e) => logError('components/chat/PinnedBrief.js', e));
  }, [conversationId]);
  useEffect(() => { load(); }, [load, newestId]);

  const brief = row && isToday(row.createdAt) ? parseBrief(row.content) : null;
  if (!brief) return null;
  const width = Math.min(Dimensions.get('window').width - 16, 460);

  return (
    <View style={{ backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }}>
      <TouchableOpacity style={s.bar} onPress={() => setOpen((o) => !o)} accessibilityRole="button"
        accessibilityState={{ expanded: open }} accessibilityLabel={open ? 'Close today’s dashboard' : 'Open today’s dashboard'}>
        <Ionicons name="sunny-outline" size={18} color={colors.primary} />
        <Text style={[s.title, { color: colors.text }]}>Today’s dashboard</Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textSecondary} />
      </TouchableOpacity>
      {open && (
        <ScrollView style={{ maxHeight: Dimensions.get('window').height * 0.62 }} contentContainerStyle={s.body} nestedScrollEnabled>
          <BriefCard brief={brief} createdAt={row.createdAt} width={width} />
          <MailCard width={width} />
        </ScrollView>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 10 },
  sun: { fontSize: 16 },
  title: { flex: 1, fontSize: 14, fontWeight: '700' },
  body: { alignItems: 'center', paddingBottom: 10 },
});
