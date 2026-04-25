import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, Image, StyleSheet, TouchableOpacity,
  SafeAreaView, Dimensions, Animated, FlatList,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { viewStatus } from '../../api/status.api';
import { useAuth } from '../../contexts/AuthContext';
import Avatar from '../../components/common/Avatar';
import { formatDistanceToNow } from 'date-fns';

const { width: W, height: H } = Dimensions.get('window');
const BASE_URL = process.env.EXPO_PUBLIC_API_URL?.replace('/api', '') || 'http://localhost:3000';
const STATUS_DURATION = 5000;

export default function StatusViewerScreen({ navigation, route }) {
  const { statuses, userId } = route.params;
  const { user } = useAuth();
  const [current, setCurrent] = useState(0);
  const progress = useRef(new Animated.Value(0)).current;
  const anim = useRef(null);

  useEffect(() => {
    startProgress();
    if (statuses[current]?.id && userId !== user.id) {
      viewStatus(statuses[current].id).catch(() => {});
    }
    return () => anim.current?.stop();
  }, [current]);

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
  if (!status) return null;

  const mediaUri = status.mediaUrl ? `${BASE_URL}${status.mediaUrl}` : null;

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
          <Avatar uri={status.user?.avatar} name={status.user?.name} size={36} />
          <View style={{ flex: 1, marginLeft: 8 }}>
            <Text style={styles.name}>{status.user?.name}</Text>
            <Text style={styles.time}>{formatDistanceToNow(new Date(status.createdAt), { addSuffix: true })}</Text>
          </View>
          <TouchableOpacity onPress={() => navigation.goBack()}>
            <Ionicons name="close" size={26} color="#fff" />
          </TouchableOpacity>
        </View>
      </SafeAreaView>

      {/* Content */}
      {status.type === 'image' && mediaUri ? (
        <Image source={{ uri: mediaUri }} style={styles.image} resizeMode="contain" />
      ) : (
        <View style={[styles.textStatus, { backgroundColor: status.bgColor || '#075E54' }]}>
          <Text style={styles.statusText}>{status.content}</Text>
        </View>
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
  tapArea: { position: 'absolute', top: 100, left: 0, right: 0, bottom: 0, flexDirection: 'row' },
});
