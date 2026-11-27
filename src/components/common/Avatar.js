import React from 'react';
import { View, Text, Image } from 'react-native';
import { getInitials } from '../../utils/formatters';
import { useTheme } from '../../contexts/ThemeContext';
import { useSignedUrl } from '../../utils/media';

const COLORS = ['#FF6B6B', '#4ECDC4', '#45B7D1', '#96CEB4', '#FFEAA7',
  '#DDA0DD', '#98D8C8', '#F7DC6F', '#82E0AA', '#F1948A'];

const colorForName = (name = '') => {
  const index = name.charCodeAt(0) % COLORS.length;
  return COLORS[index];
};

export default function Avatar({ uri, name = '', size = 48, style }) {
  const { isDark } = useTheme();
  const initials = getInitials(name);
  const bg = colorForName(name);
  // Avatars live in a private bucket now, so the stored value is signed at render time
  const signedUri = useSignedUrl(uri);

  if (uri && signedUri) {
    return <Image source={{ uri: signedUri }} style={[{ width: size, height: size, borderRadius: size / 2 }, style]} />;
  }

  return (
    <View style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }, style]}>
      <Text style={{ color: '#fff', fontSize: size * 0.38, fontWeight: '700' }}>{initials}</Text>
    </View>
  );
}
