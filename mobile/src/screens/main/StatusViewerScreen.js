import { useSignedUrl } from '../../utils/media';
import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, Image, StyleSheet, TouchableOpacity,
  Dimensions, Animated, Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { viewStatus, getStatusViews, deleteStatus } from '../../api/status.api';
import { logError } from '../../utils/logger';
import { useAuth } from '../../contexts/AuthContext';
import Avatar from '../../components/common/Avatar';
import { formatDistanceToNow } from 'date-fns';
import { toDate } from '../../utils/formatters';

const { width: W, height: H } = Dimensions.get('window');
const STATUS_DURATION = 5000;

export default function StatusViewerScreen({ navigation, route }) {
  const { statuses: initialStatuses, userId, statusUser } = route.params;
  const { user } = useAuth();
  const [statuses, setStatuses] = useState(initialStatuses);
  const [current, setCurrent] = useState(0);
  const isMine = userId === user.id;
  const mediaUri = useSignedUrl(statuses[current]?.mediaUrl || null);
  const progress = useRef(new Animated.Value(0)).current;
  const anim = useRef(null);

  useEffect(() => {
    if (statuses[current]?.id && !isMine) {
      viewStatus(statuses[current].id).catch(() => {});
    }
  }, [current]);

  // The timer only starts once there's something to look at: a photo status used to start counting down
  // while its image was still loading, so it could be skipped before it ever appeared.
  useEffect(() => {
    const st = statuses[current];
    if (!st) return undefined;
    if (st.type === 'IMAGE' && !mediaUri) return undefined;
    startProgress();
    return () => anim.current?.stop();
  }, [current, mediaUri, statuses.length]);

  const startProgress = () => {
    progress.setValue(0);
    anim.current = Animated.timing(progress, { toValue: 1, duration: STATUS_DURATION, useNativeDriver: false });
    anim.current.start(({ finished }) => {
      if (finished) next();
    });
  };

  const next = () => {
    if (current < statuses.length - 1) {
      setCurrent((c) => c + 1);
    } else {
      navigation.goBack();
    }
  };

  const prev = () => {
    if (current > 0) setCurrent((c) => c - 1);
  };

  const status = statuses[current];
  // Hooks must run on every render, so this sits BEFORE the early return below —
  // otherwise React sees a different hook count and throws "rendered more hooks
  // than during the previous render".
  if (!status) return null;

  const showViewers = async () => {
    anim.current?.stop();
    let body = 'No one has viewed this yet.';
    try {
      const views = await getStatusViews(status.id);
      if (Array.isArray(views) && views.length) body = views.map((v) => v.user?.name || 'Someone').join('\n');
    } catch (e) { logError('screens/main/StatusViewerScreen.js', e); body = 'Couldn’t load the viewer list.'; }
    Alert.alert(`Viewed by ${status.viewCount || 0}`, body, [{ text: 'OK', onPress: () => startProgress() }], { onDismiss: () => startProgress() });
  };

  const removeStatus = () => {
    anim.current?.stop();
    Alert.alert('Delete status', 'Delete this status update?', [
      { text: 'Cancel', style: 'cancel', onPress: () => startProgress() },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          try {
            await deleteStatus(status.id);
            const rest = statuses.filter((x) => x.id !== status.id);
            if (!rest.length) { navigation.goBack(); return; }
            setStatuses(rest);
            setCurrent((c) => Math.min(c, rest.length - 1));
          } catch (e) {
            logError('screens/main/StatusViewerScreen.js', e);
            Alert.alert('Couldn’t delete status', e.message || 'Please try again.');
            startProgress();
          }
        },
      },
    ], { onDismiss: () => startProgress() });
  };

  return (
    <View style={styles.container}>
      {/* Progress bars */}
      <SafeAreaView style={styles.progressContainer}>
        <View style={styles.progressBars}>
          {statuses.map((_, i) => (
            <View key={i} style={styles.progressBg}>
              <Animated.View style={[
                styles.progressFill,
                {
                  width: i < current ? '100%' : i === current
                    ? progress.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] })
                    : '0%',
                },
              ]} />
            </View>
          ))}
        </View>

        <View style={styles.header}>
          <Avatar uri={statusUser?.avatar} name={statusUser?.name} size={36} />
          <View style={{ flex: 1, marginLeft: 8 }}>
            <Text style={styles.name}>{statusUser?.name}</Text>
            <Text style={styles.time}>{formatDistanceToNow(toDate(status.createdAt), { addSuffix: true })}</Text>
          </View>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => navigation.goBack()}>
            <Ionicons name="close" size={26} color="#fff" />
          </TouchableOpacity>
        </View>
      </SafeAreaView>

      {/* Content */}
      {status.type === 'IMAGE' && mediaUri ? (
        <Image source={{ uri: mediaUri }} style={styles.image} resizeMode="contain" />
      ) : (
        <View style={[styles.textStatus, { backgroundColor: status.bgColor || '#075E54' }]}>
          <Text style={styles.statusText}>{status.content}</Text>
        </View>
      )}

      {isMine && (
        <SafeAreaView style={styles.ownerBar} edges={['bottom']}>
          <TouchableOpacity style={styles.ownerBtn} onPress={showViewers}>
            <Ionicons name="eye-outline" size={20} color="#fff" />
            <Text style={styles.ownerText}>{status.viewCount || 0}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.ownerBtn} onPress={removeStatus}>
            <Ionicons name="trash-outline" size={20} color="#fff" />
            <Text style={styles.ownerText}>Delete</Text>
          </TouchableOpacity>
        </SafeAreaView>
      )}

      {/* Tap areas */}
      <View style={styles.tapArea}>
        <TouchableOpacity style={{ flex: 1 }} onPress={prev} />
        <TouchableOpacity style={{ flex: 1 }} onPress={next} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  progressContainer: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10 },
  progressBars: { flexDirection: 'row', gap: 4, paddingHorizontal: 8, paddingTop: 8 },
  progressBg: { flex: 1, height: 3, backgroundColor: 'rgba(255,255,255,0.4)', borderRadius: 2, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: '#fff', borderRadius: 2 },
  header: { flexDirection: 'row', alignItems: 'center', padding: 12 },
  name: { color: '#fff', fontWeight: '600', fontSize: 15 },
  time: { color: 'rgba(255,255,255,0.7)', fontSize: 12 },
  image: { flex: 1, width: W },
  textStatus: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  statusText: { color: '#fff', fontSize: 24, fontWeight: '600', textAlign: 'center', lineHeight: 36 },
  tapArea: { position: 'absolute', top: 100, left: 0, right: 0, bottom: 70, flexDirection: 'row' },
  ownerBar: {
    position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 10, flexDirection: 'row',
    justifyContent: 'space-around', paddingVertical: 12, backgroundColor: 'rgba(0,0,0,0.5)',
  },
  ownerBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, padding: 8 },
  ownerText: { color: '#fff', fontSize: 14, fontWeight: '600' },
});
