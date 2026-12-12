import { useSignedUrl, resolveMediaUrl } from '../../utils/media';
import MediaViewer from '../../components/chat/MediaViewer';
import { logError } from '../../utils/logger';
import React, { useState, useEffect } from 'react';
import {
  View, StyleSheet, FlatList, Image,
  TouchableOpacity, Dimensions, ActivityIndicator, Text, Linking, Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { getMediaGallery } from '../../api/chat.api';
import { SafeAreaView } from 'react-native-safe-area-context';

const { width: W } = Dimensions.get('window');
const COLS = 3;
const SIZE = W / COLS;

// Signs a private-storage URL for one grid cell
function GalleryImage({ uri, style }) {
  const signed = useSignedUrl(uri);
  return <Image source={{ uri: signed }} style={style} />;
}

export default function MediaGalleryScreen({ navigation, route }) {
  const { conversationId } = route.params;
  const { colors } = useTheme();
  const [media, setMedia] = useState([]);
  const [loading, setLoading] = useState(true);
  const [viewer, setViewer] = useState(null); // { uri, type }

  useEffect(() => {
    getMediaGallery(conversationId)
      .then((r) => setMedia(Array.isArray(r) ? r : []))
      .catch((e) => logError('screens/chat/MediaGalleryScreen.js', e))
      .finally(() => setLoading(false));
  }, []);

  // Tiles used to do nothing on tap, and audio/files were drawn as broken images.
  const openItem = async (item) => {
    try {
      const uri = await resolveMediaUrl(item.mediaUrl);
      if (!uri) throw new Error('This file is no longer available');
      if (item.type === 'IMAGE' || item.type === 'VIDEO') setViewer({ uri, type: item.type });
      else await Linking.openURL(uri);
    } catch (e) {
      logError('screens/chat/MediaGalleryScreen.js', e);
      Alert.alert('Couldn’t open file', e.message || 'No app on this device can open it.');
    }
  };

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color={colors.headerText} />
        </TouchableOpacity>
        <Text style={s.headerTitle}>Media & Docs</Text>
        <View style={{ width: 40 }} />
      </View>

      {loading ? (
        <ActivityIndicator style={{ flex: 1 }} color={colors.primary} />
      ) : media.length === 0 ? (
        <View style={s.empty}>
          <Ionicons name="images-outline" size={64} color={colors.border} />
          <Text style={s.emptyText}>No media shared yet</Text>
        </View>
      ) : (
        <FlatList
          data={media}
          numColumns={COLS}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => {
            // Stored value points at a private bucket; GalleryImage signs it
            const uri = item.mediaUrl;
            const visual = item.type === 'IMAGE' || item.type === 'VIDEO';
            return (
              <TouchableOpacity style={s.cell} onPress={() => openItem(item)} activeOpacity={0.8}>
                {visual ? (
                  <GalleryImage uri={uri} style={s.image} />
                ) : (
                  <View style={[s.image, { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface }]}>
                    <Ionicons name={item.type === 'AUDIO' ? 'musical-notes-outline' : 'document-outline'} size={34} color={colors.textSecondary} />
                    <Text style={{ fontSize: 10, color: colors.textTertiary, marginTop: 4 }}>{item.type === 'AUDIO' ? 'Audio' : 'File'}</Text>
                  </View>
                )}
                {item.type === 'VIDEO' && (
                  <View style={s.videoOverlay}>
                    <Ionicons name="play-circle" size={28} color="rgba(255,255,255,0.9)" />
                  </View>
                )}
              </TouchableOpacity>
            );
          }}
        />
      )}

      <MediaViewer visible={!!viewer} uri={viewer?.uri} type={viewer?.type} onClose={() => setViewer(null)} />
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: {
    backgroundColor: c.headerBg, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12,
  },
  headerTitle: { fontSize: 18, fontWeight: '600', color: c.headerText },
  cell: { width: SIZE, height: SIZE },
  image: { width: SIZE, height: SIZE },
  videoOverlay: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.2)' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  emptyText: { fontSize: 15, color: c.textSecondary },
});
