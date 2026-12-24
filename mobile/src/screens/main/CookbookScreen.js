import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, FlatList, TextInput, ActivityIndicator, ScrollView, Image, Alert, RefreshControl, Modal, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { useIsWide } from '../../components/layout/Tablet';
import { useTheme } from '../../contexts/ThemeContext';
import { useSignedUrl } from '../../utils/media';
import { logError } from '../../utils/logger';
import { recipeList } from '../../api/cookbook.api';
import { minutesLabel } from '../../utils/recipe';
import MealWeek from '../../components/cookbook/MealWeek';
import ShopWeek from '../../components/cookbook/ShopWeek';
import AsyncStorage from '@react-native-async-storage/async-storage';

// The family cookbook: everyone's recipes in one place. Search, tags, favourites; + to add from a link, photo, document, text or Jarvis.
function Thumb({ item, s, colors, onPress }) {
  const uri = useSignedUrl(item.photoUrl);
  return (
    <TouchableOpacity style={s.card} onPress={onPress} activeOpacity={0.8}>
      {uri ? <Image source={{ uri }} style={s.img} /> : (
        <View style={[s.img, s.imgEmpty]}><Ionicons name="restaurant-outline" size={34} color={colors.textTertiary} /></View>
      )}
      {item.favorite && <Ionicons name="heart" size={18} color="#e0245e" style={s.heart} />}
      {item.family && <View style={s.badge}><Text style={s.badgeText}>Family</Text></View>}
      <Text style={s.title} numberOfLines={2}>{item.title}</Text>
      <Text style={s.meta} numberOfLines={1}>
        {[item.by, minutesLabel(item.totalMin), item.rating ? `★ ${item.rating}` : null].filter(Boolean).join(' · ')}
      </Text>
    </TouchableOpacity>
  );
}

export default function CookbookScreen({ navigation }) {
  const { colors } = useTheme();
  const s = styles(colors);
  // tablets: 3 recipes per row instead of 2
  const cols = useIsWide() ? 3 : 2;
  s.card = [s.card, { maxWidth: cols === 3 ? '33.3%' : '50%' }];
  const [search, setSearch] = useState('');
  const [tag, setTag] = useState(null);
  const [fav, setFav] = useState(false);
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState('recipes');         // 'recipes' | 'week' (remembered)
  useEffect(() => { AsyncStorage.getItem('cookbook:tab').then((t) => t && setTab(t)).catch(() => {}); }, []);
  const switchTab = (t) => { setTab(t); AsyncStorage.setItem('cookbook:tab', t).catch(() => {}); };
  const req = useRef(0);

  const load = useCallback(async (before = null) => {
    const id = ++req.current;
    try {
      const r = await recipeList({ search: search.trim(), tag, favorites: fav, before });
      if (id !== req.current) return;
      setErr(null);
      setData((d) => (before && d ? { ...r, recipes: [...d.recipes, ...r.recipes] } : r));
    } catch (e) { logError('CookbookScreen', e); if (id === req.current) setErr(e.message || 'Could not load recipes'); }
  }, [search, tag, fav]);

  useEffect(() => { const t = setTimeout(() => load(), search ? 300 : 0); return () => clearTimeout(t); }, [load]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const [menu, setMenu] = useState(false);
  const go = (mode) => { setMenu(false); navigation.navigate('RecipeImport', { mode }); };
  const add = () => setMenu(true);
  const OPTIONS = [
    ['link-outline', 'Paste a link', 'Any recipe website, Instagram or Pinterest', () => go('link')],
    ['camera-outline', 'Photo of a card or book', 'Handwriting works too', () => go('photo')],
    ['document-text-outline', 'Upload a document', 'PDF, Word or text file', () => go('file')],
    ['create-outline', 'Type or paste it', 'Paste a caption, or write it out', () => go('text')],
    ['sparkles-outline', 'Ask Jarvis', 'Jarvis can write one and save it here', () => { setMenu(false);
      Alert.alert('Ask Jarvis', 'Message Jarvis something like:\n\n"Save a recipe for chicken curry for 4"\n"What can we make with chicken, rice and peppers?"'); }],
  ];

  const recipes = data?.recipes || [];
  return (
    <SafeAreaView style={s.root} edges={['top']}>
      <View style={s.header}>
        <Text style={s.headerTitle}>Cookbook</Text>
        <View style={s.seg}>
          {[['recipes', 'Recipes'], ['week', 'This week'], ['shop', 'Shop']].map(([k, l]) => (
            <TouchableOpacity key={k} style={[s.segBtn, tab === k && s.segOn]} onPress={() => switchTab(k)}>
              <Text style={[s.segText, tab === k && { color: '#fff' }]}>{l}{k === 'recipes' && data ? ` · ${data.total}` : ''}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>
      {tab === 'shop' ? <ShopWeek /> : tab === 'week' ? <MealWeek navigation={navigation} /> : <>
      <View style={{ paddingHorizontal: 12 }}>
        <View style={s.search}>
          <Ionicons name="search" size={18} color={colors.textTertiary} />
          <TextInput style={s.searchInput} value={search} onChangeText={setSearch} placeholder="Search recipes or ingredients"
            placeholderTextColor={colors.textTertiary} returnKeyType="search" />
          {!!search && <TouchableOpacity onPress={() => setSearch('')}><Ionicons name="close-circle" size={18} color={colors.textTertiary} /></TouchableOpacity>}
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
          <TouchableOpacity style={[s.chip, fav && s.chipOn]} onPress={() => setFav(!fav)}>
            <Text style={[s.chipText, fav && { color: '#fff' }]}>♥ Favourites</Text>
          </TouchableOpacity>
          {(data?.tags || []).map((t) => (
            <TouchableOpacity key={t} style={[s.chip, tag === t && s.chipOn]} onPress={() => setTag(tag === t ? null : t)}>
              <Text style={[s.chipText, tag === t && { color: '#fff' }]}>{t}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>
      {!data && !err ? <View style={s.center}><ActivityIndicator color={colors.primary} /></View> : (
        <FlatList
          key={'cols' + cols} data={recipes} numColumns={cols} keyExtractor={(r) => r.id}
          columnWrapperStyle={{ gap: 10 }} contentContainerStyle={{ padding: 12, gap: 10, paddingBottom: 90 }}
          renderItem={({ item }) => <Thumb item={item} s={s} colors={colors} onPress={() => navigation.navigate('Recipe', { id: item.id, title: item.title })} />}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
          onEndReached={() => data?.nextBefore && load(data.nextBefore)} onEndReachedThreshold={0.4}
          ListEmptyComponent={
            <View style={s.empty}>
              <Ionicons name="book-outline" size={46} color={colors.textTertiary} />
              <Text style={s.emptyTitle}>{err ? 'Could not load recipes' : search || tag || fav ? 'Nothing matches' : 'Your family cookbook is empty'}</Text>
              <Text style={s.emptyText}>{err || (search || tag || fav ? 'Try another word or clear the filters.'
                : 'Tap + to add a recipe from a website, Instagram, Pinterest, or a photo of Grandma’s card.')}</Text>
            </View>
          }
        />
      )}
      <Modal visible={menu} transparent animationType="slide" onRequestClose={() => setMenu(false)}>
        <Pressable style={s.backdrop} onPress={() => setMenu(false)} />
        <View style={s.sheet}>
          <Text style={s.sheetTitle}>Add a recipe</Text>
          {OPTIONS.map(([icon, label, hint, fn]) => (
            <TouchableOpacity key={label} style={s.opt} onPress={fn}>
              <Ionicons name={icon} size={24} color={colors.primary} />
              <View style={{ flex: 1 }}><Text style={s.optText}>{label}</Text><Text style={s.optHint}>{hint}</Text></View>
            </TouchableOpacity>
          ))}
        </View>
      </Modal>
      <TouchableOpacity style={s.fab} onPress={add} accessibilityLabel="Add a recipe">
        <Ionicons name="add" size={30} color="#fff" />
      </TouchableOpacity>
      </>}
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  root: { flex: 1, backgroundColor: c.background },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 10 },
  headerTitle: { color: c.text, fontSize: 22, fontWeight: '700' },
  count: { color: c.textTertiary, fontSize: 13 },
  seg: { flexDirection: 'row', backgroundColor: c.surface, borderRadius: 16, padding: 2 },
  segBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14 },
  segOn: { backgroundColor: c.primary },
  segText: { color: c.text, fontSize: 13, fontWeight: '700' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.surface, borderRadius: 12, paddingHorizontal: 12 },
  searchInput: { flex: 1, color: c.text, fontSize: 15, paddingVertical: 10 },
  chips: { gap: 6, paddingVertical: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, borderWidth: 1, borderColor: c.border },
  chipOn: { backgroundColor: c.primary, borderColor: c.primary },
  chipText: { color: c.text, fontSize: 13, fontWeight: '600' },
  card: { flex: 1, maxWidth: '50%', backgroundColor: c.surface, borderRadius: 14, overflow: 'hidden', paddingBottom: 8 },
  img: { width: '100%', aspectRatio: 1.2, backgroundColor: c.surfaceAlt },
  imgEmpty: { alignItems: 'center', justifyContent: 'center' },
  heart: { position: 'absolute', top: 8, right: 8 },
  badge: { position: 'absolute', top: 8, left: 8, backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2 },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  title: { color: c.text, fontSize: 15, fontWeight: '700', paddingHorizontal: 10, paddingTop: 8 },
  meta: { color: c.textSecondary, fontSize: 12, paddingHorizontal: 10, paddingTop: 2 },
  empty: { alignItems: 'center', padding: 40, gap: 8 },
  emptyTitle: { color: c.text, fontSize: 17, fontWeight: '700', textAlign: 'center' },
  emptyText: { color: c.textSecondary, fontSize: 14, textAlign: 'center', lineHeight: 20 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { backgroundColor: c.background, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 16, paddingBottom: 30 },
  sheetTitle: { color: c.text, fontSize: 18, fontWeight: '700', marginBottom: 8 },
  opt: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12 },
  optText: { color: c.text, fontSize: 16, fontWeight: '600' },
  optHint: { color: c.textSecondary, fontSize: 13 },
  fab: { position: 'absolute', right: 20, bottom: 24, width: 58, height: 58, borderRadius: 29, backgroundColor: c.primary,
    alignItems: 'center', justifyContent: 'center', elevation: 5 },
});
