import React from 'react';
import { View, Text, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { create } from 'zustand';
import { useTheme } from '../../contexts/ThemeContext';

// Tablet support (phones are unchanged). The installed app is portrait-only, so "wide" means a 10–11" tablet held upright
// (about 800 dp). Wide screens get two panes in Chats, and every other screen is kept to a readable width.
export const WIDE_DP = 700;
export const useIsWide = () => useWindowDimensions().width >= WIDE_DP;

// which chat is open in the right-hand pane (tablet only)
export const useSplitChat = create((set) => ({ open: null, setOpen: (open) => set({ open }) }));

// Keep a screen to a comfortable width on a tablet, centred. On a phone it renders the screen as it is.
export function withMaxWidth(Screen, maxWidth = 820) {
  function Wrapped(props) {
    const wide = useIsWide();
    const { colors } = useTheme();
    if (!wide) return <Screen {...props} />;
    return (
      <View style={{ flex: 1, alignItems: 'center', backgroundColor: colors.background }}>
        <View style={{ flex: 1, width: '100%', maxWidth }}><Screen {...props} /></View>
      </View>
    );
  }
  Wrapped.displayName = `withMaxWidth(${Screen.displayName || Screen.name || 'Screen'})`;
  return Wrapped;
}

// right-hand pane before a chat is picked
export function NoChatPicked() {
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background, padding: 24 }}>
      <Ionicons name="chatbubbles-outline" size={56} color={colors.textTertiary} />
      <Text style={{ color: colors.textSecondary, marginTop: 12, fontSize: 16 }}>Pick a chat on the left</Text>
    </View>
  );
}
