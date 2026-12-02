import React, { useMemo, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet, Alert, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import { useChatStore } from '../../store';
import { getConversations, setChatOrder, resetChatOrder } from '../../api/chat.api';
import { logError } from '../../utils/logger';
import Avatar from '../../components/common/Avatar';

// Arrange the chat list: move chats up or down, then Save. The order is stored on the server, so it is the same on every device.
export default function ArrangeChatsScreen({ navigation }) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const s = styles(colors);
  const conversations = useChatStore((st) => st.conversations);
  const setConversations = useChatStore((st) => st.setConversations);
  const initial = useMemo(() => conversations.filter((c) => !c.isArchived), []);
  const [list, setList] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);

  const nameOf = (c) => (c.isGroup ? c.name : c.participants?.find((p) => p.userId !== user.id)?.user?.name) || 'Chat';
  const avatarOf = (c) => (c.isGroup ? c.icon : c.participants?.find((p) => p.userId !== user.id)?.user?.avatar);

  const move = (index, delta) => {
    const j = index + delta;
    if (j < 0 || j >= list.length) return;
    const next = [...list];
    [next[index], next[j]] = [next[j], next[index]];
    setList(next); setDirty(true);
  };
  const toTop = (index) => {
    if (index === 0) return;
    const next = [...list]; const [x] = next.splice(index, 1); next.unshift(x);
    setList(next); setDirty(true);
  };

  const refresh = async () => { setConversations(await getConversations()); };

  const save = async () => {
    setBusy(true);
    try {
      await setChatOrder(list.map((c) => c.id));
      await refresh();
      navigation.goBack();
    } catch (e) { logError('screens/main/ArrangeChatsScreen.js', e); Alert.alert('Couldn’t save the order', e.message || 'Try again.'); }
    setBusy(false);
  };

  const reset = () => {
    Alert.alert('Back to latest first?', 'Your chats will go back to being ordered by the most recent message.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Reset', style: 'destructive', onPress: async () => {
        setBusy(true);
        try { await resetChatOrder(); await refresh(); navigation.goBack(); }
        catch (e) { logError('screens/main/ArrangeChatsScreen.js', e); Alert.alert('Couldn’t reset', e.message || 'Try again.'); }
        setBusy(false);
      } },
    ]);
  };

  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Back" onPress={() => navigation.goBack()} style={s.hBtn}>
          <Ionicons name="arrow-back" size={22} color={colors.headerText} />
        </TouchableOpacity>
        <Text style={s.title}>Arrange chats</Text>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Save order" onPress={save} disabled={!dirty || busy} style={[s.hBtn, { opacity: dirty && !busy ? 1 : 0.4 }]}>
          {busy ? <ActivityIndicator color={colors.headerText} /> : <Text style={s.save}>Save</Text>}
        </TouchableOpacity>
      </View>
      <Text style={s.hint}>Use the arrows to move a chat. The circled arrow sends it straight to the top. Tap Save when you are done.</Text>
      <FlatList
        data={list}
        keyExtractor={(c) => c.id}
        renderItem={({ item, index }) => (
          <View style={s.row}>
            <Avatar uri={avatarOf(item)} name={nameOf(item)} size={40} />
            <Text style={s.name} numberOfLines={1}>{nameOf(item)}</Text>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Move ${nameOf(item)} to top`} onPress={() => toTop(index)} style={s.arrow} disabled={index === 0}>
              <Ionicons name="arrow-up-circle-outline" size={26} color={index === 0 ? colors.border : colors.primary} />
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Move ${nameOf(item)} up`} onPress={() => move(index, -1)} style={s.arrow} disabled={index === 0}>
              <Ionicons name="chevron-up" size={26} color={index === 0 ? colors.border : colors.text} />
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Move ${nameOf(item)} down`} onPress={() => move(index, 1)} style={s.arrow} disabled={index === list.length - 1}>
              <Ionicons name="chevron-down" size={26} color={index === list.length - 1 ? colors.border : colors.text} />
            </TouchableOpacity>
          </View>
        )}
        ListFooterComponent={(
          <TouchableOpacity onPress={reset} style={s.resetBtn} disabled={busy}>
            <Text style={s.resetTxt}>Back to latest first</Text>
          </TouchableOpacity>
        )}
      />
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.headerBg, paddingHorizontal: 8, height: 56 },
  hBtn: { minWidth: 48, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, color: c.headerText, fontSize: 19, fontWeight: '700', marginLeft: 6 },
  save: { color: c.headerText, fontSize: 16, fontWeight: '700' },
  hint: { color: c.textSecondary, fontSize: 13, paddingHorizontal: 16, paddingVertical: 10 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
  name: { flex: 1, color: c.text, fontSize: 16, marginLeft: 12 },
  arrow: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  resetBtn: { alignItems: 'center', padding: 18 },
  resetTxt: { color: c.textSecondary, fontSize: 14 },
});
