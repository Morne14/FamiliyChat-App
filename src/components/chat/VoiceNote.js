import React, { useState, useEffect, useRef, useMemo } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { Audio } from 'expo-av';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { formatDuration } from '../../utils/formatters';

const BAR_COUNT = 25;

// Only one voice note may play at a time: starting another pauses whichever one is active.
// Identified by a stable token per player. It used to compare function identities, but the pause function is recreated
// on every render, so tapping "pause" on the note that was playing looked like "another note is active": it paused
// itself and then immediately resumed, which is why a voice note could never be paused.
let active = null; // { token, pause }

export default function VoiceNote({ uri, duration = 0, isOwn }) {
  const { colors } = useTheme();
  const soundRef = useRef(null);
  const token = useRef({});
  const pauseRef = useRef(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [position, setPosition] = useState(0);
  const [total, setTotal] = useState(duration * 1000);

  // Deterministic waveform. This used to call Math.random() during render, so the
  // bars re-rolled on every playback status update (~10x/sec) and visibly jittered.
  const bars = useMemo(
    () => Array.from({ length: BAR_COUNT }, (_, i) =>
      Math.max(4, 6 + Math.sin(i * 0.8) * 8 + ((i * 37) % 11) * 0.55)),
    []
  );

  // Drop the loaded sound if the source changes (e.g. a signed URL arrives late)
  useEffect(() => {
    return () => {
      const s = soundRef.current;
      soundRef.current = null;
      s?.unloadAsync?.().catch(() => {});
    };
  }, [uri]);

  const pauseMe = async () => {
    try { await soundRef.current?.pauseAsync(); } catch {}
    if (mounted.current) setPlaying(false);
  };

  pauseRef.current = pauseMe;

  const onStatus = (status) => {
    if (!mounted.current || !status.isLoaded) return;
    setPosition(status.positionMillis || 0);
    if (status.durationMillis) setTotal(status.durationMillis);
    if (status.didJustFinish) {
      // The sound object stays parked at the end here. Reset the UI, and let
      // togglePlay call replayAsync() so the next tap actually starts over.
      setPlaying(false);
      setPosition(0);
    } else {
      setPlaying(status.isPlaying);
    }
  };

  const togglePlay = async () => {
    if (!uri || loading) return;
    if (active && active.token !== token.current) active.pause();
    active = { token: token.current, pause: () => pauseRef.current?.() };

    const sound = soundRef.current;

    if (sound) {
      try {
        const status = await sound.getStatusAsync();
        if (!status.isLoaded) { soundRef.current = null; return togglePlay(); }

        if (status.isPlaying) {
          await sound.pauseAsync();
          setPlaying(false);
          return;
        }

        // Finished (or sitting at the very end): start from the beginning.
        // playAsync() alone is a no-op at the end — this was the "play again" bug.
        const atEnd = status.didJustFinish
          || (status.durationMillis > 0 && status.positionMillis >= status.durationMillis - 60);

        if (atEnd) await sound.replayAsync();
        else await sound.playAsync();
        setPlaying(true);
      } catch {
        soundRef.current = null;
      }
      return;
    }

    setLoading(true);
    try {
      const { sound: s } = await Audio.Sound.createAsync(
        { uri },
        { shouldPlay: true, progressUpdateIntervalMillis: 100 },
        onStatus
      );
      soundRef.current = s;
      if (mounted.current) setPlaying(true);
    } catch {
      if (mounted.current) setPlaying(false);
    } finally {
      if (mounted.current) setLoading(false);
    }
  };

  const progress = total > 0 ? Math.min(1, position / total) : 0;
  const s = styles(colors, isOwn);
  const shownSeconds = playing && position > 0 ? position / 1000 : (total ? total / 1000 : duration);

  return (
    <View style={s.container}>
      <TouchableOpacity style={s.btn} onPress={togglePlay} disabled={loading || !uri}>
        {loading ? (
          <ActivityIndicator size="small" color={isOwn ? colors.primary : colors.accent} />
        ) : (
          <Ionicons name={playing ? 'pause' : 'play'} size={20} color={isOwn ? colors.primary : colors.accent} />
        )}
      </TouchableOpacity>

      <View style={s.waveContainer}>
        {bars.map((h, i) => {
          const active = i / BAR_COUNT <= progress;
          return (
            <View
              key={i}
              style={[s.bar, { height: h, backgroundColor: active ? (isOwn ? colors.primary : colors.accent) : colors.border }]}
            />
          );
        })}
      </View>

      <Text style={s.duration}>{formatDuration(shownSeconds)}</Text>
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
