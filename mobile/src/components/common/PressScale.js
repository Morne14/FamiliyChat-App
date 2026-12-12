import React, { useRef, useEffect } from 'react';
import { Animated, Pressable, Easing } from 'react-native';

// Press feedback (gentle spring scale) plus a short fade/slide-in on first render.
// Drop-in for TouchableOpacity: passes style, onPress, onLongPress and accessibility props through.
export default function PressScale({ style, children, scaleTo = 0.97, enter = true, delay = 0, ...rest }) {
  const scale = useRef(new Animated.Value(1)).current;
  const appear = useRef(new Animated.Value(enter ? 0 : 1)).current;

  useEffect(() => {
    if (!enter) return;
    Animated.timing(appear, { toValue: 1, duration: 260, delay, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [appear, enter, delay]);

  const to = (v) => Animated.spring(scale, { toValue: v, speed: 40, bounciness: 4, useNativeDriver: true }).start();

  return (
    <Pressable onPressIn={() => to(scaleTo)} onPressOut={() => to(1)} {...rest}>
      <Animated.View
        style={[style, { opacity: appear, transform: [{ scale }, { translateY: appear.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }] }]}
      >
        {children}
      </Animated.View>
    </Pressable>
  );
}
