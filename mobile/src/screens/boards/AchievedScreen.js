import React, { useCallback, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, ActivityIndicator, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from '../../contexts/ThemeContext';
import { ItemView } from '../../components/boards/BoardItems';
import { boardAchieved } from '../../api/boards.api';

// Everything you've achieved, newest first, grouped by year.
export default function AchievedScreen({ navigation }) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const [list, setList] = useState(null);
  const cols = width >= 700 ? 3 : 2, cw = (Math.min(width, 1000) - 32 - 12 * (cols - 1)) / cols, ch = (cw * 250) / 300;
  useFocusEffect(useCallback(() => { boardAchieved().then(setList).catch(() => setList([])); }, []));
  const years = {};
  (list || []).forEach((g) => { const y = new Date(g.achievedAt).getFullYear(); (years[y] = years[y] || []).push(g); });
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top']}>
      <View style={{ flexDirection: 'row', alignItems: 'center', padding: 12, gap: 8 }}>
        <TouchableOpacity onPress={() => navigation.goBack()} accessibilityLabel="Back"><Ionicons name="chevron-back" size={28} color={colors.text} /></TouchableOpacity>
        <Text style={{ color: colors.text, fontFamily: 'InstrumentSerif', fontSize: 32 }}>Achieved</Text>
      </View>
      {!list ? <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} /> : (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
          {list.length === 0 && <Text style={{ color: colors.textSecondary, textAlign: 'center', marginTop: 60 }}>Nothing yet. Mark a goal achieved and it lands here. 🏆</Text>}
          {Object.keys(years).sort((a, b) => b - a).map((y) => (
            <View key={y} style={{ marginBottom: 18 }}>
              <Text style={{ color: colors.text, fontSize: 22, fontFamily: 'InstrumentSerif', marginBottom: 10 }}>{y} · {years[y].length}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                {years[y].map((g) => (
                  <TouchableOpacity key={g.id} onPress={() => navigation.navigate('Board', { id: g.boardId })} style={{ width: cw }} accessibilityLabel={`${g.data.title}, achieved`}>
                    <View style={{ width: cw, height: ch, overflow: 'visible' }}>
                      <View style={{ position: 'absolute', left: -(300 - cw) / 2, top: -(250 - ch) / 2, transform: [{ scale: cw / 300 }] }} pointerEvents="none">
                        <ItemView item={{ ...g, w: 300, h: 250 }} />
                      </View>
                    </View>
                    <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 6 }} numberOfLines={1}>{new Date(g.achievedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} · {g.board}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          ))}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
