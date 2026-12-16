import React, { useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, TextInput, Modal, ScrollView, Alert, KeyboardAvoidingView, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import PressScale from '../common/PressScale';
import { money, toCents, finSaveCategory, finSaveTxn, finDeleteTxn } from '../../api/finance.api';

// Budget tab 2.0: a monthly PLAN per category (the limit), grouped Needs / Wants / Savings / Other, planned vs spent vs left.
export const GROUPS = [
  { k: 'NEEDS', name: 'Needs', icon: '🏠', hint: 'Things you must pay' },
  { k: 'WANTS', name: 'Wants', icon: '🎈', hint: 'Nice to have' },
  { k: 'SAVINGS', name: 'Savings & debt', icon: '🐷', hint: 'Future you' },
  { k: 'OTHER', name: 'Other', icon: '📦', hint: 'Everything else' },
];
const NEEDS = /rent|mortgage|grocer|utilit|hydro|electric|water|heat|gas\b|insur|transport|fuel|petrol|phone|internet|medic|health|pharm|child|school|daycare|loan|tax|car\b|bus\b|transit/i;
const SAVE = /saving|invest|emergency|rrsp|tfsa|resp|retire|debt|credit card|pension/i;
const WANT = /dining|restaurant|eat|takeout|coffee|entertain|fun|shop|cloth|hobby|subscri|stream|travel|holiday|vacation|gift|personal|beauty|hair|pet|game|alcohol|treat/i;
export const suggestGroup = (name) => (SAVE.test(name) ? 'SAVINGS' : NEEDS.test(name) ? 'NEEDS' : WANT.test(name) ? 'WANTS' : 'OTHER');
export const groupOf = (c) => c.group || suggestGroup(c.name || '');

const GREEN = '#7BE0A8';
const EMOJIS = ['🛒', '🏠', '🚗', '💡', '📱', '🍽️', '☕', '🎬', '👕', '💊', '🎓', '👶', '🐶', '✈️', '🎁', '💇', '🏋️', '🛠️', '💰', '🐷', '📦', '🎮'];

// ---------------- Budget tab ----------------
export function BudgetTab({ s, colors, data, cur, budget, onOpen, onAdd, onChanged }) {
  const [showEmpty, setShowEmpty] = useState(false);
  const isOwner = budget.role === 'OWNER';
  const cats = data.categories.filter((c) => c.kind === 'EXPENSE' && !c.archived);
  const planned = cats.reduce((a, c) => a + (c.limitCents || 0), 0);
  const spent = cats.reduce((a, c) => a + c.spentCents, 0);
  const ungrouped = cats.filter((c) => !c.group);
  const unplanned = cats.filter((c) => !c.limitCents && c.spentCents > 0);
  const left = planned - cats.filter((c) => c.limitCents).reduce((a, c) => a + c.spentCents, 0);
  const incomePlan = data.incomeCents;
  const toAllocate = incomePlan > 0 ? incomePlan - planned : null;
  const [busy, setBusy] = useState(false);

  const applySuggested = async () => {
    setBusy(true);
    try {
      for (const c of ungrouped) await finSaveCategory(budget.id, { ...c, group: suggestGroup(c.name) });
      onChanged();
    } catch (e) { Alert.alert('Couldn’t save', e.message); } finally { setBusy(false); }
  };

  const sections = GROUPS.map((g) => {
    const list = cats.filter((c) => groupOf(c) === g.k).sort((a, b) => (b.spentCents - a.spentCents) || a.name.localeCompare(b.name));
    return { ...g, list, planned: list.reduce((a, c) => a + (c.limitCents || 0), 0), spent: list.reduce((a, c) => a + c.spentCents, 0) };
  }).map((g) => ({ ...g, shown: g.list.filter((c) => showEmpty || c.spentCents || c.limitCents) })).filter((g) => g.shown.length);

  return (
    <>
      <View style={[s.card, { padding: 16 }]}>
        <Text style={s.heroSmall}>Monthly plan</Text>
        {planned > 0 ? (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', marginTop: 2 }}>
              <Text style={[s.heroVal, { fontSize: 26 }, left < 0 && { color: colors.error }]}>{money(Math.abs(left), cur)}</Text>
              <Text style={[s.heroSmall, { marginLeft: 8 }]}>{left >= 0 ? 'left of your plan' : 'over your plan'}</Text>
            </View>
            <View style={s.flowTrack}><View style={[s.flowFill, { width: `${Math.min(100, (planned ? (spent / planned) * 100 : 0))}%`, backgroundColor: left < 0 ? colors.error : colors.primary }]} /></View>
            <View style={s.heroRow}>
              <View style={s.heroCell}><Text style={s.heroSmall}>Planned</Text><Text style={s.heroVal}>{money(planned, cur)}</Text></View>
              <View style={s.heroCell}><Text style={s.heroSmall}>Spent</Text><Text style={s.heroVal}>{money(spent, cur)}</Text></View>
              {toAllocate !== null && <View style={s.heroCell}><Text style={s.heroSmall}>{toAllocate >= 0 ? 'Unplanned income' : 'Plan > income'}</Text><Text style={[s.heroVal, toAllocate < 0 && { color: colors.error }]}>{money(Math.abs(toAllocate), cur)}</Text></View>}
            </View>
          </>
        ) : (
          <Text style={[s.muted, { textAlign: 'left', marginHorizontal: 0 }]}>Tap a category and set a monthly amount. Your plan, what is left and warnings all build from that.</Text>
        )}
        {unplanned.length > 0 && <Text style={s.warn}>{unplanned.length} categor{unplanned.length === 1 ? 'y has' : 'ies have'} spending but no plan: {unplanned.slice(0, 3).map((c) => c.name).join(', ')}{unplanned.length > 3 ? '…' : ''}</Text>}
      </View>

      {isOwner && ungrouped.length > 0 && (
        <TouchableOpacity style={[s.card, { marginTop: 10, padding: 14, flexDirection: 'row', alignItems: 'center' }]} onPress={applySuggested} disabled={busy}>
          <Text style={{ fontSize: 22, marginRight: 10 }}>🪄</Text>
          <View style={{ flex: 1 }}>
            <Text style={s.catName}>{busy ? 'Sorting…' : 'Sort my categories into groups'}</Text>
            <Text style={s.txnSub}>{ungrouped.length} not grouped yet. I’ll suggest Needs, Wants and Savings; you can change any of them.</Text>
          </View>
        </TouchableOpacity>
      )}

      {sections.map((g) => (
        <View key={g.k}>
          <View style={[s.monthRow, { marginTop: 18, alignItems: 'baseline' }]}>
            <Text style={[s.section, { margin: 0 }]}>{g.icon} {g.name}</Text>
            <Text style={s.txnSub}>{money(g.spent, cur)}{g.planned ? ` of ${money(g.planned, cur)}` : ''}</Text>
          </View>
          <View style={s.card}>
            {g.shown.map((c, i) => <CatRow key={c.id} s={s} colors={colors} c={c} i={i} cur={cur} onPress={() => onOpen(c)} />)}
          </View>
        </View>
      ))}

      {data.categories.some((c) => c.kind === 'INCOME' && !c.archived && c.spentCents > 0) && (
        <View>
          <View style={[s.monthRow, { marginTop: 18 }]}><Text style={[s.section, { margin: 0 }]}>💵 Income</Text><Text style={s.txnSub}>{money(data.incomeCents, cur)}</Text></View>
          <View style={s.card}>
            {data.categories.filter((c) => c.kind === 'INCOME' && !c.archived && c.spentCents > 0).map((c, i) => (
              <PressScale key={c.id} style={[s.crow, i > 0 && s.crowLine]} onPress={() => onOpen(c)}>
                <Text style={s.cemoji}>{c.emoji || '•'}</Text>
                <View style={{ flex: 1 }}><View style={s.catTop}><Text style={s.catName}>{c.name}</Text><Text style={[s.catAmt, { color: GREEN }]}>{money(c.spentCents, cur)}</Text></View></View>
              </PressScale>
            ))}
          </View>
        </View>
      )}

      {cats.some((c) => !c.spentCents && !c.limitCents) && (
        <TouchableOpacity style={{ alignItems: 'center', padding: 16 }} onPress={() => setShowEmpty(!showEmpty)}>
          <Text style={s.link}>{showEmpty ? 'Hide' : 'Show'} {cats.filter((c) => !c.spentCents && !c.limitCents).length} unused categories</Text>
        </TouchableOpacity>
      )}
      {isOwner && (
        <TouchableOpacity style={[s.primaryBtn, { marginHorizontal: 16, backgroundColor: colors.surface }]} onPress={onAdd}>
          <Text style={[s.primaryBtnText, { color: colors.primary }]}>＋ Add a category</Text>
        </TouchableOpacity>
      )}
    </>
  );
}

function CatRow({ s, colors, c, i, cur, onPress }) {
  const planned = c.limitCents || 0;
  const pct = planned ? Math.min(c.spentCents / planned, 1) : 0;
  const over = planned && c.spentCents > planned;
  const left = planned - c.spentCents;
  return (
    <PressScale style={[s.crow, i > 0 && s.crowLine]} onPress={onPress} accessibilityLabel={`Category ${c.name}`}>
      <Text style={s.cemoji}>{c.emoji || '•'}</Text>
      <View style={{ flex: 1 }}>
        <View style={s.catTop}>
          <Text style={[s.catName, !c.spentCents && { color: colors.textTertiary }]} numberOfLines={1}>{c.name}</Text>
          <Text style={[s.catAmt, !c.spentCents && { color: colors.textTertiary, fontWeight: '400' }]}>{money(c.spentCents, cur)}{planned ? <Text style={s.catOf}> / {money(planned, cur)}</Text> : null}</Text>
        </View>
        {planned ? (
          <>
            <View style={s.barTrack}><View style={[s.barFill, { width: `${Math.max(pct * 100, c.spentCents ? 3 : 0)}%`, backgroundColor: over ? colors.error : pct > 0.85 ? colors.warning : colors.primary }]} /></View>
            <Text style={[s.txnSub, over && { color: colors.error }]}>{over ? `${money(-left, cur)} over` : `${money(left, cur)} left`}</Text>
          </>
        ) : c.spentCents ? <Text style={s.txnSub}>No plan yet · tap to set one</Text> : null}
      </View>
    </PressScale>
  );
}

// ---------------- add / edit a category ----------------
export function CategorySheet({ s, colors, budget, cat, onClose, onSaved }) {
  const isNew = !cat;
  const [name, setName] = useState(cat?.name || '');
  const [emoji, setEmoji] = useState(cat?.emoji || '🛒');
  const [kind, setKind] = useState(cat?.kind || 'EXPENSE');
  const [group, setGroup] = useState(cat ? groupOf(cat) : 'NEEDS');
  const [plan, setPlan] = useState(cat?.limitCents ? String(cat.limitCents / 100) : '');
  const [busy, setBusy] = useState(false);
  const save = async (archived = false) => {
    if (!name.trim()) return Alert.alert('Give it a name');
    setBusy(true);
    try {
      await finSaveCategory(budget.id, { id: cat?.id, name: name.trim(), emoji, kind, group: kind === 'EXPENSE' ? group : null, limitCents: kind === 'EXPENSE' && plan.trim() ? toCents(plan) : null, archived });
      onSaved();
    } catch (e) { setBusy(false); Alert.alert('Couldn’t save', e.message); }
  };
  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.sheetWrap}>
        <View style={s.sheet}>
          <Text style={s.sheetTitle}>{isNew ? 'New category' : 'Edit category'}</Text>
          <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 520 }}>
            {isNew && (
              <View style={[s.seg, { marginBottom: 6 }]}>
                {['EXPENSE', 'INCOME'].map((k) => (
                  <TouchableOpacity key={k} style={[s.segBtn, kind === k && s.segOn]} onPress={() => setKind(k)}>
                    <Text style={[s.segText, kind === k && { color: colors.background }]}>{k === 'EXPENSE' ? 'Spending' : 'Income'}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
            <TextInput style={s.input} value={name} onChangeText={setName} placeholder="Name (e.g. Groceries)" placeholderTextColor={colors.textTertiary} maxLength={40} autoFocus={isNew} />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 50 }}>
              {EMOJIS.map((e) => (
                <TouchableOpacity key={e} onPress={() => setEmoji(e)} style={[s.chip, { paddingHorizontal: 10 }, emoji === e && s.chipOn]}><Text style={{ fontSize: 20 }}>{e}</Text></TouchableOpacity>
              ))}
            </ScrollView>
            {kind === 'EXPENSE' && (<>
              <Text style={[s.heroSmall, { marginTop: 12 }]}>Group</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 6 }}>
                {GROUPS.map((g) => (
                  <TouchableOpacity key={g.k} onPress={() => setGroup(g.k)} style={[s.chip, { marginBottom: 8 }, group === g.k && s.chipOn]}>
                    <Text style={[s.chipText, group === g.k && { color: colors.background }]}>{g.icon} {g.name}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={s.heroSmall}>Monthly plan</Text>
              <TextInput style={s.input} value={plan} onChangeText={setPlan} keyboardType="decimal-pad" placeholder="No plan (leave empty)" placeholderTextColor={colors.textTertiary} />
            </>)}
          </ScrollView>
          <TouchableOpacity style={[s.primaryBtn, busy && { opacity: 0.6 }]} disabled={busy} onPress={() => save(false)}><Text style={s.primaryBtnText}>{isNew ? 'Add category' : 'Save'}</Text></TouchableOpacity>
          {!isNew && (
            <TouchableOpacity onPress={() => Alert.alert(`Hide “${cat.name}”?`, 'Its past spending stays in your history. You can’t add new spending to it.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Hide', style: 'destructive', onPress: () => save(true) }])} style={{ padding: 12 }}>
              <Text style={{ color: colors.error, textAlign: 'center' }}>Hide this category</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity onPress={onClose} style={{ padding: 10 }}><Text style={s.muted}>Cancel</Text></TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ---------------- activity: by day, search, person filter ----------------
const dayLabel = (iso, now) => {
  const d = new Date(`${iso}T12:00:00`), t = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  const diff = Math.round((t - d) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
};
export function ActivityTab({ s, colors, data, cur, catById, now, onOpen, TxnRow }) {
  const [q, setQ] = useState('');
  const [person, setPerson] = useState(null);
  const [kind, setKind] = useState('ALL');
  const people = useMemo(() => [...new Set(data.transactions.map((t) => t.userName))], [data.transactions]);
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return data.transactions.filter((t) => (kind === 'ALL' || t.kind === kind) && (!person || t.userName === person)
      && (!needle || `${t.note || ''} ${catById[t.categoryId]?.name || ''} ${t.userName} ${t.amountCents / 100}`.toLowerCase().includes(needle)));
  }, [data.transactions, q, person, kind, catById]);
  const days = useMemo(() => {
    const m = new Map();
    for (const t of rows) { if (!m.has(t.occurredOn)) m.set(t.occurredOn, []); m.get(t.occurredOn).push(t); }
    return [...m.entries()];
  }, [rows]);
  if (data.transactions.length === 0) return <Text style={s.muted}>Nothing yet this month. Tap + to add your first.</Text>;
  return (
    <>
      <View style={{ marginHorizontal: 16, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderRadius: 16, paddingHorizontal: 12 }}>
        <Ionicons name="search" size={18} color={colors.textTertiary} />
        <TextInput style={{ flex: 1, color: colors.text, paddingVertical: 10, paddingHorizontal: 8, fontSize: 15 }} value={q} onChangeText={setQ} placeholder="Search notes, categories, people" placeholderTextColor={colors.textTertiary} />
        {!!q && <TouchableOpacity onPress={() => setQ('')}><Ionicons name="close-circle" size={18} color={colors.textTertiary} /></TouchableOpacity>}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 48, marginTop: 8, paddingLeft: 16 }}>
        {[['ALL', 'All'], ['EXPENSE', 'Spending'], ['INCOME', 'Income']].map(([k, n]) => (
          <TouchableOpacity key={k} onPress={() => setKind(k)} style={[s.chip, kind === k && s.chipOn]}><Text style={[s.chipText, kind === k && { color: colors.background }]}>{n}</Text></TouchableOpacity>
        ))}
        {people.length > 1 && people.map((p) => (
          <TouchableOpacity key={p} onPress={() => setPerson(person === p ? null : p)} style={[s.chip, person === p && s.chipOn]}><Text style={[s.chipText, person === p && { color: colors.background }]}>{p}</Text></TouchableOpacity>
        ))}
      </ScrollView>
      {rows.length === 0 && <Text style={s.muted}>Nothing matches.</Text>}
      {days.map(([iso, list]) => {
        const net = list.reduce((a, t) => a + (t.kind === 'INCOME' ? t.amountCents : -t.amountCents), 0);
        return (
          <View key={iso}>
            <View style={[s.monthRow, { marginTop: 14 }]}>
              <Text style={[s.section, { margin: 0 }]}>{dayLabel(iso, now)}</Text>
              <Text style={s.txnSub}>{net >= 0 ? '+' : '−'}{money(Math.abs(net), cur)}</Text>
            </View>
            <View style={s.card}>{list.map((t, i) => <View key={t.id} style={i > 0 && s.crowLine}><TxnRow t={t} cat={catById[t.categoryId]} cur={cur} s={s} onPress={() => onOpen(t)} /></View>)}</View>
          </View>
        );
      })}
      {data.transactions.length >= 500 && <Text style={s.muted}>Showing the latest 500 this month.</Text>}
    </>
  );
}

// ---------------- add / edit a transaction: keypad, quick dates, repeat-recent ----------------
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'];

// A month grid to pick any date (works in the current app build: no native date picker needed). Sunday first.
const CAL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function CalendarPick({ colors, value, onPick }) {
  const [view, setView] = useState({ y: value.getFullYear(), m: value.getMonth() });
  const first = new Date(view.y, view.m, 1).getDay();
  const count = new Date(view.y, view.m + 1, 0).getDate();
  const cells = [...Array(first).fill(null), ...Array.from({ length: count }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const shift = (n) => setView((v) => { const d = new Date(v.y, v.m + n, 1); return { y: d.getFullYear(), m: d.getMonth() }; });
  const now = new Date();
  const same = (d, a) => d.getFullYear() === view.y && d.getMonth() === view.m && d.getDate() === a;
  return (
    <View style={{ marginVertical: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <TouchableOpacity onPress={() => shift(-1)} style={{ padding: 8 }} accessibilityLabel="Previous month"><Ionicons name="chevron-back" size={20} color={colors.text} /></TouchableOpacity>
        <Text style={{ color: colors.text, fontWeight: '600', fontSize: 15 }}>{CAL_MONTHS[view.m]} {view.y}</Text>
        <TouchableOpacity onPress={() => shift(1)} style={{ padding: 8 }} accessibilityLabel="Next month"><Ionicons name="chevron-forward" size={20} color={colors.text} /></TouchableOpacity>
      </View>
      <View style={{ flexDirection: 'row' }}>
        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <Text key={i} style={{ width: '14.285%', textAlign: 'center', color: colors.textTertiary, fontSize: 12, paddingBottom: 4 }}>{d}</Text>)}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {cells.map((a, i) => {
          const picked = a && same(value, a);
          const isToday = a && same(now, a);
          return (
            <View key={i} style={{ width: '14.285%', alignItems: 'center', paddingVertical: 2 }}>
              {a ? (
                <TouchableOpacity onPress={() => onPick(new Date(view.y, view.m, a, 12))} accessibilityLabel={`${CAL_MONTHS[view.m]} ${a}`}
                  style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: picked ? colors.primary : 'transparent', borderWidth: isToday && !picked ? 1 : 0, borderColor: colors.primary }}>
                  <Text style={{ color: picked ? colors.background : colors.text, fontSize: 15 }}>{a}</Text>
                </TouchableOpacity>
              ) : <View style={{ width: 36, height: 36 }} />}
            </View>
          );
        })}
      </View>
    </View>
  );
}
export function AddSheet({ s, colors, budget, data, initial, onClose, onSaved, cur }) {
  const t = initial.txn;
  const [kind, setKind] = useState(t?.kind || 'EXPENSE');
  const [amount, setAmount] = useState(t ? String(t.amountCents / 100) : '');
  const [note, setNote] = useState(t?.note || '');
  const [categoryId, setCategoryId] = useState(t?.categoryId || initial.categoryId || null);
  const [day, setDay] = useState(t ? new Date(`${t.occurredOn}T12:00:00`) : new Date());
  const [busy, setBusy] = useState(false);
  const [typing, setTyping] = useState(false);
  const [picking, setPicking] = useState(false);
  const cats = data.categories.filter((c) => c.kind === kind && !c.archived);
  const cents = toCents(amount);
  const catById = Object.fromEntries(data.categories.map((c) => [c.id, c]));

  // recent distinct spends: one tap fills amount, category and note
  const recent = useMemo(() => {
    if (t) return [];
    const seen = new Set(), out = [];
    for (const x of data.transactions) {
      const key = `${x.kind}|${x.categoryId}|${x.note || ''}|${x.amountCents}`;
      if (x.kind !== kind || seen.has(key) || !catById[x.categoryId] || catById[x.categoryId].archived) continue;
      seen.add(key); out.push(x); if (out.length >= 6) break;
    }
    return out;
  }, [data.transactions, kind, t]);

  const press = (k) => setAmount((a) => {
    if (k === '⌫') return a.slice(0, -1);
    if (k === '.') return a.includes('.') ? a : (a || '0') + '.';
    if (a.includes('.') && a.split('.')[1].length >= 2) return a;
    if (a.replace('.', '').length >= 9) return a;
    return a === '0' ? k : a + k;
  });
  const save = async () => {
    if (!cents) return Alert.alert('Enter an amount');
    setBusy(true);
    try { await finSaveTxn(budget.id, { id: t?.id, categoryId, kind, amountCents: cents, note: note.trim(), occurredOn: iso(day) }); onSaved(); }
    catch (e) { setBusy(false); Alert.alert('Couldn’t save', e.message); }
  };
  const del = () => Alert.alert('Delete this?', 'This can’t be undone.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => { try { await finDeleteTxn(budget.id, t.id); onSaved(); } catch (e) { Alert.alert('Couldn’t delete', e.message); } } },
  ]);
  const today = iso(new Date()), yest = iso(new Date(Date.now() - 86400000));
  const shiftDay = (n) => setDay((d) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; });
  const dIso = iso(day);

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.sheetWrap}>
        <View style={s.sheet}>
          <View style={s.seg}>
            {['EXPENSE', 'INCOME'].map((k) => (
              <TouchableOpacity key={k} style={[s.segBtn, kind === k && s.segOn]} onPress={() => { setKind(k); setCategoryId(null); }}>
                <Text style={[s.segText, kind === k && { color: colors.background }]}>{k === 'EXPENSE' ? 'Expense' : 'Income'}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={[s.amountInput, !amount && { color: colors.textTertiary }]} accessibilityLabel="Amount">{amount ? `$${amount}` : '$0'}</Text>

          {recent.length > 0 && !amount && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 44 }}>
              {recent.map((x) => (
                <TouchableOpacity key={x.id} style={s.chip} onPress={() => { setAmount(String(x.amountCents / 100)); setCategoryId(x.categoryId); setNote(x.note || ''); }}>
                  <Text style={s.chipText}>↻ {catById[x.categoryId]?.emoji} {x.note || catById[x.categoryId]?.name} · {money(x.amountCents, cur)}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          )}

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 }}>
            {cats.map((c) => (
              <TouchableOpacity key={c.id} style={[s.chip, { marginBottom: 8 }, categoryId === c.id && s.chipOn]} onPress={() => setCategoryId(c.id)}>
                <Text style={[s.chipText, categoryId === c.id && { color: colors.background }]}>{c.emoji} {c.name}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
            {[[today, 'Today'], [yest, 'Yesterday']].map(([v, n]) => (
              <TouchableOpacity key={n} style={[s.chip, dIso === v && s.chipOn]} onPress={() => setDay(new Date(`${v}T12:00:00`))}><Text style={[s.chipText, dIso === v && { color: colors.background }]}>{n}</Text></TouchableOpacity>
            ))}
            <TouchableOpacity onPress={() => shiftDay(-1)} style={s.iconBtn}><Ionicons name="chevron-back" size={18} color={colors.text} /></TouchableOpacity>
            <TouchableOpacity onPress={() => { setPicking((p) => !p); }} accessibilityLabel="Pick a date" style={{ flexDirection: 'row', alignItems: 'center', marginHorizontal: 6 }}>
              <Ionicons name="calendar-outline" size={16} color={colors.primary} />
              <Text style={[s.dayText, { marginLeft: 4, fontSize: 14, color: colors.primary }]}>{day.toLocaleDateString(undefined, day.getFullYear() === new Date().getFullYear() ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' })}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => shiftDay(1)} style={s.iconBtn}><Ionicons name="chevron-forward" size={18} color={colors.text} /></TouchableOpacity>
          </View>

          {picking && <CalendarPick colors={colors} value={day} onPick={(d) => { setDay(d); setPicking(false); }} />}

          <TextInput style={s.input} value={note} onChangeText={setNote} placeholder="Note (optional)" placeholderTextColor={colors.textTertiary} maxLength={300} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)} />

          {!typing && !picking && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {KEYS.map((k) => (
                <TouchableOpacity key={k} onPress={() => press(k)} onLongPress={() => k === '⌫' && setAmount('')} style={{ width: '33.33%', paddingVertical: 12, alignItems: 'center' }} accessibilityLabel={k === '⌫' ? 'Backspace' : `Key ${k}`}>
                  <Text style={{ color: colors.text, fontSize: 24, fontWeight: '500' }}>{k}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
          <TouchableOpacity style={[s.primaryBtn, busy && { opacity: 0.6 }]} disabled={busy} onPress={save}><Text style={s.primaryBtnText}>{t ? 'Save' : categoryId ? `Add ${catById[categoryId]?.name || ''}` : 'Add'}</Text></TouchableOpacity>
          {t && <TouchableOpacity onPress={del} style={{ padding: 10 }}><Text style={{ color: colors.error, textAlign: 'center' }}>Delete</Text></TouchableOpacity>}
          <TouchableOpacity onPress={onClose} style={{ padding: 8 }}><Text style={s.muted}>Cancel</Text></TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
