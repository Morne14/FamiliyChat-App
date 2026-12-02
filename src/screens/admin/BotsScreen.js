import React, { useCallback, useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ScrollView, Modal, TextInput, Alert, Share, ActivityIndicator, RefreshControl,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import { useChatStore } from '../../store';
import { logError } from '../../utils/logger';
import { listBots, createBot, regenerateBotToken, revokeBot, updateBot, muteConversation, unmuteConversation, startBotChat, addBotToChat } from '../../api/chat.api';

const when = (iso) => {
  if (!iso) return 'never';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 1440) return `${Math.round(mins / 60)} h ago`;
  return `${Math.round(mins / 1440)} d ago`;
};

export default function BotsScreen({ navigation }) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const conversations = useChatStore((st) => st.conversations);
  const updateConversation = useChatStore((st) => st.updateConversation);
  const [bots, setBots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [busy, setBusy] = useState(false);
  const [tokenShown, setTokenShown] = useState(null); // { name, token }
  const [editing, setEditing] = useState(null);     // bot being renamed
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [pickFor, setPickFor] = useState(null);       // bot being added to a group

  const load = useCallback(async () => {
    try { setBots((await listBots()).filter((b) => !b.revokedAt)); } catch (e) { logError('screens/admin/BotsScreen.js', e); Alert.alert('Couldn’t load bots', e.message || 'Try again.'); }
    setLoading(false);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const create = async () => {
    setBusy(true);
    try {
      const b = await createBot(name.trim(), username.trim().toLowerCase().replace(/^@/, ''), null);
      setCreating(false); setName(''); setUsername('');
      setTokenShown({ name: b.name, token: b.token });
      load();
    } catch (e) { Alert.alert('Couldn’t create the bot', e.message || 'Try again.'); }
    setBusy(false);
  };

  // The private chat with a bot, if there is one in the list, and whether its notifications are muted
  const dmOf = (b) => conversations.find((c) => !c.isGroup && c.participants?.some((p) => p.userId === b.id));
  const toggleMute = async (b) => {
    const c = dmOf(b);
    if (!c) { Alert.alert('No chat yet', 'Tap Chat first to open a private chat with this bot, then you can mute it.'); return; }
    try {
      if (c.isMuted) await unmuteConversation(c.id); else await muteConversation(c.id, null);
      updateConversation(c.id, { isMuted: !c.isMuted });
    } catch (e) { Alert.alert('Couldn’t change notifications', e.message || 'Try again.'); }
  };

  const startEdit = (b) => { setEditing(b); setEditName(b.name || ''); setEditDesc(b.description || ''); };
  const saveEdit = async () => {
    setBusy(true);
    try { await updateBot(editing.id, editName.trim(), editDesc.trim()); setEditing(null); load(); }
    catch (e) { Alert.alert('Couldn’t save', e.message || 'Try again.'); }
    setBusy(false);
  };

  const confirmNewToken = (b) => Alert.alert('Make a new token?', `The current token for ${b.name} will stop working straight away. Update whatever uses it.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'New token', style: 'destructive', onPress: async () => { try { const r = await regenerateBotToken(b.id); setTokenShown({ name: b.name, token: r.token }); load(); } catch (e) { Alert.alert('Couldn’t change the token', e.message); } } },
  ], { cancelable: true });

  const confirmDelete = (b) => Alert.alert('Delete this bot?', `${b.name} will leave all its chats, its private chat disappears from your list, and its token stops working. Its old messages in groups stay.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete bot', style: 'destructive', onPress: async () => { try { await revokeBot(b.id); load(); } catch (e) { Alert.alert('Couldn’t delete', e.message); } } },
  ], { cancelable: true });

  const openChat = async (b) => {
    try { const r = await startBotChat(b.id); navigation.navigate('Chat', { conversationId: r.id, title: b.name }); }
    catch (e) { Alert.alert('Couldn’t open the chat', e.message); }
  };

  const myGroups = conversations.filter((c) => c.isGroup && c.name !== 'Saved messages' && c.participants?.some((p) => p.userId === user?.id && p.role === 'ADMIN'));
  const addToGroup = async (bot, conv) => {
    setPickFor(null);
    try { await addBotToChat(bot.id, conv.id); Alert.alert('Added', `${bot.name} is now in "${conv.name}".`); load(); }
    catch (e) { Alert.alert('Couldn’t add the bot', e.message); }
  };

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={s.back} accessibilityLabel="Go back"><Ionicons name="arrow-back" size={24} color={colors.headerText} /></TouchableOpacity>
        <Text style={s.title}>Bots</Text>
        <TouchableOpacity onPress={() => setCreating(true)} style={s.back} accessibilityRole="button" accessibilityLabel="Create a bot"><Ionicons name="add" size={26} color={colors.headerText} /></TouchableOpacity>
      </View>

      <ScrollView refreshControl={<RefreshControl refreshing={false} onRefresh={load} />} contentContainerStyle={{ padding: 14, gap: 12 }}>
        <Text style={s.intro}>A bot is an account your own scripts or servers use to send messages into FamilyChat, and to read what people write to it, using a secret token. Add it to a chat like a member.</Text>
        {loading && <ActivityIndicator color={colors.primary} style={{ marginTop: 20 }} />}
        {!loading && bots.length === 0 && <Text style={s.empty}>No bots yet. Tap + to create one.</Text>}
        {bots.map((b) => (
          <View key={b.id} style={s.card}>
            <View style={s.cardHead}>
              <View style={s.botIcon}><Ionicons name="hardware-chip" size={20} color="#fff" /></View>
              <View style={{ flex: 1 }}>
                <Text style={s.botName}>{b.name}</Text>
                <Text style={s.botMeta}>@{b.username} · in {b.chats} chat{b.chats === 1 ? '' : 's'} · last used {when(b.lastUsedAt)}</Text>
                <Text style={s.botMeta}>token ends in …{b.tokenHint}</Text>
              </View>
            </View>
            <View style={s.actions}>
              <TouchableOpacity style={s.action} onPress={() => startEdit(b)}><Text style={s.actionText}>Edit</Text></TouchableOpacity>
              <TouchableOpacity style={s.action} onPress={() => toggleMute(b)}><Text style={s.actionText}>{dmOf(b)?.isMuted ? 'Unmute' : 'Mute'}</Text></TouchableOpacity>
              <TouchableOpacity style={s.action} onPress={() => openChat(b)}><Text style={s.actionText}>Chat</Text></TouchableOpacity>
              <TouchableOpacity style={s.action} onPress={() => setPickFor(b)}><Text style={s.actionText}>Add to group</Text></TouchableOpacity>
              <TouchableOpacity style={s.action} onPress={() => confirmNewToken(b)}><Text style={s.actionText}>New token</Text></TouchableOpacity>
              <TouchableOpacity style={s.action} onPress={() => confirmDelete(b)}><Text style={[s.actionText, { color: colors.error }]}>Delete</Text></TouchableOpacity>
            </View>
          </View>
        ))}
      </ScrollView>

      <Modal visible={creating} transparent animationType="fade" onRequestClose={() => setCreating(false)}>
        <View style={s.backdrop}><View style={s.dialog}>
          <Text style={s.dialogTitle}>New bot</Text>
          <Text style={s.label}>Name</Text>
          <TextInput style={s.input} value={name} onChangeText={setName} placeholder="JP225 Alerts" placeholderTextColor={colors.textTertiary} maxLength={40} />
          <Text style={s.label}>Username (letters, numbers, underscore)</Text>
          <TextInput style={s.input} value={username} onChangeText={setUsername} placeholder="jp225_alerts_bot" placeholderTextColor={colors.textTertiary} autoCapitalize="none" autoCorrect={false} maxLength={32} />
          <View style={s.dialogButtons}>
            <TouchableOpacity onPress={() => setCreating(false)}><Text style={s.cancelText}>Cancel</Text></TouchableOpacity>
            <TouchableOpacity onPress={create} disabled={busy || !name.trim() || username.trim().length < 3} accessibilityRole="button" accessibilityLabel="Create bot">
              {busy ? <ActivityIndicator color={colors.primary} /> : <Text style={[s.okText, (!name.trim() || username.trim().length < 3) && { opacity: 0.4 }]}>Create</Text>}
            </TouchableOpacity>
          </View>
        </View></View>
      </Modal>

      <Modal visible={!!editing} transparent animationType="fade" onRequestClose={() => setEditing(null)}>
        <View style={s.backdrop}><View style={s.dialog}>
          <Text style={s.dialogTitle}>Edit bot</Text>
          <Text style={s.label}>Name</Text>
          <TextInput style={s.input} value={editName} onChangeText={setEditName} placeholderTextColor={colors.textTertiary} maxLength={40} />
          <Text style={s.label}>Description (optional)</Text>
          <TextInput style={s.input} value={editDesc} onChangeText={setEditDesc} placeholderTextColor={colors.textTertiary} maxLength={120} />
          <Text style={s.warn}>The username @{editing?.username} can’t be changed.</Text>
          <View style={s.dialogButtons}>
            <TouchableOpacity onPress={() => setEditing(null)}><Text style={s.cancelText}>Cancel</Text></TouchableOpacity>
            <TouchableOpacity onPress={saveEdit} disabled={busy || !editName.trim()} accessibilityRole="button" accessibilityLabel="Save bot">
              {busy ? <ActivityIndicator color={colors.primary} /> : <Text style={[s.okText, !editName.trim() && { opacity: 0.4 }]}>Save</Text>}
            </TouchableOpacity>
          </View>
        </View></View>
      </Modal>

      <Modal visible={!!tokenShown} transparent animationType="fade" onRequestClose={() => setTokenShown(null)}>
        <View style={s.backdrop}><View style={s.dialog}>
          <Text style={s.dialogTitle}>Token for {tokenShown?.name}</Text>
          <Text style={s.warn}>Copy it now. It is shown only once, and anyone with it can post as this bot. Press and hold the token to copy it, or use Share to send it to a note or to yourself.</Text>
          <Text selectable style={s.token}>{tokenShown?.token}</Text>
          <View style={s.dialogButtons}>
            <TouchableOpacity onPress={() => Share.share({ message: tokenShown?.token || '' })}><Text style={s.okText}>Share</Text></TouchableOpacity>
            <TouchableOpacity onPress={() => setTokenShown(null)}><Text style={s.okText}>Done</Text></TouchableOpacity>
          </View>
        </View></View>
      </Modal>

      <Modal visible={!!pickFor} transparent animationType="fade" onRequestClose={() => setPickFor(null)}>
        <View style={s.backdrop}><View style={s.dialog}>
          <Text style={s.dialogTitle}>Add {pickFor?.name} to a group</Text>
          {myGroups.length === 0 && <Text style={s.warn}>You aren’t the admin of any group yet. Only a group’s admin can add a bot.</Text>}
          <ScrollView style={{ maxHeight: 300 }}>
            {myGroups.map((g) => (
              <TouchableOpacity key={g.id} style={s.groupRow} onPress={() => addToGroup(pickFor, g)}><Text style={s.groupText}>{g.name}</Text></TouchableOpacity>
            ))}
          </ScrollView>
          <View style={s.dialogButtons}><TouchableOpacity onPress={() => setPickFor(null)}><Text style={s.cancelText}>Cancel</Text></TouchableOpacity></View>
        </View></View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.surfaceAlt },
  header: { backgroundColor: c.headerBg, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4, paddingVertical: 8 },
  back: { padding: 8 },
  title: { flex: 1, fontSize: 18, fontWeight: '600', color: c.headerText, marginLeft: 8 },
  intro: { fontSize: 13, color: c.textSecondary, lineHeight: 19 },
  empty: { textAlign: 'center', color: c.textSecondary, marginTop: 24 },
  card: { backgroundColor: c.background, borderRadius: 12, padding: 14, borderWidth: 1, borderColor: c.border },
  cardHead: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  botIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center' },
  botName: { fontSize: 16, fontWeight: '700', color: c.text },
  botMeta: { fontSize: 12, color: c.textSecondary, marginTop: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  action: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, backgroundColor: c.surface },
  actionText: { fontSize: 13, fontWeight: '600', color: c.primary },
  backdrop: { flex: 1, backgroundColor: c.overlay, justifyContent: 'center', padding: 24 },
  dialog: { backgroundColor: c.background, borderRadius: 14, padding: 18 },
  dialogTitle: { fontSize: 17, fontWeight: '700', color: c.text, marginBottom: 8 },
  label: { fontSize: 12, color: c.textSecondary, marginTop: 10, marginBottom: 4 },
  input: { backgroundColor: c.searchBg, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, color: c.text },
  dialogButtons: { flexDirection: 'row', justifyContent: 'flex-end', gap: 24, marginTop: 18 },
  cancelText: { fontSize: 15, color: c.textSecondary, fontWeight: '600' },
  okText: { fontSize: 15, color: c.primary, fontWeight: '700' },
  warn: { fontSize: 13, color: c.textSecondary, lineHeight: 19, marginBottom: 10 },
  token: { fontFamily: 'monospace', fontSize: 12, color: c.text, backgroundColor: c.surface, padding: 10, borderRadius: 8 },
  groupRow: { paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: c.border },
  groupText: { fontSize: 15, color: c.text },
});
