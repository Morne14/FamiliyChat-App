import React, { useCallback, useMemo, useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ScrollView, Modal, TextInput, Alert, RefreshControl, KeyboardAvoidingView, Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../contexts/ThemeContext';
import { serif } from '../../theme/fonts';
import PressScale from '../../components/common/PressScale';
import {
  finListBudgets, finCreateBudget, finMonth, finSaveTxn, finDeleteTxn, finSaveCategory, finAddMember, finRemoveMember,
  finDeleteBudget, money, toCents,
} from '../../api/finance.api';
import { searchUsers } from '../../api/user.api';
import { finExtras, finTrend } from '../../api/finance.api';
import { InsightCards, TrendChart, Breakdown, BillsSection, GoalsSection, computeInsights } from '../../components/money/DashboardExtras';
import ImportSheet from '../../components/money/ImportSheet';
import { logError } from '../../utils/logger';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const GREEN = '#7BE0A8';
const TABS = [['overview', 'Overview'], ['spending', 'Spending'], ['plan', 'Bills & goals'], ['activity', 'Activity']];

export default function MoneyScreen() {
  const { colors } = useTheme();
  const s = styles(colors);
  const now = new Date();
  const [budgets, setBudgets] = useState(null);
  const [budgetId, setBudgetId] = useState(null);
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() + 1 });
  const [data, setData] = useState(null);
  const [extras, setExtras] = useState(null);
  const [trend, setTrend] = useState(null);
  const [showImport, setShowImport] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState(null);      // null | { txn?, categoryId? }
  const [catView, setCatView] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [newName, setNewName] = useState('');
  const [tab, setTab] = useState('overview');
  const [showEmpty, setShowEmpty] = useState(false);

  const budget = useMemo(() => (budgets || []).find((b) => b.id === budgetId) || (budgets || [])[0] || null, [budgets, budgetId]);
  const cur = budget?.currency || 'CAD';

  const loadBudgets = useCallback(async () => {
    try { const l = await finListBudgets(); setBudgets(l); setError(null); return l; }
    catch (e) { logError('MoneyScreen.loadBudgets', e); setError(e.message || 'Could not load'); return null; }
  }, []);
  const loadMonth = useCallback(async (b = budget, p = ym) => {
    if (!b) return;
    try {
      const [d, ex, tr] = await Promise.all([finMonth(b.id, p.y, p.m), finExtras(b.id), finTrend(b.id, p.y, 12, 12)]);
      setData(d); setExtras(ex); setTrend(tr); setError(null);
    }
    catch (e) { logError('MoneyScreen.loadMonth', e); setError(e.message || 'Could not load'); }
  }, [budget, ym]);

  const reloadAll = useCallback(async (p = ym) => {
    const l = await loadBudgets();
    const b = (l || []).find((x) => x.id === budgetId) || (l || [])[0];
    if (b) await loadMonth(b, p);
  }, [ym, budgetId, loadBudgets, loadMonth]);

  useFocusEffect(useCallback(() => { reloadAll(); }, [ym, budgetId]));
  const refresh = async () => { setRefreshing(true); await reloadAll(); setRefreshing(false); };
  const shiftMonth = (d) => { const t = new Date(ym.y, ym.m - 1 + d, 1); setData(null); setYm({ y: t.getFullYear(), m: t.getMonth() + 1 }); };

  const create = async () => {
    try {
      const b = await finCreateBudget(newName.trim() || 'Home');
      setNewName(''); setData(null); setBudgetId(b.id); await loadBudgets();
    } catch (e) { Alert.alert('Couldn’t create', e.message); }
  };

  // ---- first run: no budget yet
  if (budgets && budgets.length === 0) {
    return (
      <SafeAreaView style={s.root} edges={['top']}>
        <View style={s.header}><Text style={s.headerTitle}>Money</Text></View>
        <View style={s.empty}>
          <Text style={{ fontSize: 54 }}>🏡</Text>
          <Text style={s.emptyTitle}>Start your budget</Text>
          <Text style={s.emptySub}>One shared budget for your household. Add your wife next, and make a separate one for the homestead later.</Text>
          <TextInput style={s.input} value={newName} onChangeText={setNewName} placeholder="Name (e.g. Home)" placeholderTextColor={colors.textTertiary} />
          <TouchableOpacity style={s.primaryBtn} onPress={create}><Text style={s.primaryBtnText}>Create budget</Text></TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }
  if (!budget || !data) {
    return (
      <SafeAreaView style={s.root} edges={['top']}>
        <View style={s.header}><Text style={s.headerTitle}>Money</Text></View>
        <Text style={s.muted}>{error || 'Loading…'}</Text>
        {error && <TouchableOpacity style={[s.primaryBtn, { alignSelf: 'center' }]} onPress={refresh}><Text style={s.primaryBtnText}>Retry</Text></TouchableOpacity>}
      </SafeAreaView>
    );
  }

  const expenseCats = data.categories.filter((c) => c.kind === 'EXPENSE' && !c.archived);
  const incomeCats = data.categories.filter((c) => c.kind === 'INCOME' && !c.archived);
  const sorted = [...expenseCats].sort((a, b) => (b.spentCents - a.spentCents) || a.name.localeCompare(b.name));
  const emptyCats = sorted.filter((c) => !c.spentCents && !c.limitCents);
  const shownCats = showEmpty ? sorted : sorted.filter((c) => c.spentCents || c.limitCents);
  const budgeted = expenseCats.reduce((a, c) => a + (c.limitCents || 0), 0);
  const noIncome = data.incomeCents === 0;
  const left = noIncome ? data.expenseCents : data.incomeCents - data.expenseCents;
  const catById = Object.fromEntries(data.categories.map((c) => [c.id, c]));
  const daysInMonth = new Date(ym.y, ym.m, 0).getDate();
  const isThisMonth = ym.y === now.getFullYear() && ym.m === now.getMonth() + 1;
  const ins = computeInsights({ data, extras, ym, now, trend });
  const pace = isThisMonth && budgeted > 0 ? Math.round((data.expenseCents / Math.max(now.getDate(), 1)) * daysInMonth) : null;

  return (
    <SafeAreaView style={s.root} edges={['top']}>
      <View style={s.header}>
        <View style={{ flex: 1 }}>
          <Text style={s.headerTitle}>Money</Text>
        </View>
        <TouchableOpacity style={s.iconBtn} onPress={() => setShowSettings(true)} accessibilityLabel="Budget settings"><Ionicons name="people-outline" size={22} color={colors.text} /></TouchableOpacity>
      </View>

      {budgets.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 44, paddingLeft: 18 }}>
          {budgets.map((b) => (
            <TouchableOpacity key={b.id} onPress={() => { setData(null); setBudgetId(b.id); }} style={[s.chip, b.id === budget.id && s.chipOn]}>
              <Text style={[s.chipText, b.id === budget.id && { color: colors.background }]}>{b.name}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}

      <ScrollView contentContainerStyle={{ paddingBottom: 120 }} stickyHeaderIndices={[1]} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.primary} />}>
        {/* 0: month + hero (scrolls away) */}
        <View>
          <View style={s.monthPill}>
            <TouchableOpacity onPress={() => shiftMonth(-1)} style={s.pillBtn} accessibilityLabel="Previous month"><Ionicons name="chevron-back" size={20} color={colors.text} /></TouchableOpacity>
            <Text style={s.monthText}>{MONTHS[ym.m - 1]} {ym.y}</Text>
            <TouchableOpacity onPress={() => shiftMonth(1)} style={s.pillBtn} accessibilityLabel="Next month"><Ionicons name="chevron-forward" size={20} color={colors.text} /></TouchableOpacity>
          </View>

          <View style={s.hero}>
            <Text style={s.heroLabel}>{noIncome ? 'Spent this month' : left >= 0 ? 'Left this month' : 'Over this month'}</Text>
            <Text style={[s.heroNum, !noIncome && left < 0 && { color: colors.error }]}>{money(Math.abs(left), cur)}</Text>
            {!noIncome && (
              <View style={s.flowTrack}><View style={[s.flowFill, { width: `${Math.min(100, (data.expenseCents / data.incomeCents) * 100)}%`, backgroundColor: left < 0 ? colors.error : colors.primary }]} /></View>
            )}
            <View style={s.heroRow}>
              <View style={s.heroCell}><Text style={s.heroSmall}>In</Text><Text style={[s.heroVal, { color: GREEN }]}>{money(data.incomeCents, cur)}</Text></View>
              <View style={s.heroCell}><Text style={s.heroSmall}>Out</Text><Text style={s.heroVal}>{money(data.expenseCents, cur)}</Text></View>
              {budgeted > 0 && <View style={s.heroCell}><Text style={s.heroSmall}>Budgeted</Text><Text style={s.heroVal}>{money(budgeted, cur)}</Text></View>}
            </View>
            {pace !== null && pace > budgeted && (
              <Text style={s.warn}>⚠ At this pace you’ll spend about {money(pace, cur)}, {money(pace - budgeted, cur)} over budget.</Text>
            )}
          </View>
        </View>

        {/* 1: sticky tab bar */}
        <View style={{ backgroundColor: colors.background }}><View style={s.tabBar}>
          {TABS.map(([k, label]) => (
            <TouchableOpacity key={k} onPress={() => setTab(k)} style={[s.tabBtn, tab === k && s.tabOn]} accessibilityLabel={`${label} tab`}>
              <Text style={[s.tabText, tab === k && { color: colors.background }]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View></View>

        {tab === 'overview' && (<>
          <InsightCards ins={ins} cur={cur} />
          <Breakdown data={data} cur={cur} />
          <TrendChart trend={trend} cur={cur} year={ym.y} selectedMonth={ym.m} onSelect={(mo) => { setData(null); setYm({ y: ym.y, m: mo }); }} />
        </>)}

        {tab === 'spending' && (<>
          <View style={s.card}>
            {shownCats.map((c, i) => {
              const pct = c.limitCents ? Math.min(c.spentCents / c.limitCents, 1) : 0;
              const over = c.limitCents && c.spentCents > c.limitCents;
              return (
                <PressScale key={c.id} style={[s.crow, i > 0 && s.crowLine]} onPress={() => setCatView(c)} accessibilityLabel={`Category ${c.name}`}>
                  <Text style={s.cemoji}>{c.emoji || '•'}</Text>
                  <View style={{ flex: 1 }}>
                    <View style={s.catTop}>
                      <Text style={[s.catName, !c.spentCents && { color: colors.textTertiary }]} numberOfLines={1}>{c.name}</Text>
                      <Text style={[s.catAmt, !c.spentCents && { color: colors.textTertiary, fontWeight: '400' }]}>{money(c.spentCents, cur)}{c.limitCents ? <Text style={s.catOf}> / {money(c.limitCents, cur)}</Text> : null}</Text>
                    </View>
                    {c.limitCents ? (
                      <View style={s.barTrack}><View style={[s.barFill, { width: `${Math.max(pct * 100, c.spentCents ? 3 : 0)}%`, backgroundColor: over ? colors.error : pct > 0.85 ? colors.warning : colors.primary }]} /></View>
                    ) : (
                      <View style={s.barTrack}><View style={[s.barFill, { width: `${data.expenseCents ? Math.max((c.spentCents / data.expenseCents) * 100, c.spentCents ? 2 : 0) : 0}%`, backgroundColor: colors.primary, opacity: 0.55 }]} /></View>
                    )}
                  </View>
                </PressScale>
              );
            })}
            {emptyCats.length > 0 && (
              <TouchableOpacity style={[s.crow, s.crowLine, { justifyContent: 'center' }]} onPress={() => setShowEmpty(!showEmpty)}>
                <Text style={s.link}>{showEmpty ? 'Hide' : 'Show'} {emptyCats.length} unused categories</Text>
              </TouchableOpacity>
            )}
          </View>
          {incomeCats.some((c) => c.spentCents > 0) && (<>
            <Text style={s.section}>Income</Text>
            <View style={s.card}>
              {incomeCats.filter((c) => c.spentCents > 0).map((c, i) => (
                <PressScale key={c.id} style={[s.crow, i > 0 && s.crowLine]} onPress={() => setCatView(c)}>
                  <Text style={s.cemoji}>{c.emoji || '•'}</Text>
                  <View style={{ flex: 1 }}><View style={s.catTop}><Text style={s.catName}>{c.name}</Text><Text style={[s.catAmt, { color: GREEN }]}>{money(c.spentCents, cur)}</Text></View></View>
                </PressScale>
              ))}
            </View>
          </>)}
        </>)}

        {tab === 'plan' && (<>
          <BillsSection budget={budget} data={data} extras={extras} ym={ym} now={now} cur={cur} onChanged={() => loadMonth()} />
          <GoalsSection budget={budget} extras={extras} cur={cur} onChanged={() => loadMonth()} />
        </>)}

        {tab === 'activity' && (<>
          {data.transactions.length === 0 && <Text style={s.muted}>Nothing yet this month. Tap + to add your first.</Text>}
          <View style={data.transactions.length ? s.card : null}>
            {data.transactions.slice(0, 100).map((t, i) => <View key={t.id} style={i > 0 && s.crowLine}><TxnRow t={t} cat={catById[t.categoryId]} cur={cur} s={s} onPress={() => setAdding({ txn: t })} /></View>)}
          </View>
        </>)}
      </ScrollView>

      <TouchableOpacity style={s.fab} onPress={() => setAdding({})} accessibilityLabel="Add transaction"><Ionicons name="add" size={32} color={colors.background} /></TouchableOpacity>

      {adding && (
        <AddSheet s={s} colors={colors} budget={budget} data={data} initial={adding} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); loadMonth(); }} />
      )}

      <Modal visible={!!catView} animationType="slide" transparent onRequestClose={() => setCatView(null)}>
        <View style={s.sheetWrap}><View style={s.sheet}>
          {catView && (<>
            <Text style={s.sheetTitle}>{catView.emoji} {catView.name}</Text>
            <ScrollView style={{ maxHeight: 360 }}>
              {data.transactions.filter((t) => t.categoryId === catView.id).map((t) => <TxnRow key={t.id} t={t} cat={catView} cur={cur} s={s} onPress={() => { setCatView(null); setAdding({ txn: t }); }} />)}
              {data.transactions.filter((t) => t.categoryId === catView.id).length === 0 && <Text style={s.muted}>No transactions this month.</Text>}
            </ScrollView>
            {budget.role === 'OWNER' && <LimitEditor s={s} colors={colors} cat={catView} budget={budget} onSaved={() => { setCatView(null); loadMonth(); }} />}
            <TouchableOpacity style={s.primaryBtn} onPress={() => { const id = catView.id; setCatView(null); setAdding({ categoryId: id }); }}><Text style={s.primaryBtnText}>Add to {catView.name}</Text></TouchableOpacity>
            <TouchableOpacity onPress={() => setCatView(null)} style={{ padding: 14 }}><Text style={s.muted}>Close</Text></TouchableOpacity>
          </>)}
        </View></View>
      </Modal>

      {showSettings && (
        <SettingsSheet s={s} colors={colors} budget={budget} onClose={() => setShowSettings(false)} onChanged={refresh}
          onDeleted={() => { setShowSettings(false); setBudgetId(null); setData(null); loadBudgets(); }}
          onNew={create} newName={newName} setNewName={setNewName} onImport={() => { setShowSettings(false); setShowImport(true); }} />
      )}
      {showImport && <ImportSheet budget={budget} categories={data.categories} onClose={() => setShowImport(false)} onDone={() => { setShowImport(false); setData(null); reloadAll(); }} />}
    </SafeAreaView>
  );
}

function TxnRow({ t, cat, cur, s, onPress }) {
  const d = new Date(`${t.occurredOn}T12:00:00`);
  return (
    <PressScale style={s.txn} onPress={onPress}>
      <Text style={s.emoji}>{cat?.emoji || '•'}</Text>
      <View style={{ flex: 1 }}>
        <Text style={s.catName} numberOfLines={1}>{t.note || cat?.name || 'Uncategorised'}</Text>
        <Text style={s.txnSub}>{d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · {t.userName}</Text>
      </View>
      <Text style={[s.catAmt, t.kind === 'INCOME' && { color: GREEN }]}>{t.kind === 'INCOME' ? '+' : '−'}{money(t.amountCents, cur)}</Text>
    </PressScale>
  );
}

function AddSheet({ s, colors, budget, data, initial, onClose, onSaved }) {
  const t = initial.txn;
  const [kind, setKind] = useState(t?.kind || 'EXPENSE');
  const [amount, setAmount] = useState(t ? String(t.amountCents / 100) : '');
  const [note, setNote] = useState(t?.note || '');
  const [categoryId, setCategoryId] = useState(t?.categoryId || initial.categoryId || null);
  const [day, setDay] = useState(t ? new Date(`${t.occurredOn}T12:00:00`) : new Date());
  const [busy, setBusy] = useState(false);
  const cats = data.categories.filter((c) => c.kind === kind && !c.archived);
  const cents = toCents(amount);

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
  const shiftDay = (n) => setDay((d) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; });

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
          <TextInput style={s.amountInput} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="$0" placeholderTextColor={colors.textTertiary} autoFocus={!t} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 46, marginVertical: 8 }}>
            {cats.map((c) => (
              <TouchableOpacity key={c.id} style={[s.chip, categoryId === c.id && s.chipOn]} onPress={() => setCategoryId(c.id)}>
                <Text style={[s.chipText, categoryId === c.id && { color: colors.background }]}>{c.emoji} {c.name}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
          <TextInput style={s.input} value={note} onChangeText={setNote} placeholder="Note (optional)" placeholderTextColor={colors.textTertiary} maxLength={300} />
          <View style={s.dayRow}>
            <TouchableOpacity onPress={() => shiftDay(-1)} style={s.iconBtn}><Ionicons name="chevron-back" size={20} color={colors.text} /></TouchableOpacity>
            <Text style={s.dayText}>{day.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</Text>
            <TouchableOpacity onPress={() => shiftDay(1)} style={s.iconBtn}><Ionicons name="chevron-forward" size={20} color={colors.text} /></TouchableOpacity>
          </View>
          <TouchableOpacity style={[s.primaryBtn, busy && { opacity: 0.6 }]} disabled={busy} onPress={save}><Text style={s.primaryBtnText}>{t ? 'Save' : 'Add'}</Text></TouchableOpacity>
          {t && <TouchableOpacity onPress={del} style={{ padding: 12 }}><Text style={{ color: colors.error, textAlign: 'center' }}>Delete</Text></TouchableOpacity>}
          <TouchableOpacity onPress={onClose} style={{ padding: 10 }}><Text style={s.muted}>Cancel</Text></TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function LimitEditor({ s, colors, cat, budget, onSaved }) {
  const [v, setV] = useState(cat.limitCents ? String(cat.limitCents / 100) : '');
  const save = async () => {
    try { await finSaveCategory(budget.id, { ...cat, limitCents: v.trim() ? toCents(v) : null }); onSaved(); }
    catch (e) { Alert.alert('Couldn’t save', e.message); }
  };
  if (cat.kind !== 'EXPENSE') return null;
  return (
    <View style={s.limitRow}>
      <Text style={s.catName}>Monthly limit</Text>
      <TextInput style={[s.input, { flex: 1, marginHorizontal: 10, marginVertical: 0 }]} value={v} onChangeText={setV} keyboardType="decimal-pad" placeholder="none" placeholderTextColor={colors.textTertiary} />
      <TouchableOpacity onPress={save} style={s.smallBtn}><Text style={s.smallBtnText}>Set</Text></TouchableOpacity>
    </View>
  );
}

function SettingsSheet({ s, colors, budget, onClose, onChanged, onDeleted, onNew, newName, setNewName, onImport }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState([]);
  const isOwner = budget.role === 'OWNER';
  const search = async (text) => {
    setQ(text);
    if (text.trim().length < 2) return setFound([]);
    try { const r = await searchUsers(text.trim()); setFound((Array.isArray(r) ? r : []).filter((u) => !budget.members.some((m) => m.userId === u.id))); }
    catch (e) { logError('MoneyScreen.search', e); }
  };
  const add = async (u) => { try { await finAddMember(budget.id, u.id); setQ(''); setFound([]); onChanged(); } catch (e) { Alert.alert('Couldn’t add', e.message); } };
  const remove = (m) => Alert.alert(`Remove ${m.name}?`, 'They will no longer see this budget.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Remove', style: 'destructive', onPress: async () => { try { await finRemoveMember(budget.id, m.userId); onChanged(); } catch (e) { Alert.alert('Couldn’t remove', e.message); } } },
  ]);
  const del = () => Alert.alert(`Delete “${budget.name}”?`, 'All its transactions are deleted for everyone. This can’t be undone.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete forever', style: 'destructive', onPress: async () => { try { await finDeleteBudget(budget.id); onDeleted(); } catch (e) { Alert.alert('Couldn’t delete', e.message); } } },
  ]);
  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <View style={s.sheetWrap}><View style={s.sheet}>
        <Text style={s.sheetTitle}>{budget.name}</Text>
        <Text style={s.muted}>Only these people can see this budget.</Text>
        {budget.members.map((m) => (
          <View key={m.userId} style={s.memberRow}>
            <Text style={s.catName}>{m.name}{m.role === 'OWNER' ? '  · owner' : ''}</Text>
            {isOwner && m.role !== 'OWNER' && <TouchableOpacity onPress={() => remove(m)}><Text style={{ color: colors.error }}>Remove</Text></TouchableOpacity>}
          </View>
        ))}
        {isOwner && (<>
          <TouchableOpacity style={[s.primaryBtn, { marginTop: 14 }]} onPress={onImport}><Text style={s.primaryBtnText}>Import from spreadsheet (CSV)</Text></TouchableOpacity>
          <TextInput style={s.input} value={q} onChangeText={search} placeholder="Add someone by name…" placeholderTextColor={colors.textTertiary} autoCapitalize="none" />
          {found.map((u) => <TouchableOpacity key={u.id} style={s.memberRow} onPress={() => add(u)}><Text style={s.catName}>{u.name}</Text><Text style={{ color: colors.primary }}>Add</Text></TouchableOpacity>)}
          <View style={s.limitRow}>
            <TextInput style={[s.input, { flex: 1, marginVertical: 0 }]} value={newName} onChangeText={setNewName} placeholder="New budget (e.g. Homestead)" placeholderTextColor={colors.textTertiary} />
            <TouchableOpacity onPress={() => { onNew(); onClose(); }} style={[s.smallBtn, { marginLeft: 10 }]}><Text style={s.smallBtnText}>Create</Text></TouchableOpacity>
          </View>
          <TouchableOpacity onPress={del} style={{ padding: 12 }}><Text style={{ color: colors.error, textAlign: 'center' }}>Delete this budget</Text></TouchableOpacity>
        </>)}
        <TouchableOpacity onPress={onClose} style={{ padding: 10 }}><Text style={s.muted}>Close</Text></TouchableOpacity>
      </View></View>
    </Modal>
  );
}

const styles = (c) => StyleSheet.create({
  root: { flex: 1, backgroundColor: c.background },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, height: 84, paddingTop: 10 },
  headerTitle: { color: c.text, fontSize: 38, fontFamily: serif, letterSpacing: -0.6 },
  iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: c.surface },
  monthPill: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginHorizontal: 16, marginTop: 4 },
  pillBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: c.surface },
  flowTrack: { height: 8, borderRadius: 4, backgroundColor: c.surfaceAlt, marginTop: 10, overflow: 'hidden' },
  flowFill: { height: 8, borderRadius: 4 },
  tabBar: { flexDirection: 'row', backgroundColor: c.background, paddingHorizontal: 12, paddingVertical: 10 },
  tabBtn: { flex: 1, paddingVertical: 9, marginHorizontal: 3, borderRadius: 18, alignItems: 'center', backgroundColor: c.surface },
  tabOn: { backgroundColor: c.primary },
  tabText: { color: c.text, fontSize: 13, fontWeight: '600' },
  card: { marginHorizontal: 16, borderRadius: 20, backgroundColor: c.surface, overflow: 'hidden' },
  crow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, paddingHorizontal: 14 },
  crowLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
  cemoji: { fontSize: 20, width: 34, textAlign: 'center' },
  link: { color: c.primary, fontSize: 14 },
  monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, marginVertical: 6 },
  monthText: { color: c.text, fontSize: 17, fontWeight: '600' },
  hero: { marginHorizontal: 16, marginTop: 10, padding: 18, borderRadius: 24, backgroundColor: c.surface },
  heroLabel: { color: c.textSecondary, fontSize: 13 },
  heroNum: { color: c.primary, fontSize: 44, fontFamily: serif, letterSpacing: -1, marginVertical: 2 },
  heroRow: { flexDirection: 'row', marginTop: 10 },
  heroCell: { flex: 1 },
  heroSmall: { color: c.textTertiary, fontSize: 12 },
  heroVal: { color: c.text, fontSize: 16, fontWeight: '600', marginTop: 2 },
  warn: { color: c.warning, marginTop: 14, fontSize: 13 },
  section: { color: c.textSecondary, fontSize: 13, letterSpacing: 0.8, textTransform: 'uppercase', marginHorizontal: 18, marginTop: 24, marginBottom: 8 },
  catRow: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 16, marginBottom: 8, padding: 14, borderRadius: 16, backgroundColor: c.surface },
  emoji: { fontSize: 24, width: 40, textAlign: 'center' },
  catTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  catName: { color: c.text, fontSize: 16 },
  catAmt: { color: c.text, fontSize: 16, fontWeight: '600' },
  catOf: { color: c.textTertiary, fontSize: 13, fontWeight: '400' },
  barTrack: { height: 6, borderRadius: 3, backgroundColor: c.surfaceAlt, marginTop: 8, overflow: 'hidden' },
  barFill: { height: 6, borderRadius: 3 },
  txn: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 16, paddingVertical: 10, paddingHorizontal: 6 },
  txnSub: { color: c.textTertiary, fontSize: 12, marginTop: 2 },
  muted: { color: c.textTertiary, textAlign: 'center', marginVertical: 14, paddingHorizontal: 24 },
  fab: { position: 'absolute', right: 20, bottom: 24, width: 62, height: 62, borderRadius: 31, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center', elevation: 6 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  emptyTitle: { color: c.text, fontSize: 30, fontFamily: serif, marginTop: 10 },
  emptySub: { color: c.textSecondary, textAlign: 'center', marginVertical: 12, lineHeight: 21 },
  input: { backgroundColor: c.surfaceAlt, color: c.text, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, marginVertical: 8, alignSelf: 'stretch' },
  primaryBtn: { backgroundColor: c.primary, borderRadius: 26, paddingVertical: 14, paddingHorizontal: 28, alignItems: 'center', marginTop: 8, alignSelf: 'stretch' },
  primaryBtnText: { color: c.background, fontSize: 16, fontWeight: '700' },
  chip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 20, backgroundColor: c.surfaceAlt, marginRight: 8, alignSelf: 'center' },
  chipOn: { backgroundColor: c.primary },
  chipText: { color: c.text, fontSize: 14 },
  sheetWrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: { backgroundColor: c.background, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, paddingBottom: 28 },
  sheetTitle: { color: c.text, fontSize: 26, fontFamily: serif, marginBottom: 6 },
  seg: { flexDirection: 'row', backgroundColor: c.surfaceAlt, borderRadius: 22, padding: 4 },
  segBtn: { flex: 1, paddingVertical: 10, alignItems: 'center', borderRadius: 18 },
  segOn: { backgroundColor: c.primary },
  segText: { color: c.text, fontWeight: '600' },
  amountInput: { color: c.text, fontSize: 48, fontFamily: serif, textAlign: 'center', marginVertical: 8 },
  dayRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginVertical: 4 },
  dayText: { color: c.text, fontSize: 16 },
  limitRow: { flexDirection: 'row', alignItems: 'center', marginVertical: 10 },
  smallBtn: { backgroundColor: c.primary, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 10 },
  smallBtnText: { color: c.background, fontWeight: '700' },
  memberRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
});
