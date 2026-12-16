import React, { useState, useCallback } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet,
  ScrollView, Alert, ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import { getConversation, removeMember, setGroupAdmin, deleteConversation, jarvisSetAvatar } from '../../api/chat.api';
import * as ImagePicker from 'expo-image-picker';
import Avatar from '../../components/common/Avatar';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { logError } from '../../utils/logger';

// Serves both group chats ("Group Info") and one-to-one chats ("Contact Info") — the chat header opens
// this screen for either, and it used to call a DM "Group · 2 members".
export default function GroupInfoScreen({ navigation, route }) {
  const { conversationId } = route.params;
  const { colors } = useTheme();
  const { user } = useAuth();
  const [conv, setConv] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => (
    getConversation(conversationId)
      .then((c) => setConv(c))
      .catch((e) => logError('screens/chat/GroupInfoScreen.js', e))
      .finally(() => setLoading(false))
  ), [conversationId]);

  // Reload on focus so changes made in Edit Group / Add Members show up on return
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const isGroup = !!conv?.isGroup;
  const participants = conv?.participants || [];
  const me = participants.find((p) => p.userId === user?.id);
  const isAdmin = isGroup && me?.role === 'ADMIN';
  const other = !isGroup ? participants.find((p) => p.userId !== user?.id)?.user : null;

  // An admin can give Jarvis his profile picture by tapping it here
  const canSetJarvisPic = !isGroup && participants.some((p) => p.userId === 'jarvis') && user?.role === 'ADMIN';
  const changeJarvisPic = async () => {
    try {
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, allowsEditing: true, aspect: [1, 1], quality: 0.8 });
      if (r.canceled) return;
      setBusy(true);
      await jarvisSetAvatar(r.assets[0]);
      await load();
      Alert.alert('Picture updated ✓', 'Jarvis’s new picture is saved.');
    } catch (e) {
      logError('screens/chat/GroupInfoScreen.js:jarvis-pic', e);
      Alert.alert('Couldn’t change the picture', e?.message || 'Something went wrong. Please try again.');
    } finally { setBusy(false); }
  };

  // Admins first, then alphabetical — "You" is just a label, not a position
  const sorted = [...participants].sort((a, b) => {
    if ((a.role === 'ADMIN') !== (b.role === 'ADMIN')) return a.role === 'ADMIN' ? -1 : 1;
    return (a.user?.name || '').localeCompare(b.user?.name || '');
  });

  // Every action refreshes from the server rather than patching local state, so the screen can never
  // drift from what the server actually allowed.
  const run = async (fn, failTitle) => {
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (e) {
      logError('screens/chat/GroupInfoScreen.js', e);
      Alert.alert(failTitle, e.message || 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = (participant) => {
    Alert.alert('Remove member', `Remove ${participant.user.name} from this group?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove', style: 'destructive',
        onPress: () => run(() => removeMember(conversationId, participant.userId), 'Couldn’t remove member'),
      },
    ]);
  };

  const openMemberMenu = (p) => {
    if (!isAdmin || p.userId === user.id) return;
    const targetIsAdmin = p.role === 'ADMIN';
    Alert.alert(p.user.name, null, [
      {
        text: targetIsAdmin ? 'Remove as admin' : 'Make group admin',
        onPress: () => run(
          () => setGroupAdmin(conversationId, p.userId, !targetIsAdmin),
          'Couldn’t change admin rights',
        ),
      },
      { text: 'Remove from group', style: 'destructive', onPress: () => handleRemove(p) },
      { text: 'Cancel', style: 'cancel' },
    ], { cancelable: true }); // back button / tapping outside closes it
  };

  const handleExit = () => {
    const soleAdmin = isAdmin && participants.filter((p) => p.role === 'ADMIN').length === 1;
    const extra = soleAdmin && participants.length > 1
      ? ' You are the only admin, so the longest-standing member will become admin.'
      : '';
    Alert.alert('Exit group', `You will stop receiving messages from "${conv.name}".${extra}`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Exit', style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await deleteConversation(conversationId);
            navigation.reset({ index: 0, routes: [{ name: 'Tabs' }] });
          } catch (e) {
            logError('screens/chat/GroupInfoScreen.js', e);
            Alert.alert('Couldn’t exit group', e.message || 'Something went wrong. Please try again.');
            setBusy(false);
          }
        },
      },
    ]);
  };

  const s = styles(colors);
  if (loading) return <ActivityIndicator style={{ flex: 1 }} color={colors.primary} />;
  if (!conv) {
    return (
      <SafeAreaView style={s.container}>
        <View style={s.header}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => navigation.goBack()}>
            <Ionicons name="arrow-back" size={24} color={colors.headerText} />
          </TouchableOpacity>
          <Text style={s.headerTitle}>{'Info'}</Text>
          <View style={{ width: 24 }} />
        </View>
        <Text style={s.errorText}>Couldn’t load this chat. Check your connection and try again.</Text>
        <TouchableOpacity style={s.retry} onPress={() => { setLoading(true); load(); }}>
          <Text style={s.retryText}>Retry</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color={colors.headerText} />
        </TouchableOpacity>
        <Text style={s.headerTitle}>{isGroup ? 'Group Info' : 'Contact Info'}</Text>
        {isAdmin ? (
          <TouchableOpacity onPress={() => navigation.navigate('GroupEdit', { conversationId, group: conv })}>
            <Ionicons name="create-outline" size={22} color={colors.headerText} />
          </TouchableOpacity>
        ) : <View style={{ width: 22 }} />}
      </View>

      <ScrollView>
        <View style={s.hero}>
          {isGroup ? (
            <TouchableOpacity
              disabled={!isAdmin}
              activeOpacity={0.8}
              onPress={() => navigation.navigate('GroupEdit', { conversationId, group: conv })}
            >
              <Avatar uri={conv.icon} name={conv.name} size={80} />
              {isAdmin && (
                <View style={s.photoBadge}>
                  <Ionicons name="camera" size={14} color="#fff" />
                </View>
              )}
            </TouchableOpacity>
          ) : (
            <TouchableOpacity disabled={!canSetJarvisPic} activeOpacity={0.8} onPress={changeJarvisPic} accessibilityLabel={canSetJarvisPic ? 'Change Jarvis’s picture' : undefined}>
              <Avatar uri={other?.avatar} name={other?.name} size={80} />
              {canSetJarvisPic && (
                <View style={s.photoBadge}>
                  <Ionicons name="camera" size={14} color="#fff" />
                </View>
              )}
            </TouchableOpacity>
          )}
          {canSetJarvisPic && <Text style={{ color: colors.textSecondary || '#888', fontSize: 12, marginTop: 6, textAlign: 'center' }}>Tap the picture to change it. It saves as soon as you confirm the crop.</Text>}
          <Text style={s.groupName}>{isGroup ? conv.name : other?.name}</Text>
          <Text style={s.memberCount}>
            {isGroup ? `Group · ${participants.length} members` : (other?.about || '')}
          </Text>
        </View>

        {isGroup && conv.description ? (
          <View style={s.desc}>
            <Text style={s.descText}>{conv.description}</Text>
          </View>
        ) : null}

        <View style={s.mediaBtn}>
          <TouchableOpacity style={s.mediaBtnInner} onPress={() => navigation.navigate('MediaGallery', { conversationId })}>
            <Ionicons name="images-outline" size={20} color={colors.primary} />
            <Text style={s.mediaBtnText}>Media, Links, and Docs</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
          </TouchableOpacity>
        </View>

        {isGroup && (
          <>
            <Text style={s.sectionTitle}>{participants.length} participants</Text>
            {isAdmin && (
              <Text style={s.hint}>Tap a member to make them an admin or remove them.</Text>
            )}

            {isAdmin && (
              <TouchableOpacity
                style={s.addMember}
                onPress={() => navigation.navigate('AddMembers', {
                  conversationId,
                  existingIds: participants.map((p) => p.userId),
                })}
              >
                <View style={[s.addIcon, { backgroundColor: `${colors.accent}20` }]}>
                  <Ionicons name="person-add" size={20} color={colors.accent} />
                </View>
                <Text style={[s.memberName, { color: colors.accent }]}>Add member</Text>
              </TouchableOpacity>
            )}

            {sorted.map((p) => {
              const manageable = isAdmin && p.userId !== user.id;
              return (
                <TouchableOpacity
                  key={p.userId}
                  style={s.member}
                  disabled={!manageable || busy}
                  activeOpacity={0.7}
                  onPress={() => openMemberMenu(p)}
                  onLongPress={() => openMemberMenu(p)}
                >
                  <Avatar uri={p.user.avatar} name={p.user.name} size={46} />
                  <View style={s.memberInfo}>
                    <Text style={s.memberName}>{p.userId === user.id ? 'You' : p.user.name}</Text>
                    <Text style={s.memberAbout} numberOfLines={1}>{p.user.about || ''}</Text>
                  </View>
                  {p.role === 'ADMIN' && (
                    <View style={s.adminBadge}>
                      <Text style={s.adminText}>Admin</Text>
                    </View>
                  )}
                  {manageable && (
                    <Ionicons name="ellipsis-vertical" size={18} color={colors.textTertiary} />
                  )}
                </TouchableOpacity>
              );
            })}

            <TouchableOpacity style={s.exitRow} onPress={handleExit} disabled={busy}>
              <Ionicons name="exit-outline" size={22} color={colors.error} />
              <Text style={[s.exitText, { color: colors.error }]}>Exit group</Text>
            </TouchableOpacity>
          </>
        )}
      </ScrollView>

      {busy && (
        <View style={s.busy} pointerEvents="auto">
          <ActivityIndicator color={colors.primary} />
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.surfaceAlt },
  header: {
    backgroundColor: c.headerBg, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12,
  },
  headerTitle: { fontSize: 18, fontWeight: '600', color: c.headerText },
  hero: { backgroundColor: c.background, alignItems: 'center', padding: 24, marginBottom: 8 },
  photoBadge: {
    position: 'absolute', right: -2, bottom: -2,
    backgroundColor: c.accent, width: 26, height: 26, borderRadius: 13,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: c.background,
  },
  groupName: { fontSize: 22, fontWeight: '700', color: c.text, marginTop: 12 },
  memberCount: { fontSize: 14, color: c.textSecondary, marginTop: 4 },
  desc: { backgroundColor: c.background, padding: 16, marginBottom: 8 },
  descText: { fontSize: 14, color: c.text, lineHeight: 20 },
  mediaBtn: { backgroundColor: c.background, marginBottom: 8 },
  mediaBtnInner: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12 },
  mediaBtnText: { flex: 1, fontSize: 15, color: c.text },
  sectionTitle: { fontSize: 12, fontWeight: '600', color: c.textTertiary, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 4 },
  hint: { fontSize: 12, color: c.textTertiary, paddingHorizontal: 12, paddingBottom: 8 },
  addMember: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.background, padding: 14, gap: 12, borderBottomWidth: 1, borderBottomColor: c.border },
  addIcon: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  member: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.background, paddingHorizontal: 14, paddingVertical: 10, gap: 12, borderBottomWidth: 1, borderBottomColor: c.border },
  memberInfo: { flex: 1 },
  memberName: { fontSize: 15, fontWeight: '600', color: c.text },
  memberAbout: { fontSize: 13, color: c.textSecondary },
  adminBadge: { backgroundColor: `${c.accent}20`, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  adminText: { fontSize: 11, color: c.accent, fontWeight: '600' },
  exitRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: c.background,
    padding: 16, marginTop: 8, marginBottom: 24,
  },
  exitText: { fontSize: 16, fontWeight: '600' },
  errorText: { textAlign: 'center', color: c.textSecondary, marginTop: 40, paddingHorizontal: 24, fontSize: 14 },
  retry: { alignSelf: 'center', marginTop: 16, paddingHorizontal: 24, paddingVertical: 10, borderRadius: 20, backgroundColor: c.primary },
  retryText: { color: '#fff', fontWeight: '600' },
  busy: {
    ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.35)',
  },
});
