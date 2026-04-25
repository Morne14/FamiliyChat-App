import React, { useState, useEffect } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  SafeAreaView, ScrollView, Alert, ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import { getConversation, removeMember, promoteMember } from '../../api/chat.api';
import Avatar from '../../components/common/Avatar';

export default function GroupInfoScreen({ navigation, route }) {
  const { conversationId } = route.params;
  const { colors } = useTheme();
  const { user } = useAuth();
  const [conv, setConv] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getConversation(conversationId).then(setConv).finally(() => setLoading(false));
  }, []);

  const myRole = conv?.participants?.find((p) => p.userId === user.id)?.role;
  const isAdmin = myRole === 'ADMIN';

  const handleRemove = (participant) => {
    Alert.alert('Remove member', `Remove ${participant.user.name}?`, [
      { text: 'Cancel' },
      {
        text: 'Remove', style: 'destructive',
        onPress: async () => {
          await removeMember(conversationId, participant.userId);
          setConv((c) => ({ ...c, participants: c.participants.filter((p) => p.userId !== participant.userId) }));
        },
      },
    ]);
  };

  const handlePromote = async (participant) => {
    await promoteMember(conversationId, participant.userId);
    setConv((c) => ({
      ...c,
      participants: c.participants.map((p) => p.userId === participant.userId ? { ...p, role: 'ADMIN' } : p),
    }));
  };

  const s = styles(colors);
  if (loading) return <ActivityIndicator style={{ flex: 1 }} color={colors.primary} />;
  if (!conv) return null;

  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color={colors.headerText} />
        </TouchableOpacity>
        <Text style={s.headerTitle}>Group Info</Text>
        {isAdmin && (
          <TouchableOpacity onPress={() => navigation.navigate('Chat', { conversationId, title: conv.name })}>
            <Ionicons name="create-outline" size={22} color={colors.headerText} />
          </TouchableOpacity>
        )}
      </View>

      <ScrollView>
        <View style={s.hero}>
          <Avatar uri={conv.icon} name={conv.name} size={80} />
          <Text style={s.groupName}>{conv.name}</Text>
          <Text style={s.memberCount}>Group · {conv.participants?.length} members</Text>
        </View>

        {conv.description && (
          <View style={s.desc}>
            <Text style={s.descText}>{conv.description}</Text>
          </View>
        )}

        <View style={s.mediaBtn}>
          <TouchableOpacity style={s.mediaBtnInner} onPress={() => navigation.navigate('MediaGallery', { conversationId })}>
            <Ionicons name="images-outline" size={20} color={colors.primary} />
            <Text style={s.mediaBtnText}>Media, Links, and Docs</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
          </TouchableOpacity>
        </View>

        <Text style={s.sectionTitle}>{conv.participants?.length} participants</Text>

        {isAdmin && (
          <TouchableOpacity style={s.addMember} onPress={() => navigation.navigate('Contacts')}>
            <View style={[s.addIcon, { backgroundColor: `${colors.accent}20` }]}>
              <Ionicons name="person-add" size={20} color={colors.accent} />
            </View>
            <Text style={[s.memberName, { color: colors.accent }]}>Add member</Text>
          </TouchableOpacity>
        )}

        {conv.participants?.map((p) => (
          <TouchableOpacity
            key={p.userId}
            style={s.member}
            onLongPress={() => isAdmin && p.userId !== user.id ? handleRemove(p) : null}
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
          </TouchableOpacity>
        ))}
      </ScrollView>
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
  groupName: { fontSize: 22, fontWeight: '700', color: c.text, marginTop: 12 },
  memberCount: { fontSize: 14, color: c.textSecondary, marginTop: 4 },
  desc: { backgroundColor: c.background, padding: 16, marginBottom: 8 },
  descText: { fontSize: 14, color: c.text, lineHeight: 20 },
  mediaBtn: { backgroundColor: c.background, marginBottom: 8 },
  mediaBtnInner: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12 },
  mediaBtnText: { flex: 1, fontSize: 15, color: c.text },
  sectionTitle: { fontSize: 12, fontWeight: '600', color: c.textTertiary, padding: 12 },
  addMember: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.background, padding: 14, gap: 12, borderBottomWidth: 1, borderBottomColor: c.border },
  addIcon: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  member: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.background, paddingHorizontal: 14, paddingVertical: 10, gap: 12, borderBottomWidth: 1, borderBottomColor: c.border },
  memberInfo: { flex: 1 },
  memberName: { fontSize: 15, fontWeight: '600', color: c.text },
  memberAbout: { fontSize: 13, color: c.textSecondary },
  adminBadge: { backgroundColor: `${c.accent}20`, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  adminText: { fontSize: 11, color: c.accent, fontWeight: '600' },
});
