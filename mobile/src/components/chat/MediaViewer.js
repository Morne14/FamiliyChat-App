import React, { useRef } from 'react';
import {
  Modal, View, TouchableOpacity, StyleSheet, Dimensions, StatusBar, ActivityIndicator, FlatList, Text,
} from 'react-native';
import { Video, ResizeMode } from 'expo-av';
import { Ionicons } from '@expo/vector-icons';
import {
  GestureDetector, Gesture, GestureHandlerRootView,
} from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle, useSharedValue, withTiming, runOnJS,
} from 'react-native-reanimated';

import { useSignedUrl } from '../../utils/media';

const { width, height } = Dimensions.get('window');
const MAX_SCALE = 4;
const MIN_SCALE = 1;

/**
 * Pinch-to-zoom, double-tap-to-zoom and pan for a single fullscreen image.
 * There was previously no zoom at all — just a static <Image>.
 */
function ZoomableImage({ uri, onClose }) {
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedX = useSharedValue(0);
  const savedY = useSharedValue(0);

  // Must be a worklet: the pinch gesture runs on the UI thread, where a plain JS function can't be called
  // (release builds crash with "Object is not a function" the moment you pinch).
  const clamp = (val, min, max) => {
    'worklet';
    return Math.min(Math.max(val, min), max);
  };

  const reset = () => {
    'worklet';
    scale.value = withTiming(1);
    translateX.value = withTiming(0);
    translateY.value = withTiming(0);
    savedScale.value = 1;
    savedX.value = 0;
    savedY.value = 0;
  };

  // Pinch to zoom, clamped to [1x, 4x]
  const pinch = Gesture.Pinch()
    .onUpdate((e) => {
      scale.value = clamp(savedScale.value * e.scale, MIN_SCALE, MAX_SCALE);
    })
    .onEnd(() => {
      savedScale.value = scale.value;
      if (scale.value <= 1) reset();
    });

  // Pan to move around while zoomed in — inert (no-op) at 1x so it doesn't
  // fight the tap-to-close behaviour on the backdrop.
  const pan = Gesture.Pan()
    .manualActivation(true)
    .onTouchesMove((_e, state) => { if (scale.value > 1) state.activate(); else state.fail(); })
    .onUpdate((e) => {
      if (scale.value <= 1) return;
      translateX.value = savedX.value + e.translationX;
      translateY.value = savedY.value + e.translationY;
    })
    .onEnd(() => {
      savedX.value = translateX.value;
      savedY.value = translateY.value;
    });

  // Double-tap zooms in to 2.5x centred on the tap point, or back out to 1x
  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd((e) => {
      if (scale.value > 1) {
        reset();
      } else {
        const target = 2.5;
        scale.value = withTiming(target);
        savedScale.value = target;
        // Centre the zoom roughly on the tapped point
        const dx = (width / 2 - e.x) * (target - 1);
        const dy = (height / 2 - e.y) * (target - 1);
        translateX.value = withTiming(dx);
        translateY.value = withTiming(dy);
        savedX.value = dx;
        savedY.value = dy;
      }
    });

  // Tapping the photo no longer closes it: the lift at the end of a pinch or a double-tap counted as a tap and
  // threw people out of the viewer while they were trying to zoom. Close with the X button or the back button.
  const composed = Gesture.Simultaneous(pinch, pan, doubleTap);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  return (
    <GestureDetector gesture={composed}>
      <Animated.Image
        source={{ uri }}
        style={[s.media, animatedStyle]}
        resizeMode="contain"
      />
    </GestureDetector>
  );
}

/**
 * Fullscreen viewer for a single image or video.
 * Images support pinch/double-tap zoom with pan; videos get native playback controls.
 */
function PagerPage({ item }) {
  const uri = useSignedUrl(item.mediaUrl);
  if (!uri) return <View style={s.page}><ActivityIndicator color="#fff" size="large" /></View>;
  return (
    <View style={s.page}>
      {item.type === 'VIDEO'
        ? <Video source={{ uri }} style={s.media} resizeMode={ResizeMode.CONTAIN} useNativeControls isLooping={false} />
        : <ZoomableImage uri={uri} />}
    </View>
  );
}

export default function MediaViewer({ visible, uri, type, onClose, items, startIndex = 0 }) {
  const [idx, setIdx] = React.useState(startIndex);
  React.useEffect(() => { if (visible) setIdx(startIndex); }, [visible, startIndex]);
  if (items && items.length > 1) {
    return (
      <Modal visible={!!visible} transparent animationType="fade" onRequestClose={onClose}>
        <StatusBar hidden />
        <GestureHandlerRootView style={{ flex: 1 }}>
          <View style={s.backdrop}>
            <FlatList
              data={items}
              horizontal
              pagingEnabled
              keyExtractor={(it) => it.id}
              initialScrollIndex={startIndex}
              getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
              showsHorizontalScrollIndicator={false}
              onMomentumScrollEnd={(e) => setIdx(Math.round(e.nativeEvent.contentOffset.x / width))}
              renderItem={({ item }) => <PagerPage item={item} />}
              windowSize={3}
            />
            <TouchableOpacity style={s.closeBtn} onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Ionicons name="close" size={30} color="#fff" />
            </TouchableOpacity>
            <Text style={s.counter}>{idx + 1} / {items.length}</Text>
          </View>
        </GestureHandlerRootView>
      </Modal>
    );
  }
  if (!uri) {
    // Link still being signed (or failed): show a closable loading screen instead of silently doing nothing
    return (
      <Modal visible={!!visible} transparent animationType="fade" onRequestClose={onClose}>
        <View style={s.backdrop}>
          <TouchableOpacity style={s.closeBtn} onPress={onClose}><Ionicons name="close" size={30} color="#fff" /></TouchableOpacity>
          <ActivityIndicator color="#fff" size="large" />
        </View>
      </Modal>
    );
  }
  const isVideo = type === 'VIDEO';

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <StatusBar hidden />
      {/* RN's Modal mounts its content in a separate native root window, outside the
          GestureHandlerRootView wrapping the rest of the app — without this, pinch/pan
          gestures here never register a single touch on Android (silently do nothing). */}
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View style={s.backdrop}>
          <TouchableOpacity style={s.closeBtn} onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Ionicons name="close" size={30} color="#fff" />
          </TouchableOpacity>

          {isVideo ? (
            <Video
              source={{ uri }}
              style={s.media}
              resizeMode={ResizeMode.CONTAIN}
              useNativeControls
              shouldPlay
              isLooping={false}
            />
          ) : (
            <ZoomableImage uri={uri} onClose={onClose} />
          )}
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#000', justifyContent: 'center', alignItems: 'center', overflow: 'hidden' },
  closeBtn: {
    position: 'absolute', top: 40, right: 20, zIndex: 10,
    backgroundColor: 'rgba(0,0,0,0.5)', borderRadius: 20, padding: 6,
  },
  media: { width, height: height * 0.8 },
  page: { width, height, justifyContent: 'center', alignItems: 'center' },
  counter: { position: 'absolute', bottom: 40, alignSelf: 'center', color: '#fff', fontSize: 14, backgroundColor: 'rgba(0,0,0,0.5)', paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12 },
});
