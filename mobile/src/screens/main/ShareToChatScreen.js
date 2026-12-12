import { logError } from '../../utils/logger';
import React, { useEffect, useState, useCallback } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  TextInput, ActivityIndicator, Alert, Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import { getConversations, sendMessage, getOrCreateSaved } from '../../api/chat.api';

const EXT_MIME_MAP = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', mp4: 'video/mp4', mov: 'video/quicktime', pdf: 'application/pdf',
};

// Mirrors the classification used when picking media from the gallery/files
// (see MessageInput.js) — a shared item's own mimeType is almost always
// present (the sending app sets Intent.type), so this is mostly a fallback.
const typeForMime = (mime) => {
  if (!mime) return 'FILE';
  if (mime.startsWith('image/')) return 'IMAGE';
  if (mime.startsWith('video/')) return 'VIDEO';
  return 'FILE';
};

// Reached when another app shares a photo/video/pdf/link/text into FamilyChat
// via Android's share sheet. `route.params.share` is whatever the native
// ShareIntentModule handed back: { type, text?, uris: string[] }.
export default function ShareToChatScreen({ navigation, route }) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const share = route.params?.share || {};
  const [conversations, setConversations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [sendingTo, setSendingTo] = useState(null);

  useEffect(() => {
    getConversations()
      .then((list) => {
        // "Saved messages" always sits first (created on first use if it doesn't exist yet), so an article from the
        // browser can be shared to yourself in two taps and read later.
        const isSaved = (c) => c.isGroup && c.name === 'Saved messages' && (c.description === '__saved__' || c.description === undefined);
        const existing = list.find(isSaved);
        const rest = list.filter((c) => c !== existing);
        setConversations([existing || { id: '__saved__', isGroup: true, name: 'Saved messages' }, ...rest]);
      })
      .catch((e) => logError('screens/main/ShareToChatScreen.js', e))
      .finally(() => setLoading(false));
  }, []);

  const getConvDisplay = (conv) => {
    if (conv.isGroup) return { name: conv.name, avatar: conv.icon };
    // user can briefly be null here: a cold start via the share sheet can land on
    // this screen before AuthContext finishes hydrating, and unlike the group
    // branch above, a DM lookup needs the current user's id to find "the other
    // person" — walking in null threw synchronously, before handlePick's
    // try/catch even started, so a tap on a DM silently did nothing.
    const other = conv.participants?.find((p) => p.userId !== user?.id);
    return { name: other?.user?.name, avatar: other?.user?.avatar };
  };

  const filtered = search
    ? conversations.filter((c) => getConvDisplay(c).name?.toLowerCase().includes(search.toLowerCase()))
    : conversations;

  const handlePick = async (conv) => {
    setSendingTo(conv.id);
    try {
      if (conv.id === '__saved__') conv = { ...conv, id: (await getOrCreateSaved()).id };
      const { name } = getConvDisplay(conv);
      const uris = share.uris || [];
      if (uris.length === 0) {
        // Plain text/link share — nothing to upload.
        await sendMessage(conv.id, { type: 'TEXT', content: share.text || '' });
      } else {
        // Caption (the shared text, if any) rides along with the first media item only.
        for (let i = 0; i < uris.length; i++) {
          const uri = uris[i];
          const mime = share.type && share.type !== '*/*' ? share.type : EXT_MIME_MAP[uri.split('.').pop()?.toLowerCase()];
          await sendMessage(conv.id, {
            type: typeForMime(mime),
            content: i === 0 ? (share.text || null) : null,
            media: { uri, mimeType: mime || 'application/octet-stream' },
          });
        }
      }
      navigation.reset({
        index: 1,
        routes: [{ name: 'Tabs' }, { name: 'Chat', params: { conversationId: conv.id, title: name } }],
      });
    } catch (e) {
      logError('screens/main/ShareToChatScreen.js', e);
      Alert.alert('Couldn’t send', e.message || 'Something went wrong sharing to this chat.');
      setSendingTo(null);
    }
  };

  const s = styles(colors);
  const previewUri = (share.uris || [])[0];
  const isImagePreview = share.type?.startsWith('image/');

  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => navigation.goBack()} style={s.backBtn}>
          <Ionicons name="close" size={26} color={colors.headerText} />
        </TouchableOpacity>
        <Text style={s.headerTitle}>Share to…</Text>
        <View style={{ width: 42 }} />
      </View>

      {(previewUri || share.text) && (
        <View style={s.previewRow}>
          {previewUri && isImagePreview && (
            <Image source={{ uri: previewUri }} style={s.previewThumb} />
          )}
          {previewUri && !isImagePreview && (
            <View style={[s.previewThumb, s.previewFileIcon]}>
              <Ionicons name="document-outline" size={22} color={colors.textSecondary} />
            </View>
          )}
          <View style={{ flex: 1 }}>
            {share.text ? (
              <Text style={s.previewText} numberOfLines={2}>{share.text}</Text>
            ) : (
              <Text style={s.previewText} numberOfLines={1}>
                {(share.uris || []).length > 1 ? `${share.uris.length} items` : '1 attachment'}
              </Text>
            )}
          </View>
        </View>
      )}

      <View style={s.searchContainer}>
        <Ionicons name="search" size={16} color={colors.textTertiary} />
        <TextInput
          style={s.searchInput}
          value={search}
          onChangeText={setSearch}
          placeholder="Search conversations"
          placeholderTextColor={colors.textTertiary}
          color={colors.text}
        />
      </View>

      {loading ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => {
            const { name } = getConvDisplay(item);
            const isSending = sendingTo === item.id;
            return (
              <TouchableOpacity
                style={s.item}
                disabled={!!sendingTo}
                onPress={() => handlePick(item)}
              >
                <View style={s.avatarPlaceholder}>
                  <Text style={s.avatarInitial}>{(name || '?')[0]?.toUpperCase()}</Text>
                </View>
                <Text style={s.itemName} numberOfLines={1}>{name}</Text>
                {isSending && <ActivityIndicator size="small" color={colors.primary} />}
              </TouchableOpacity>
            );
          }}
          ItemSeparatorComponent={() => <View style={s.separator} />}
        />
      )}
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: {
    backgroundColor: c.headerBg,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 8, paddingVertical: 10,
  },
  backBtn: { padding: 8, width: 42 },
  headerTitle: { fontSize: 18, fontWeight: '700', color: c.headerText },
  previewRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    padding: 12, borderBottomWidth: 1, borderBottomColor: c.border,
  },
  previewThumb: { width: 44, height: 44, borderRadius: 8, backgroundColor: c.searchBg },
  previewFileIcon: { alignItems: 'center', justifyContent: 'center' },
  previewText: { fontSize: 14, color: c.text },
  searchContainer: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    margin: 12, paddingHorizontal: 12, paddingVertical: 8,
    backgroundColor: c.searchBg, borderRadius: 12,
  },
  searchInput: { flex: 1, fontSize: 15 },
  item: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, gap: 12 },
  avatarPlaceholder: {
    width: 44, height: 44, borderRadius: 22, backgroundColor: c.primary,
    alignItems: 'center', justifyContent: 'center',
  },
  avatarInitial: { color: '#fff', fontSize: 17, fontWeight: '700' },
  itemName: { fontSize: 16, color: c.text, flex: 1 },
  separator: { height: 1, backgroundColor: c.border, marginLeft: 72 },
});
