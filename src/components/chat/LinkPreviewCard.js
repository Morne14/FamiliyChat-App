import React, { useEffect, useState } from 'react';
import { View, Text, Image, TouchableOpacity, StyleSheet, Linking } from 'react-native';
import { useTheme } from '../../contexts/ThemeContext';
import { fetchLinkPreview } from '../../utils/linkPreview';
import { logError } from '../../utils/logger';

// Renders below a TEXT message that contains a URL — a WhatsApp-style rich
// link card (thumbnail + title + site name), fetched client-side from the
// URL's own Open Graph tags. Renders nothing while loading or if the URL
// has no usable preview data, so a plain link never shows an empty box.
export default function LinkPreviewCard({ url }) {
  const { colors } = useTheme();
  const [preview, setPreview] = useState(undefined); // undefined = loading, null = none found

  useEffect(() => {
    let cancelled = false;
    fetchLinkPreview(url)
      .then((p) => { if (!cancelled) setPreview(p); })
      .catch((e) => { logError('components/chat/LinkPreviewCard.js', e); if (!cancelled) setPreview(null); });
    return () => { cancelled = true; };
  }, [url]);

  if (!preview) return null;

  const s = styles(colors);
  return (
    <TouchableOpacity style={s.card} activeOpacity={0.8} onPress={() => Linking.openURL(url).catch(() => {})}>
      {preview.image && <Image source={{ uri: preview.image }} style={s.image} resizeMode="cover" />}
      <View style={s.textWrap}>
        {preview.title && <Text style={s.title} numberOfLines={2}>{preview.title}</Text>}
        {preview.description && <Text style={s.description} numberOfLines={2}>{preview.description}</Text>}
        <Text style={s.site} numberOfLines={1}>{preview.siteName}</Text>
      </View>
    </TouchableOpacity>
  );
}

const styles = (c) => StyleSheet.create({
  card: {
    marginTop: 6, borderRadius: 10, overflow: 'hidden',
    backgroundColor: c.searchBg, borderWidth: 1, borderColor: c.border,
  },
  image: { width: '100%', height: 140, backgroundColor: c.border },
  textWrap: { padding: 8 },
  title: { fontSize: 13, fontWeight: '600', color: c.text },
  description: { fontSize: 12, color: c.textSecondary, marginTop: 2 },
  site: { fontSize: 11, color: c.textTertiary, marginTop: 4, textTransform: 'uppercase' },
});
