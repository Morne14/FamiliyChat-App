import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator, Alert, RefreshControl, Modal, Pressable, TextInput, Share } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from '../../contexts/ThemeContext';
import { logError } from '../../utils/logger';
import { shopState, shopBuild, shopItem, shopApprove, shopStatus, shopDone, shopConfigSet, shopStapleSet, shopPantrySet } from '../../api/cookbook.api';

// Weekly shop: the list builds itself from the meal plan, staples and Groceries; a parent checks it and taps Approve. Nothing is ordered here.
const money = (c) => (c == null ? '—' : `$${(c / 100).toFixed(2)}`);
const toCents = (t) => { const n = parseFloat(String(t).replace(/[^0-9.]/g, '')); return Number.isFinite(n) ? Math.round(n * 100) : null; };
const AISLES = ['Produce', 'Meat & fish', 'Dairy & eggs', 'Bakery', 'Dry goods & cans', 'Frozen', 'Drinks', 'Household', 'Other'];

export default function ShopWeek() {
  const { colors } = useTheme();
  const s = styles(colors);
  const [st, setSt] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [price, setPrice] = useState(null);      // item being priced
  const [done, setDone] = useState(false);
  const [settings, setSettings] = useState(false);
  const [add, setAdd] = useState('');

  const load = useCallback(async () => {
    try { setSt(await shopState()); setErr(null); } catch (e) { logError('ShopWeek', e); setErr(e.message || 'Could not load'); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const run = st?.run;
  const act = async (fn) => {
    setBusy(true);
    try { const r = await fn(); if (r?.items || r?.run) { setSt((o) => ({ ...o, run: r.run || r })); } else await load(); }
    catch (e) { logError('ShopWeek', e); Alert.alert('Shopping', e.message || 'That did not work'); }
    setBusy(false);
  };
  const build = async () => {
    setBusy(true);
    try {
      const r = await shopBuild();
      await load();
      const bits = [`${r.run.count} items`, r.meals ? `${r.meals} planned meal${r.meals === 1 ? '' : 's'}` : 'no meals planned yet'];
      if (r.inPantry) bits.push(`${r.inPantry} left out (already in the pantry)`);
      Alert.alert('List ready', bits.join(' · '));
    } catch (e) { logError('ShopWeek', e); Alert.alert('Shopping', e.message || 'Could not build the list'); }
    setBusy(false);
  };
  const approve = () => {
    const go = (over) => act(() => shopApprove(run.id, over));
    if (run.over) Alert.alert('Over budget', `The estimate ${money(run.estCents)} is over your ${money(run.budgetCents)} budget. Approve anyway?`,
      [{ text: 'Not yet', style: 'cancel' }, { text: 'Approve anyway', onPress: () => go(true) }]);
    else Alert.alert('Approve this list?', `${run.count} items${run.unpriced ? ` (${run.unpriced} without a price)` : ''}. Approving does not order anything. You shop, then tap “I shopped”.`,
      [{ text: 'Cancel', style: 'cancel' }, { text: 'Approve', onPress: () => go(false) }]);
  };
  const share = () => {
    const items = run.items.filter((i) => !i.skip);
    const by = {};
    items.forEach((i) => { (by[i.aisle || 'Other'] = by[i.aisle || 'Other'] || []).push(i); });
    const txt = AISLES.filter((a) => by[a]).map((a) => `${a}\n${by[a].map((i) => `• ${i.name}${i.amount ? ` — ${i.amount}` : ''}`).join('\n')}`).join('\n\n');
    Share.share({ message: `Shopping list\n\n${txt}` }).catch(() => {});
  };

  if (!st) return <View style={s.center}>{err ? <Text style={s.err}>{err}</Text> : <ActivityIndicator color={colors.primary} />}</View>;
  const left = run ? Math.max(0, run.budgetCents - run.estCents) : st.config.budgetCents;
  const pct = run ? Math.min(1, run.estCents / Math.max(1, run.budgetCents)) : 0;
  const cheapest = run ? [...run.stores].filter((x) => x.totalCents != null && x.missing === 0).sort((a, b) => a.totalCents - b.totalCents)[0] : null;
  const locked = run && run.status !== 'draft';
  const grouped = {};
  (run?.items || []).forEach((i) => { (grouped[i.aisle || 'Other'] = grouped[i.aisle || 'Other'] || []).push(i); });

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ padding: 12, paddingBottom: 130 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
        <View style={s.card}>
          <View style={s.row}>
            <Text style={s.big}>{run ? money(run.estCents) : money(0)}</Text>
            <Text style={s.of}> of {money(st.config.budgetCents)} / week</Text>
            <View style={{ flex: 1 }} />
            <TouchableOpacity onPress={() => setSettings(true)} hitSlop={10}><Ionicons name="settings-outline" size={22} color={colors.textSecondary} /></TouchableOpacity>
          </View>
          <View style={s.bar}><View style={[s.fill, { width: `${pct * 100}%`, backgroundColor: run?.over ? '#d9534f' : colors.primary }]} /></View>
          <Text style={[s.hint, run?.over && { color: '#d9534f' }]}>
            {!run ? 'Build this week’s list to see the estimate.' : run.over ? `${money(run.estCents - run.budgetCents)} over budget` : `${money(left)} left`}
            {run && run.unpriced > 0 ? ` · ${run.unpriced} item${run.unpriced === 1 ? '' : 's'} without a price yet (tap a price to add one)` : ''}
          </Text>
          {run && run.stores.some((x) => x.totalCents != null) && (
            <View style={s.stores}>
              {run.stores.map((x) => (
                <View key={x.store} style={[s.store, cheapest?.store === x.store && s.storeBest]}>
                  <Text style={s.storeName}>{x.store}{cheapest?.store === x.store ? ' ✓' : ''}</Text>
                  <Text style={s.storeTotal}>{x.totalCents == null ? '—' : money(x.totalCents)}</Text>
                  {x.missing > 0 && x.totalCents != null && <Text style={s.storeMiss}>{x.missing} unpriced</Text>}
                </View>
              ))}
            </View>
          )}
          {run && <View style={[s.pill, { backgroundColor: run.status === 'approved' ? '#2e9d57' : run.status === 'ordered' ? '#3b7ddd' : colors.surfaceAlt }]}>
            <Text style={[s.pillText, run.status === 'draft' && { color: colors.text }]}>
              {{ draft: 'Draft — not approved', approved: `Approved${run.approvedBy ? ` by ${run.approvedBy}` : ''}`, ordered: `Shopped · ${money(run.actualCents)}${run.store ? ` at ${run.store}` : ''}`, skipped: 'Skipped this week' }[run.status]}
            </Text></View>}
        </View>

        {!run && (
          <TouchableOpacity style={s.primary} onPress={build} disabled={busy}>
            {busy ? <ActivityIndicator color="#fff" /> : <Ionicons name="sparkles-outline" size={20} color="#fff" />}
            <Text style={s.primaryText}>Build this week’s list</Text>
          </TouchableOpacity>
        )}
        {!run && <Text style={s.tip}>It uses the meals you planned, your staples and anything on the Groceries list, and leaves out what’s in the pantry. Or ask Jarvis: “do this week’s shop”.</Text>}

        {AISLES.filter((a) => grouped[a]).map((a) => (
          <View key={a} style={{ marginTop: 14 }}>
            <Text style={s.aisle}>{a}</Text>
            {grouped[a].map((i) => (
              <View key={i.id} style={[s.item, i.skip && { opacity: 0.45 }]}>
                <TouchableOpacity disabled={locked || busy} onPress={() => act(() => shopItem(run.id, i.id, { skip: !i.skip }))} hitSlop={8}>
                  <Ionicons name={i.skip ? 'square-outline' : 'checkbox'} size={24} color={i.skip ? colors.textTertiary : colors.primary} />
                </TouchableOpacity>
                <View style={{ flex: 1 }}>
                  <Text style={[s.itemName, i.skip && { textDecorationLine: 'line-through' }]}>{i.name}{i.amount ? <Text style={s.amount}>  {i.amount}</Text> : null}</Text>
                  {(i.recipes || i.source === 'staple' || i.source === 'manual') && (
                    <Text style={s.sub} numberOfLines={1}>{i.recipes ? `For ${i.recipes}` : i.source === 'staple' ? 'Staple' : i.source === 'manual' ? 'Added by hand' : ''}</Text>)}
                </View>
                <TouchableOpacity disabled={locked} onPress={() => setPrice({ item: i, text: i.priceCents != null ? (i.priceCents / 100).toFixed(2) : '', store: i.store || i.priceStore || st.config.stores[0] })}
                  style={s.priceBtn}>
                  <Text style={[s.priceText, i.priceCents == null && { color: colors.textTertiary }]}>{i.priceCents != null ? money(i.priceCents) : 'price'}</Text>
                  {i.priceStore ? <Text style={s.priceStore}>{i.priceStore}</Text> : null}
                </TouchableOpacity>
              </View>
            ))}
          </View>
        ))}

        {run && !locked && (
          <View style={s.addRow}>
            <TextInput style={s.addInput} value={add} onChangeText={setAdd} placeholder="Add something (e.g. oat milk)" placeholderTextColor={colors.textTertiary}
              returnKeyType="done" onSubmitEditing={() => { const n = add.trim(); if (n) { setAdd(''); act(() => shopItem(run.id, '', { name: n })); } }} />
            <TouchableOpacity onPress={() => { const n = add.trim(); if (n) { setAdd(''); act(() => shopItem(run.id, '', { name: n })); } }}>
              <Ionicons name="add-circle" size={32} color={colors.primary} /></TouchableOpacity>
          </View>
        )}
        {run && run.status === 'draft' && <TouchableOpacity onPress={build} style={s.link}><Text style={s.linkText}>Refresh from the meal plan</Text></TouchableOpacity>}
        {run && run.status !== 'ordered' && run.status !== 'skipped' && (
          <TouchableOpacity onPress={() => Alert.alert('Skip this week?', 'No shop this week.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Skip', onPress: () => act(() => shopStatus(run.id, 'skipped')) }])} style={s.link}>
            <Text style={s.linkText}>Skip this week</Text></TouchableOpacity>)}
        {run?.status === 'skipped' && <TouchableOpacity onPress={() => act(() => shopStatus(run.id, 'draft'))} style={s.link}><Text style={s.linkText}>Undo skip</Text></TouchableOpacity>}
        {st.history.length > 0 && (
          <View style={{ marginTop: 18 }}>
            <Text style={s.aisle}>Recent shops</Text>
            {st.history.map((h) => <Text key={h.weekStart} style={s.sub}>{h.weekStart} · {money(h.actualCents)}{h.store ? ` · ${h.store}` : ''}</Text>)}
          </View>
        )}
      </ScrollView>

      {run && run.status === 'draft' && run.count > 0 && (
        <TouchableOpacity style={s.bottom} onPress={approve} disabled={busy}>
          {busy ? <ActivityIndicator color="#fff" /> : <Ionicons name="checkmark-circle-outline" size={22} color="#fff" />}
          <Text style={s.primaryText}>Approve list · {money(run.estCents)}</Text>
        </TouchableOpacity>)}
      {run && run.status === 'approved' && (
        <View style={s.bottomRow}>
          <TouchableOpacity style={[s.bottomHalf, { backgroundColor: colors.surface }]} onPress={share}><Ionicons name="share-outline" size={20} color={colors.text} /><Text style={[s.primaryText, { color: colors.text }]}>Share list</Text></TouchableOpacity>
          <TouchableOpacity style={[s.bottomHalf, { backgroundColor: colors.surface }]} onPress={() => act(() => shopStatus(run.id, 'draft'))}><Text style={[s.primaryText, { color: colors.text }]}>Reopen</Text></TouchableOpacity>
          <TouchableOpacity style={[s.bottomHalf, { backgroundColor: colors.primary }]} onPress={() => setDone({ text: '', store: run.stores.find((x) => x.totalCents != null && x.missing === 0)?.store || st.config.stores[0] })}>
            <Text style={s.primaryText}>I shopped</Text></TouchableOpacity>
        </View>)}

      {price && (
        <Sheet s={s} onClose={() => setPrice(null)} title={price.item.name}>
          <Text style={s.label}>Price for what’s on the list ($)</Text>
          <TextInput style={s.input} value={price.text} onChangeText={(t) => setPrice({ ...price, text: t })} keyboardType="decimal-pad" placeholder="e.g. 12.99" placeholderTextColor={colors.textTertiary} autoFocus />
          <Text style={s.label}>Store</Text>
          <View style={s.chips}>{st.config.stores.map((x) => (
            <TouchableOpacity key={x} style={[s.chip, price.store === x && s.chipOn]} onPress={() => setPrice({ ...price, store: x })}>
              <Text style={[s.chipText, price.store === x && { color: '#fff' }]}>{x}</Text></TouchableOpacity>))}</View>
          <TouchableOpacity style={s.primary} onPress={() => { const c = toCents(price.text); if (c == null) return Alert.alert('Price', 'Type a price like 12.99'); const p = price; setPrice(null); act(() => shopItem(run.id, p.item.id, { priceCents: c, store: p.store })); }}>
            <Text style={s.primaryText}>Save price</Text></TouchableOpacity>
        </Sheet>)}
      {done && (
        <Sheet s={s} onClose={() => setDone(false)} title="I shopped">
          <Text style={s.label}>What did it come to? ($)</Text>
          <TextInput style={s.input} value={done.text} onChangeText={(t) => setDone({ ...done, text: t })} keyboardType="decimal-pad" placeholder="e.g. 187.34" placeholderTextColor={colors.textTertiary} autoFocus />
          <Text style={s.label}>Store</Text>
          <View style={s.chips}>{st.config.stores.map((x) => (
            <TouchableOpacity key={x} style={[s.chip, done.store === x && s.chipOn]} onPress={() => setDone({ ...done, store: x })}>
              <Text style={[s.chipText, done.store === x && { color: '#fff' }]}>{x}</Text></TouchableOpacity>))}</View>
          <TouchableOpacity style={s.primary} onPress={() => { const c = toCents(done.text); if (c == null) return Alert.alert('Total', 'Type the total like 187.34'); const d = done; setDone(false); act(() => shopDone(run.id, c, d.store)); }}>
            <Text style={s.primaryText}>Save · ticks the Groceries tasks</Text></TouchableOpacity>
        </Sheet>)}
      {settings && <SettingsSheet s={s} colors={colors} st={st} onClose={() => { setSettings(false); load(); }} />}
    </View>
  );
}

function Sheet({ s, title, onClose, children }) {
  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} />
      <View style={s.sheet}><Text style={s.sheetTitle}>{title}</Text>{children}</View>
    </Modal>
  );
}

function SettingsSheet({ s, colors, st, onClose }) {
  const [data, setData] = useState(st);
  const [budget, setBudget] = useState((st.config.budgetCents / 100).toString());
  const [stores, setStores] = useState(st.config.stores.join(', '));
  const [staple, setStaple] = useState('');
  const [pantry, setPantry] = useState('');
  const guard = async (fn) => { try { const r = await fn(); if (r?.config) setData(r); } catch (e) { Alert.alert('Shopping', e.message || 'That did not work'); } };
  const save = () => guard(() => shopConfigSet({ budgetCents: toCents(budget) ?? undefined, stores: stores.split(',').map((x) => x.trim()).filter(Boolean) }));
  return (
    <Modal animationType="slide" onRequestClose={() => { save().finally(onClose); }}>
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 50, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
          <Text style={s.sheetTitle}>Shop settings</Text>
          <Text style={s.label}>Weekly budget ($)</Text>
          <TextInput style={s.input} value={budget} onChangeText={setBudget} keyboardType="decimal-pad" onEndEditing={save} />
          <Text style={s.label}>Stores (comma separated)</Text>
          <TextInput style={s.input} value={stores} onChangeText={setStores} onEndEditing={save} autoCapitalize="words" />
          <Text style={s.label}>Staples (added every week unless in the pantry)</Text>
          <View style={s.chips}>{data.staples.map((x) => (
            <TouchableOpacity key={x.name} style={s.chip} onPress={() => guard(() => shopStapleSet(x.name, null, null, true))}><Text style={s.chipText}>{x.name}{x.amount ? ` · ${x.amount}` : ''}  ✕</Text></TouchableOpacity>))}</View>
          <View style={s.addRow}><TextInput style={s.addInput} value={staple} onChangeText={setStaple} placeholder="Add a staple (e.g. Milk — 2 L)" placeholderTextColor={colors.textTertiary}
            onSubmitEditing={() => { const [n, a] = staple.split(/\s[—-]\s/); if (n.trim()) { setStaple(''); guard(() => shopStapleSet(n, a)); } }} returnKeyType="done" /></View>
          <Text style={s.label}>In the pantry (left off the list)</Text>
          <View style={s.chips}>{data.pantry.map((x) => (
            <TouchableOpacity key={x} style={s.chip} onPress={() => guard(() => shopPantrySet(x, false))}><Text style={s.chipText}>{x}  ✕</Text></TouchableOpacity>))}</View>
          <View style={s.addRow}><TextInput style={s.addInput} value={pantry} onChangeText={setPantry} placeholder="We always have… (e.g. Olive oil)" placeholderTextColor={colors.textTertiary}
            onSubmitEditing={() => { if (pantry.trim()) { const p = pantry; setPantry(''); guard(() => shopPantrySet(p, true)); } }} returnKeyType="done" /></View>
          <TouchableOpacity style={[s.primary, { marginTop: 24 }]} onPress={() => { save().finally(onClose); }}><Text style={s.primaryText}>Done</Text></TouchableOpacity>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = (c) => StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 30 },
  err: { color: c.textSecondary, fontSize: 15, textAlign: 'center' },
  card: { backgroundColor: c.surface, borderRadius: 14, padding: 14 },
  row: { flexDirection: 'row', alignItems: 'baseline' },
  big: { color: c.text, fontSize: 28, fontWeight: '800' },
  of: { color: c.textSecondary, fontSize: 14 },
  bar: { height: 8, borderRadius: 4, backgroundColor: c.surfaceAlt, marginTop: 10, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  hint: { color: c.textSecondary, fontSize: 13, marginTop: 6 },
  stores: { flexDirection: 'row', gap: 8, marginTop: 10 },
  store: { flex: 1, borderRadius: 10, borderWidth: 1, borderColor: c.border, padding: 8, alignItems: 'center' },
  storeBest: { borderColor: '#2e9d57', backgroundColor: 'rgba(46,157,87,0.12)' },
  storeName: { color: c.textSecondary, fontSize: 12, fontWeight: '700' },
  storeTotal: { color: c.text, fontSize: 16, fontWeight: '800' },
  storeMiss: { color: c.textTertiary, fontSize: 11 },
  pill: { alignSelf: 'flex-start', borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4, marginTop: 10 },
  pillText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  primary: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: c.primary, borderRadius: 14, paddingVertical: 14, marginTop: 14 },
  primaryText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  tip: { color: c.textSecondary, fontSize: 13, lineHeight: 19, marginTop: 12, textAlign: 'center' },
  aisle: { color: c.textSecondary, fontSize: 12, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 4 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: c.surface, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 6 },
  itemName: { color: c.text, fontSize: 15, fontWeight: '600' },
  amount: { color: c.textSecondary, fontSize: 13, fontWeight: '400' },
  sub: { color: c.textTertiary, fontSize: 12, marginTop: 1 },
  priceBtn: { alignItems: 'flex-end', minWidth: 54 },
  priceText: { color: c.text, fontSize: 14, fontWeight: '700' },
  priceStore: { color: c.textTertiary, fontSize: 11 },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14 },
  addInput: { flex: 1, backgroundColor: c.surface, color: c.text, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 },
  link: { alignItems: 'center', paddingVertical: 12 },
  linkText: { color: c.primary, fontSize: 14, fontWeight: '600' },
  bottom: { position: 'absolute', left: 12, right: 12, bottom: 16, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: c.primary, borderRadius: 16, paddingVertical: 15, elevation: 5 },
  bottomRow: { position: 'absolute', left: 12, right: 12, bottom: 16, flexDirection: 'row', gap: 8 },
  bottomHalf: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', borderRadius: 16, paddingVertical: 15, elevation: 5 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { backgroundColor: c.background, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 16, paddingBottom: 30 },
  sheetTitle: { color: c.text, fontSize: 18, fontWeight: '700', marginBottom: 8 },
  label: { color: c.textSecondary, fontSize: 13, fontWeight: '600', marginTop: 12, marginBottom: 6 },
  input: { backgroundColor: c.surface, color: c.text, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, borderWidth: 1, borderColor: c.border },
  chipOn: { backgroundColor: c.primary, borderColor: c.primary },
  chipText: { color: c.text, fontSize: 13, fontWeight: '600' },
});
