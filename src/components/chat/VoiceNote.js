import React, { useState, useEffect, useRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { Audio } from 'expo-av';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { formatDuration } from '../../utils/formatters';

const BASE_URL = process.env.EXPO_PUBLIC_API_URL?.replace('/api', '') || 'http://localhost:3000';

export default function VoiceNote({ uri, duration = 0, isOwn }) {
  const { colors } = useTheme();
  const [sound, setSound] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [position, setPosition] = useState(0);
  const [total, setTotal] = useState(duration * 1000);

  const fullUri = uri?.startsWith('http') ? uri : `${BASE_URL}${uri}`;

  useEffect(() => () => { sound?.unloadAsync(); }, [sound]);

  const togglePlay = async () => {
    if (playing && sound) {
      await sound.pauseAsync();
      setPlaying(false);
      return;
    }

    if (sound) {
      await sound.playAsync();
      setPlaying(true);
      return;
    }

    setLoading(true);
    try {
      const { sound: s } = await Audio.Sound.createAsync(
        { uri: fullUri },
        { shouldPlay: true },
        (status) => {
          if (status.isLoaded) {
            setPosition(status.positionMillis || 0);
            setTotal(status.durationMillis || total);
            if (status.didJustFinish) {
              setPlaying(false);
              setPosition(0);
            }
          }
        }
      );
      setSound(s);
      setPlaying(true);
    } catch {}
    setLoading(false);
  };

  const progress = total > 0 ? position / total : 0;
  const s = styles(colors, isOwn);

  return (
    <View style={s.container}>
      <TouchableOpacity style={s.btn} onPress={togglePlay} disabled={loading}>
        {loading ? (
          <ActivityIndicator size="small" color={isOwn ? colors.primary : colors.accent} />
        ) : (
          <Ionicons name={playing ? 'pause' : 'play'} size={20} color={isOwn ? colors.primary : colors.accent} />
        )}
      </TouchableOpacity>

      <View style={s.waveContainer}>
        {Array.from({ length: 25 }).map((_, i) => {
          const active = i / 25 <= progress;
          const barHeight = 6 + Math.sin(i * 0.8) * 8 + Math.random() * 6;
          return (
            <View
              key={i}
              style={[s.bar, { height: Math.max(4, barHeight), backgroundColor: active ? (isOwn ? colors.primary : colors.accent) : colors.border }]}
            />
          );
        })}
      </View>

      <Text style={s.duration}>
        {playing ? formatDuration(position / 1000) : formatDuration(duration)}
      </Text>
    </View>
  );
}

const styles = (c, isOwn) => StyleSheet.create({
  container: { flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 180 },
  btn: { width: 32, height: 32, borderRadius: 16, backgroundColor: isOwn ? `${c.primary}20` : `${c.accent}20`, alignItems: 'center', justifyContent: 'center' },
  waveContainer: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 2 },
  bar: { width: 3, borderRadius: 2 },
  duration: { fontSize: 11, color: c.textSecondary, minWidth: 30, textAlign: 'right' },
});
