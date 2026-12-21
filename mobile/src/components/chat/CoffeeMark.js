import React from 'react';
import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

// The morning mark: a steaming coffee cup on a warm rounded tile.
export default function CoffeeMark({ size = 46, tint = '#b7791f' }) {
  const g = size * 0.6;
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.3, backgroundColor: tint + '2e', alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={g} height={g} viewBox="0 0 28 28" fill="none">
        <Path d="M5 11h14v6a6 6 0 0 1-6 6h-2a6 6 0 0 1-6-6v-6z" fill={tint} opacity={0.2} />
        <Path d="M5 11h14v6a6 6 0 0 1-6 6h-2a6 6 0 0 1-6-6v-6z" stroke={tint} strokeWidth={1.8} strokeLinejoin="round" />
        <Path d="M19 12.5h1.5a3 3 0 0 1 0 6H19" stroke={tint} strokeWidth={1.8} strokeLinecap="round" />
        <Path d="M9 4.5c-1 1.2 1 2 0 3.2M13 4.5c-1 1.2 1 2 0 3.2" stroke={tint} strokeWidth={1.6} strokeLinecap="round" />
      </Svg>
    </View>
  );
}
