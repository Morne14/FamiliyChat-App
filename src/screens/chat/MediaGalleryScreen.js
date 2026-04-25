import React, { useState, useEffect } from 'react';
import {
  View, StyleSheet, SafeAreaView, FlatList, Image,
  TouchableOpacity, Dimensions, ActivityIndicator, Text,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { getMediaGallery } from '../../api/chat.api';

const { width: W } = Dimensions.get('window');
const BASE_URL = process.env.EXPO_PUBLIC_API_URL?.replace('/api', '') || 'http://localhost:3000';
const COLS = 3;
const SIZE = W / COLS;

export default function MediaGalleryScreen({ navigation, route }) {
  const { conversationId } = route.params;
  const { colors } = useTheme();
  const [media, setMedia] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getMediaGallery(conversationId).then(setMedia).finally(() => setLoading(false));
  }, []);

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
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
            const uri = `${BASE_URL}${item.mediaUrl}`;
            return (
              <TouchableOpacity style={s.cell}>
                <Image source={{ uri }} style={s.image} />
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
