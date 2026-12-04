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

// soft: rounded-square tile with a pastel tint and dark initials (the Nocturne look); otherwise the classic circle
const SOFT = ['#FFB86B', '#9DE0D0', '#B4B8FF', '#F6A8C0', '#FFD58A', '#A9D8FF', '#C8E6A0', '#F5B8A8'];
export default function Avatar({ uri, name = '', size = 48, style, soft }) {
  const { isDark } = useTheme();
  const initials = getInitials(name);
  const bg = soft ? SOFT[(name.charCodeAt(0) || 0) % SOFT.length] : colorForName(name);
  const radius = soft ? size * 0.34 : size / 2;
  // Avatars live in a private bucket now, so the stored value is signed at render time
  const signedUri = useSignedUrl(uri);

  if (uri && signedUri) {
    return <Image source={{ uri: signedUri }} style={[{ width: size, height: size, borderRadius: radius }, style]} />;
  }

  return (
    <View style={[{ width: size, height: size, borderRadius: radius, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }, style]}>
      <Text style={{ color: soft ? '#14110D' : '#fff', fontSize: size * 0.38, fontWeight: '700' }}>{initials}</Text>
    </View>
  );
}
