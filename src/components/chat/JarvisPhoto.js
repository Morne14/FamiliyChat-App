import React, { useEffect, useState } from 'react';
import { View, Text, Image, TouchableOpacity, Modal, ActivityIndicator, StyleSheet, useWindowDimensions } from 'react-native';
import { useTheme } from '../../contexts/ThemeContext';
import { homeAlertPhoto } from '../../api/chat.api';

// The camera picture taken when a home alert fired (Jarvis puts [[jarvis-photo:ID]] in the alert).
// Loaded on demand from the server; only adults can see it, and it's kept 30 days.
export default function JarvisPhoto({ photoId }) {
  const { colors } = useTheme();
  const { width, height } = useWindowDimensions();
  const [photo, setPhoto] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    homeAlertPhoto(photoId)
      .then((p) => { if (alive) (p ? setPhoto(p) : setError('Picture no longer kept (30 days)')); })
      .catch((e) => { if (alive) setError(/adult|not allowed|permission/i.test(e.message) ? 'Only adults can see home pictures' : 'Couldn’t load the picture'); });
    return () => { alive = false; };
  }, [photoId]);

  if (error) return <Text style={[st.note, { color: colors.textSecondary }]}>📷 {error}</Text>;
  if (!photo) return <View style={[st.box, { backgroundColor: colors.border }]}><ActivityIndicator color={colors.primary} /></View>;
  const uri = `data:image/jpeg;base64,${photo.jpeg}`;
  return (
    <>
      <TouchableOpacity accessibilityRole="imagebutton" accessibilityLabel={`Picture from ${photo.camera}`} onPress={() => setOpen(true)}>
        <Image source={{ uri }} style={st.box} resizeMode="cover" />
      </TouchableOpacity>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <TouchableOpacity activeOpacity={1} style={st.full} onPress={() => setOpen(false)}>
          <Image source={{ uri }} style={{ width, height: height * 0.7 }} resizeMode="contain" />
          <Text style={st.caption}>{photo.camera} · {new Date(photo.takenAt).toLocaleString()}{photo.reason ? `\nwhen ${photo.reason}` : ''}</Text>
          <Text style={st.hint}>Tap to close</Text>
        </TouchableOpacity>
      </Modal>
    </>
  );
}

const st = StyleSheet.create({
  box: { width: 240, height: 135, borderRadius: 10, marginTop: 8, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  note: { marginTop: 6, fontSize: 13, fontStyle: 'italic' },
  full: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', alignItems: 'center', justifyContent: 'center' },
  caption: { color: '#fff', marginTop: 12, textAlign: 'center', fontSize: 15 },
  hint: { color: '#aaa', marginTop: 8, fontSize: 12 },
});
