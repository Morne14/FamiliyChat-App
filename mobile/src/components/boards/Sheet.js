import React, { useEffect, useState } from 'react';
import { Modal, View, Text, TouchableOpacity, TouchableWithoutFeedback, ScrollView, StyleSheet, KeyboardAvoidingView, Platform, Keyboard } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { useIsWide } from '../layout/Tablet';

// Bottom sheet used by every board dialog.
export default function Sheet({ visible, title, onClose, children, scroll = true, right, tall }) {
  const { colors } = useTheme();
  const wide = useIsWide();
  // Inside a Modal Android does not push content above the keyboard by itself, so lift the sheet by hand.
  const [kb, setKb] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const a = Keyboard.addListener('keyboardDidShow', e => setKb(e.endCoordinates?.height || 0));
    const b = Keyboard.addListener('keyboardDidHide', () => setKb(0));
    return () => { a.remove(); b.remove(); };
  }, []);
  return (
    <Modal visible={!!visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={{ flex: 1, justifyContent: 'flex-end', alignItems: 'center', paddingBottom: kb }}>
          <TouchableWithoutFeedback onPress={onClose}><View style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }]} /></TouchableWithoutFeedback>
          <View style={{ width: '100%', maxWidth: wide ? 640 : undefined, maxHeight: tall ? '92%' : '82%', backgroundColor: colors.background,
            borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 8, paddingBottom: 14 }}>
            <View style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border, marginBottom: 6 }} />
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 6 }}>
              <Text style={{ flex: 1, color: colors.text, fontSize: 20, fontWeight: '700' }} numberOfLines={1}>{title}</Text>
              {right}
              <TouchableOpacity onPress={onClose} accessibilityLabel="Close" hitSlop={10}><Ionicons name="close" size={26} color={colors.icon} /></TouchableOpacity>
            </View>
            {scroll ? <ScrollView keyboardShouldPersistTaps="handled" removeClippedSubviews={false} contentContainerStyle={{ padding: 18, paddingTop: 8 }}>{children}</ScrollView>
              : <View style={{ padding: 18, paddingTop: 8 }}>{children}</View>}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export const Chip = ({ label, on, onPress, colors, icon }) => (
  <TouchableOpacity onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
    style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 20,
      backgroundColor: on ? colors.primary : colors.surface, borderWidth: 1, borderColor: on ? colors.primary : colors.border }}>
    {icon ? <Ionicons name={icon} size={16} color={on ? '#fff' : colors.icon} /> : null}
    <Text style={{ color: on ? '#fff' : colors.text, fontWeight: '600' }}>{label}</Text>
  </TouchableOpacity>
);
export const Btn = ({ label, onPress, colors, icon, kind = 'primary', disabled, style }) => (
  <TouchableOpacity onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label}
    style={[{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 13, paddingHorizontal: 18, borderRadius: 14, opacity: disabled ? 0.5 : 1,
      backgroundColor: kind === 'primary' ? colors.primary : kind === 'danger' ? 'rgba(234,0,56,0.12)' : colors.surface }, style]}>
    {icon ? <Ionicons name={icon} size={18} color={kind === 'primary' ? '#fff' : kind === 'danger' ? colors.error : colors.text} /> : null}
    <Text style={{ fontWeight: '700', fontSize: 15, color: kind === 'primary' ? '#fff' : kind === 'danger' ? colors.error : colors.text }}>{label}</Text>
  </TouchableOpacity>
);
