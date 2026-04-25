import React from 'react';
import { View, Text, Image, StyleSheet } from 'react-native';
import { getInitials } from '../../utils/formatters';
import { useTheme } from '../../contexts/ThemeContext';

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

  if (uri) {
    const fullUri = uri.startsWith('http') ? uri : `${process.env.EXPO_PUBLIC_API_URL?.replace('/api', '') || 'http://localhost:3000'}${uri}`;
    return <Image source={{ uri: fullUri }} style={[{ width: size, height: size, borderRadius: size / 2 }, style]} />;
  }

  return (
    <View style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }, style]}>
      <Text style={{ color: '#fff', fontSize: size * 0.38, fontWeight: '700' }}>{initials}</Text>
    </View>
  );
}
