import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Image, Alert, Modal, Pressable, TextInput, FlatList, ActivityIndicator, RefreshControl } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from '../../contexts/ThemeContext';
import { useSignedUrl } from '../../utils/media';
import { minutesLabel } from '../../utils/recipe';
import { mealWeek, mealSet, mealDelete, mealToGroceries, recipeList } from '../../api/cookbook.api';

// The family's week of meals: Monday–Sunday, dinner by default (+ breakfast / lunch when wanted).
// Tap an empty slot to pick a recipe (or write a note like "Takeaway"); tap a meal to open, change servings, move or remove it.
const SLOTS = [['breakfast', 'Breakfast'], ['lunch', 'Lunch'], ['dinner', 'Dinner']];
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dayName = (iso, today) => iso === today ? 'Today' : iso === addDays(today, 1) ? 'Tomorrow'
  : new Date(iso + 'T12:00:00Z').toLocaleDateString(undefined, { weekday: 'long', timeZone: 'UTC' });
const dateTxt = (iso) => new Date(iso + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });

function MealRow({ meal, s, colors, onPress }) {
  const uri = useSignedUrl(meal.photoUrl);
  return (
    <TouchableOpacity style={s.meal} onPress={onPress} activeOpacity={0.75}>
      {uri ? <Image source={{ uri }} style={s.mealImg} /> : (
        <View style={[s.mealImg, s.mealImgEmpty]}><Ionicons name={meal.recipeId ? 'restaurant-outline' : 'chatbox-ellipses-outline'} size={20} color={colors.textTertiary} /></View>
      )}
      <View style={{ flex: 1 }}>
        <Text style={s.mealTitle} numberOfLines={2}>{meal.title}</Text>
        <Text style={s.mealMeta} numberOfLines={1}>
          {[meal.slot !== 'dinner' && SLOTS.find(([k]) => k === meal.slot)[1], minutesLabel(meal.totalMin), meal.recipeId && meal.servings ? `serves ${+meal.servings}` : null].filter(Boolean).join(' · ')}
        </Text>
      </View>
      <Ionicons name="ellipsis-horizontal" size={18} color={colors.textTertiary} />
    </TouchableOpacity>
  );
}

export default function MealWeek({ navigation }) {
  const { colors } = useTheme();
  const s = styles(colors);
  const [from, setFrom] = useState(null);         // null = this week (server works out Monday in my time zone)
  const [week, setWeek] = useState(null);
  const [err, setErr] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [pick, setPick] = useState(null);         // { day, slot, meal? } → recipe picker
  const [act, setAct] = useState(null);           // meal → action sheet
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setWeek(await mealWeek(from, 7)); setErr(null); } catch (e) { setErr(e.message); }
  }, [from]);
  useEffect(() => { load(); }, [load]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const save = async (id, meal) => { try { await mealSet(id, meal); load(); } catch (e) { Alert.alert('Not saved', e.message); } };
  const shop = async () => {
    if (!week) return;
    const start = week.from < week.today ? week.today : week.from, end = addDays(week.from, 6);
    setBusy(true);
    try {
      const r = await mealToGroceries(start, end);
      Alert.alert('Added to Groceries', `${r.added} item${r.added === 1 ? '' : 's'} for ${r.meals} meal${r.meals === 1 ? '' : 's'}${r.alreadyThere ? ` · ${r.alreadyThere} already on the list` : ''}.`);
    } catch (e) { Alert.alert('Groceries', e.message); }
    setBusy(false);
  };

  if (!week) return <View style={s.center}>{err ? <Text style={s.err}>{err}</Text> : <ActivityIndicator color={colors.primary} />}</View>;
  const thisWeek = !from;
  const planned = week.days.reduce((n, d) => n + d.meals.filter((m) => m.recipeId).length, 0);
  return (
    <View style={{ flex: 1 }}>
      <View style={s.nav}>
        <TouchableOpacity onPress={() => setFrom(addDays(week.from, -7))} style={s.navBtn}><Ionicons name="chevron-back" size={22} color={colors.text} /></TouchableOpacity>
        <TouchableOpacity onPress={() => setFrom(null)} disabled={thisWeek}>
          <Text style={s.navTitle}>{thisWeek ? 'This week' : `${dateTxt(week.from)} – ${dateTxt(addDays(week.from, 6))}`}</Text>
          {!thisWeek && <Text style={s.navHint}>tap for this week</Text>}
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setFrom(addDays(week.from, 7))} style={s.navBtn}><Ionicons name="chevron-forward" size={22} color={colors.text} /></TouchableOpacity>
      </View>
      <ScrollView contentContainerStyle={{ padding: 12, paddingBottom: 110 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
        {week.days.map((d) => {
          const past = d.day < week.today;
          const hasDinner = d.meals.some((m) => m.slot === 'dinner');
          return (
            <View key={d.day} style={[s.day, d.day === week.today && s.dayToday, past && { opacity: 0.55 }]}>
              <View style={s.dayHead}>
                <Text style={s.dayName}>{dayName(d.day, week.today)}</Text>
                <Text style={s.dayDate}>{dateTxt(d.day)}</Text>
                <View style={{ flex: 1 }} />
                {week.canPlan && <TouchableOpacity onPress={() => setPick({ day: d.day, slot: 'pickSlot' })} hitSlop={10}>
                  <Ionicons name="add-circle-outline" size={22} color={colors.primary} /></TouchableOpacity>}
              </View>
              {d.meals.map((m) => <MealRow key={m.id} meal={m} s={s} colors={colors} onPress={() => setAct(m)} />)}
              {!hasDinner && week.canPlan && !past && (
                <TouchableOpacity style={s.empty} onPress={() => setPick({ day: d.day, slot: 'dinner' })}>
                  <Ionicons name="add" size={18} color={colors.textTertiary} /><Text style={s.emptyText}>Plan dinner</Text>
                </TouchableOpacity>
              )}
              {!d.meals.length && (!week.canPlan || past) && <Text style={s.none}>Nothing planned</Text>}
            </View>
          );
        })}
        <Text style={s.tip}>Tip: ask Jarvis “plan our dinners for next week” and he’ll fill the empty days from the cookbook.</Text>
      </ScrollView>
      {week.canPlan && planned > 0 && (
        <TouchableOpacity style={s.shop} onPress={shop} disabled={busy}>
          {busy ? <ActivityIndicator color="#fff" /> : <Ionicons name="cart-outline" size={20} color="#fff" />}
          <Text style={s.shopText}>Add {thisWeek ? 'the rest of the week' : 'this week'} to Groceries</Text>
        </TouchableOpacity>
      )}
      {pick && <Picker pick={pick} colors={colors} s={s} onClose={() => setPick(null)}
        onPick={async (meal) => { const p = pick; setPick(null); await save(p.meal?.id, meal); }} />}
      <Modal visible={!!act} transparent animationType="slide" onRequestClose={() => setAct(null)}>
        <Pressable style={s.backdrop} onPress={() => setAct(null)} />
        {act && <View style={s.sheet}>
          <Text style={s.sheetTitle} numberOfLines={2}>{act.title}</Text>
          <Text style={s.sheetSub}>{dayName(act.day, week.today)} · {SLOTS.find(([k]) => k === act.slot)[1]}{act.by ? ` · planned by ${act.by}` : ''}</Text>
          {act.recipeId && <Opt s={s} colors={colors} icon="book-outline" label="Open recipe" onPress={() => { const m = act; setAct(null); navigation.navigate('Recipe', { id: m.recipeId, title: m.title }); }} />}
          {week.canPlan && act.recipeId && (
            <View style={s.servRow}>
              <Ionicons name="people-outline" size={22} color={colors.primary} />
              <Text style={[s.optText, { flex: 1 }]}>Serves {+act.servings || '?'}</Text>
              {[-1, 1].map((k) => (
                <TouchableOpacity key={k} style={s.step} onPress={() => { const n = Math.max(1, (+act.servings || 1) + k); setAct({ ...act, servings: n }); save(act.id, { servings: n }); }}>
                  <Ionicons name={k < 0 ? 'remove' : 'add'} size={20} color={colors.text} />
                </TouchableOpacity>
              ))}
            </View>
          )}
          {week.canPlan && <Opt s={s} colors={colors} icon="swap-horizontal-outline" label="Change meal" onPress={() => { const m = act; setAct(null); setPick({ day: m.day, slot: m.slot, meal: m }); }} />}
          {week.canPlan && (
            <View style={s.servRow}>
              <Ionicons name="calendar-outline" size={22} color={colors.primary} />
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                {week.days.filter((d) => d.day !== act.day && d.day >= week.today).map((d) => (
                  <TouchableOpacity key={d.day} style={s.chip} onPress={() => { const m = act; setAct(null); save(m.id, { day: d.day }); }}>
                    <Text style={s.chipText}>{dayName(d.day, week.today).slice(0, d.day === week.today || d.day === addDays(week.today, 1) ? 9 : 3)}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          )}
          {week.canPlan && <Opt s={s} colors={colors} icon="trash-outline" label="Remove from plan" danger onPress={async () => {
            const m = act; setAct(null); try { await mealDelete(m.id); load(); } catch (e) { Alert.alert('Not removed', e.message); }
          }} />}
        </View>}
      </Modal>
    </View>
  );
}

const Opt = ({ s, colors, icon, label, onPress, danger }) => (
  <TouchableOpacity style={s.opt} onPress={onPress}>
    <Ionicons name={icon} size={22} color={danger ? colors.error : colors.primary} />
    <Text style={[s.optText, danger && { color: colors.error }]}>{label}</Text>
  </TouchableOpacity>
);

// pick a recipe from the cookbook, or type a note. pick.slot === 'pickSlot' lets them choose breakfast / lunch / dinner first.
function Picker({ pick, colors, s, onClose, onPick }) {
  const [slot, setSlot] = useState(pick.slot === 'pickSlot' ? 'dinner' : pick.slot);
  const [q, setQ] = useState('');
  const [list, setList] = useState(null);
  const [note, setNote] = useState('');
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => recipeList({ search: q.trim(), tag: null, favorites: false, before: null }).then((r) => live && setList(r.recipes || [])).catch(() => live && setList([])), q ? 250 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} />
      <View style={[s.sheet, { maxHeight: '80%' }]}>
        <Text style={s.sheetTitle}>{pick.meal ? 'Change meal' : 'What’s cooking?'}</Text>
        {pick.slot === 'pickSlot' && (
          <View style={{ flexDirection: 'row', gap: 6, marginBottom: 8 }}>
            {SLOTS.map(([k, l]) => <TouchableOpacity key={k} style={[s.chip, slot === k && s.chipOn]} onPress={() => setSlot(k)}>
              <Text style={[s.chipText, slot === k && { color: '#fff' }]}>{l}</Text></TouchableOpacity>)}
          </View>
        )}
        <View style={s.search}>
          <Ionicons name="search" size={18} color={colors.textTertiary} />
          <TextInput style={s.searchInput} value={q} onChangeText={setQ} placeholder="Search the cookbook" placeholderTextColor={colors.textTertiary} />
        </View>
        {!list ? <ActivityIndicator color={colors.primary} style={{ margin: 20 }} /> : (
          <FlatList data={list} keyExtractor={(r) => r.id} style={{ flexGrow: 0, maxHeight: 320 }} keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => (
              <TouchableOpacity style={s.pickRow} onPress={() => onPick({ day: pick.day, slot, recipeId: item.id, note: null })}>
                <Text style={s.optText} numberOfLines={1}>{item.title}</Text>
                <Text style={s.mealMeta}>{[minutesLabel(item.totalMin), item.rating ? `★ ${item.rating}` : null].filter(Boolean).join(' · ')}</Text>
              </TouchableOpacity>
            )}
            ListEmptyComponent={<Text style={s.none}>{q ? 'No recipe matches.' : 'The cookbook is empty. Add recipes in the Recipes tab.'}</Text>} />
        )}
        <Text style={[s.sheetSub, { marginTop: 10 }]}>Or just a note</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TextInput style={[s.search, s.searchInput, { flex: 1, paddingHorizontal: 12 }]} value={note} onChangeText={setNote} placeholder="Takeaway, leftovers, eating out…"
            placeholderTextColor={colors.textTertiary} maxLength={200} />
          <TouchableOpacity style={[s.noteBtn, !note.trim() && { opacity: 0.4 }]} disabled={!note.trim()}
            onPress={() => onPick({ day: pick.day, slot, note: note.trim(), recipeId: null })}><Text style={{ color: '#fff', fontWeight: '700' }}>Add</Text></TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = (c) => StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  err: { color: c.error, textAlign: 'center' },
  nav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8, paddingBottom: 4 },
  navBtn: { padding: 8 },
  navTitle: { color: c.text, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  navHint: { color: c.textTertiary, fontSize: 11, textAlign: 'center' },
  day: { backgroundColor: c.surface, borderRadius: 14, padding: 12, marginBottom: 10 },
  dayToday: { borderWidth: 2, borderColor: c.primary },
  dayHead: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginBottom: 6 },
  dayName: { color: c.text, fontSize: 16, fontWeight: '800' },
  dayDate: { color: c.textTertiary, fontSize: 13 },
  meal: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  mealImg: { width: 52, height: 52, borderRadius: 10, backgroundColor: c.surfaceAlt },
  mealImgEmpty: { alignItems: 'center', justifyContent: 'center' },
  mealTitle: { color: c.text, fontSize: 15, fontWeight: '700' },
  mealMeta: { color: c.textSecondary, fontSize: 12, marginTop: 2 },
  empty: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderStyle: 'dashed', borderColor: c.border, borderRadius: 10, padding: 12 },
  emptyText: { color: c.textTertiary, fontSize: 14, fontWeight: '600' },
  none: { color: c.textTertiary, fontSize: 13, paddingVertical: 6 },
  tip: { color: c.textTertiary, fontSize: 12, textAlign: 'center', marginTop: 6, paddingHorizontal: 20 },
  shop: { position: 'absolute', left: 16, right: 16, bottom: 20, backgroundColor: c.primary, borderRadius: 26, paddingVertical: 14,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, elevation: 5 },
  shopText: { color: '#fff', fontSize: 15, fontWeight: '800' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { backgroundColor: c.background, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 16, paddingBottom: 30 },
  sheetTitle: { color: c.text, fontSize: 18, fontWeight: '700' },
  sheetSub: { color: c.textSecondary, fontSize: 13, marginBottom: 8 },
  opt: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12 },
  optText: { color: c.text, fontSize: 16, fontWeight: '600' },
  servRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 8 },
  step: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: c.border, alignItems: 'center', justifyContent: 'center' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.surface, borderRadius: 12, paddingHorizontal: 12 },
  searchInput: { flex: 1, color: c.text, fontSize: 15, paddingVertical: 10 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, borderWidth: 1, borderColor: c.border },
  chipOn: { backgroundColor: c.primary, borderColor: c.primary },
  chipText: { color: c.text, fontSize: 13, fontWeight: '600' },
  pickRow: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
  noteBtn: { backgroundColor: c.primary, borderRadius: 12, paddingHorizontal: 16, justifyContent: 'center' },
});
