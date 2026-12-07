import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Modal, TextInput, Alert, ScrollView, KeyboardAvoidingView, Platform } from 'react-native';
import { useTheme } from '../../contexts/ThemeContext';
import { serif } from '../../theme/fonts';
import PressScale from '../common/PressScale';
import {
  money, toCents, finSaveRecurring, finDeleteRecurring, finPayRecurring, finSaveGoal, finGoalContribute, finDeleteGoal,
} from '../../api/finance.api';

const GREEN = '#7BE0A8';
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const PALETTE = ['#FFB86B', '#7BE0A8', '#8AB4FF', '#F28FAD', '#C9A7FF', '#F5D76E', '#6FD6D6', '#B0B7C3'];

// ---- the numbers behind "safe to spend" and the forecast ----------------------------------------------------------------
// base = what you plan to spend (sum of category limits, else this month's income). Upcoming bills are money already spoken for.
export function computeInsights({ data, extras, ym, now, trend }) {
  const isThisMonth = ym.y === now.getFullYear() && ym.m === now.getMonth() + 1;
  const monthKey = `${ym.y}-${String(ym.m).padStart(2, '0')}`;
  const daysInMonth = new Date(ym.y, ym.m, 0).getDate();
  const day = isThisMonth ? now.getDate() : daysInMonth;
  const daysLeft = isThisMonth ? daysInMonth - day + 1 : 0;
  const bills = (extras?.recurring || []).filter((r) => r.active && r.kind === 'EXPENSE');
  const unpaid = bills.filter((r) => r.paidMonth !== monthKey);
  const unpaidCents = unpaid.reduce((a, r) => a + r.amountCents, 0);
  const paidBillsCents = bills.filter((r) => r.paidMonth === monthKey).reduce((a, r) => a + r.amountCents, 0);
  const budgeted = data.categories.filter((c) => c.kind === 'EXPENSE' && !c.archived).reduce((a, c) => a + (c.limitCents || 0), 0);
  const base = budgeted > 0 ? budgeted : data.incomeCents;
  const spent = data.expenseCents;
  const variableSoFar = Math.max(spent - paidBillsCents, 0);
  // Forecast: with history, expect a typical month (avg of up to 3 earlier months that had spending), never less than what's already
  // spent + bills due. Imported/lumped data (everything on the 1st) makes day-of-month run-rate meaningless, so it is only the fallback.
  const earlier = ((trend && trend.months) || []).filter((m) => m.month < monthKey && m.expenseCents > 0).slice(-3);
  const typical = earlier.length ? Math.round(earlier.reduce((a, m) => a + m.expenseCents, 0) / earlier.length) : null;
  const runRate = Math.round(spent + unpaidCents + (variableSoFar / Math.max(day, 1)) * Math.max(daysLeft - 1, 0));
  const forecast = isThisMonth ? (typical !== null ? Math.max(spent + unpaidCents, typical) : runRate) : spent;
  const safePerDay = isThisMonth && base > 0 && daysLeft > 0 ? Math.round((base - spent - unpaidCents) / daysLeft) : null;
  return { isThisMonth, monthKey, daysLeft, unpaid, unpaidCents, base, budgeted, forecast, safePerDay };
}

export function InsightCards({ ins, cur }) {
  const { colors } = useTheme();
  const s = st(colors);
  if (!ins.isThisMonth || !ins.base) return null;
  const overForecast = ins.forecast > ins.base;
  return (
    <View style={s.row2}>
      <View style={s.card}>
        <Text style={s.cardLabel}>Safe to spend / day</Text>
        <Text style={[s.cardNum, ins.safePerDay < 0 && { color: colors.error }]}>{money(ins.safePerDay ?? 0, cur)}</Text>
        <Text style={s.cardSub}>{ins.daysLeft} days left{ins.unpaidCents ? ` · ${money(ins.unpaidCents, cur)} in bills still due` : ''}</Text>
      </View>
      <View style={s.card}>
        <Text style={s.cardLabel}>Month-end forecast</Text>
        <Text style={[s.cardNum, overForecast && { color: colors.warning }]}>{money(ins.forecast, cur)}</Text>
        <Text style={s.cardSub}>{overForecast ? `${money(ins.forecast - ins.base, cur)} over plan` : `${money(ins.base - ins.forecast, cur)} under plan`}</Text>
      </View>
    </View>
  );
}

// ---- the 12-month year view: income vs spending per month (Jan–Dec), annual totals, tap a month to open it ---------------------
export function TrendChart({ trend, cur, year, selectedMonth, onSelect }) {
  const { colors } = useTheme();
  const s = st(colors);
  const months = trend?.months || [];
  if (!months.some((m) => m.incomeCents || m.expenseCents)) return null;
  const max = Math.max(...months.map((m) => Math.max(m.incomeCents, m.expenseCents)), 1);
  const H = 110;
  const inc = months.reduce((a, m) => a + m.incomeCents, 0);
  const exp = months.reduce((a, m) => a + m.expenseCents, 0);
  const active = months.filter((m) => m.expenseCents);
  const avg = Math.round(exp / Math.max(active.length, 1));
  const saved = inc - exp;
  return (
    <View style={s.panel}>
      <View style={s.panelHead}><Text style={s.panelTitle}>{year} at a glance</Text><Text style={s.panelSub}>avg spend {money(avg, cur)}/mo</Text></View>
      <View style={s.chartRow}>
        {months.map((m) => {
          const mm = parseInt(m.month.slice(5), 10);
          const on = mm === selectedMonth;
          return (
            <TouchableOpacity key={m.month} style={[s.chartCol, on && s.chartOn]} onPress={() => onSelect && onSelect(mm)} activeOpacity={0.7}>
              <View style={[s.bars, { height: H }]}>
                <View style={[s.bar, { height: Math.max((m.incomeCents / max) * H, m.incomeCents ? 3 : 0), backgroundColor: GREEN }]} />
                <View style={[s.bar, { height: Math.max((m.expenseCents / max) * H, m.expenseCents ? 3 : 0), backgroundColor: colors.primary }]} />
              </View>
              <Text style={[s.chartLbl, on && { color: colors.primary, fontWeight: '700' }]}>{SHORT[mm - 1].slice(0, 1)}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      <View style={s.legend}>
        <View style={s.legendItem}><View style={[s.dot, { backgroundColor: GREEN }]} /><Text style={s.legendTxt}>Income</Text></View>
        <View style={s.legendItem}><View style={[s.dot, { backgroundColor: colors.primary }]} /><Text style={s.legendTxt}>Spending</Text></View>
      </View>
      <View style={s.yearRow}>
        <View style={s.yearCell}><Text style={s.cardLabel}>Income</Text><Text style={[s.yearNum, { color: GREEN }]}>{money(inc, cur)}</Text></View>
        <View style={s.yearCell}><Text style={s.cardLabel}>Spent</Text><Text style={s.yearNum}>{money(exp, cur)}</Text></View>
        <View style={s.yearCell}><Text style={s.cardLabel}>{saved >= 0 ? 'Left over' : 'Over'}</Text><Text style={[s.yearNum, saved < 0 && { color: colors.error }]}>{money(Math.abs(saved), cur)}</Text></View>
      </View>
      {inc > 0 && <Text style={s.cardSub}>You kept {Math.round((saved / inc) * 100)}% of what came in.</Text>}
    </View>
  );
}

// ---- where the money went this month: stacked bar + ranked legend -----------------------------------------------------
export function Breakdown({ data, cur }) {
  const { colors } = useTheme();
  const s = st(colors);
  const cats = data.categories.filter((c) => c.kind === 'EXPENSE' && c.spentCents > 0).sort((a, b) => b.spentCents - a.spentCents);
  const total = cats.reduce((a, c) => a + c.spentCents, 0);
  if (!total) return null;
  const top = cats.slice(0, 6);
  const rest = total - top.reduce((a, c) => a + c.spentCents, 0);
  const parts = [...top.map((c, i) => ({ name: `${c.emoji || ''} ${c.name}`.trim(), v: c.spentCents, color: PALETTE[i] })), ...(rest > 0 ? [{ name: 'Everything else', v: rest, color: PALETTE[7] }] : [])];
  return (
    <View style={s.panel}>
      <View style={s.panelHead}><Text style={s.panelTitle}>Where it went</Text><Text style={s.panelSub}>{money(total, cur)}</Text></View>
      <View style={s.stack}>{parts.map((p) => <View key={p.name} style={{ flex: p.v, backgroundColor: p.color }} />)}</View>
      {parts.map((p) => (
        <View key={p.name} style={s.brRow}>
          <View style={[s.dot, { backgroundColor: p.color }]} /><Text style={s.brName}>{p.name}</Text>
          <Text style={s.brPct}>{Math.round((p.v / total) * 100)}%</Text><Text style={s.brAmt}>{money(p.v, cur)}</Text>
        </View>
      ))}
    </View>
  );
}

// ---- recurring bills ---------------------------------------------------------------------------------------------------
export function BillsSection({ budget, data, extras, ym, now, cur, onChanged }) {
  const { colors } = useTheme();
  const s = st(colors);
  const [edit, setEdit] = useState(null);
  const monthKey = `${ym.y}-${String(ym.m).padStart(2, '0')}`;
  const isThisMonth = ym.y === now.getFullYear() && ym.m === now.getMonth() + 1;
  const list = (extras?.recurring || []).filter((r) => r.active);
  const pay = async (r) => { try { await finPayRecurring(budget.id, r.id, monthKey); onChanged(); } catch (e) { Alert.alert('Couldn’t mark paid', e.message); } };
  const status = (r) => {
    if (r.paidMonth === monthKey) return { t: 'Paid', c: GREEN };
    if (!isThisMonth) return { t: `Due the ${ord(r.dayOfMonth)}`, c: colors.textTertiary };
    const d = r.dayOfMonth - now.getDate();
    return d < 0 ? { t: `${-d}d overdue`, c: colors.error } : d === 0 ? { t: 'Due today', c: colors.warning } : { t: `Due in ${d}d`, c: colors.textSecondary };
  };
  return (
    <View>
      <View style={s.secRow}><Text style={s.sec}>Bills & recurring</Text><TouchableOpacity onPress={() => setEdit({})}><Text style={s.link}>+ Add</Text></TouchableOpacity></View>
      {list.length === 0 && <Text style={s.muted}>Add rent, subscriptions and regular income to see what’s still due this month.</Text>}
      {list.map((r) => {
        const st2 = status(r);
        return (
          <PressScale key={r.id} style={s.item} onPress={() => setEdit(r)}>
            <View style={{ flex: 1 }}>
              <Text style={s.itemName}>{r.name}</Text>
              <Text style={[s.itemSub, { color: st2.c }]}>{st2.t}</Text>
            </View>
            <Text style={[s.itemAmt, r.kind === 'INCOME' && { color: GREEN }]}>{r.kind === 'INCOME' ? '+' : ''}{money(r.amountCents, cur)}</Text>
            {r.paidMonth !== monthKey && isThisMonth && <TouchableOpacity style={s.payBtn} onPress={() => pay(r)}><Text style={s.payTxt}>{r.kind === 'INCOME' ? 'Received' : 'Paid'}</Text></TouchableOpacity>}
          </PressScale>
        );
      })}
      {edit && <BillSheet budget={budget} data={data} initial={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); onChanged(); }} />}
    </View>
  );
}
const ord = (n) => `${n}${[, 'st', 'nd', 'rd'][(n % 100 >> 3) ^ 1 && n % 10] || 'th'}`;

function BillSheet({ budget, data, initial, onClose, onSaved }) {
  const { colors } = useTheme();
  const s = st(colors);
  const [name, setName] = useState(initial.name || '');
  const [amount, setAmount] = useState(initial.amountCents ? String(initial.amountCents / 100) : '');
  const [day, setDay] = useState(String(initial.dayOfMonth || 1));
  const [kind, setKind] = useState(initial.kind || 'EXPENSE');
  const [categoryId, setCategoryId] = useState(initial.categoryId || null);
  const cats = data.categories.filter((c) => c.kind === kind && !c.archived);
  const save = async () => {
    const cents = toCents(amount); const d = parseInt(day, 10);
    if (!name.trim() || !cents) return Alert.alert('Add a name and an amount');
    if (!(d >= 1 && d <= 28)) return Alert.alert('Day of month', 'Pick a day from 1 to 28.');
    try { await finSaveRecurring(budget.id, { id: initial.id, name: name.trim(), kind, amountCents: cents, dayOfMonth: d, categoryId }); onSaved(); }
    catch (e) { Alert.alert('Couldn’t save', e.message); }
  };
  const del = () => Alert.alert('Delete this?', 'Past transactions stay.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: async () => { try { await finDeleteRecurring(budget.id, initial.id); onSaved(); } catch (e) { Alert.alert('Couldn’t delete', e.message); } } }]);
  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.wrap}>
        <View style={s.sheet}>
          <Text style={s.sheetTitle}>{initial.id ? 'Edit' : 'New'} recurring</Text>
          <View style={s.seg}>{['EXPENSE', 'INCOME'].map((k) => (
            <TouchableOpacity key={k} style={[s.segBtn, kind === k && s.segOn]} onPress={() => { setKind(k); setCategoryId(null); }}><Text style={[s.segTxt, kind === k && { color: colors.background }]}>{k === 'EXPENSE' ? 'Bill' : 'Income'}</Text></TouchableOpacity>
          ))}</View>
          <TextInput style={s.input} value={name} onChangeText={setName} placeholder="Name (e.g. Rent, Netflix, Paycheque)" placeholderTextColor={colors.textTertiary} />
          <View style={{ flexDirection: 'row' }}>
            <TextInput style={[s.input, { flex: 1, marginRight: 10 }]} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="Amount" placeholderTextColor={colors.textTertiary} />
            <TextInput style={[s.input, { width: 110 }]} value={day} onChangeText={setDay} keyboardType="number-pad" placeholder="Day" placeholderTextColor={colors.textTertiary} maxLength={2} />
          </View>
          <Text style={s.hint}>Day of the month it’s due (1–28)</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 46, marginVertical: 6 }}>
            {cats.map((c) => (<TouchableOpacity key={c.id} style={[s.chip, categoryId === c.id && s.chipOn]} onPress={() => setCategoryId(c.id)}><Text style={[s.chipTxt, categoryId === c.id && { color: colors.background }]}>{c.emoji} {c.name}</Text></TouchableOpacity>))}
          </ScrollView>
          <TouchableOpacity style={s.primary} onPress={save}><Text style={s.primaryTxt}>Save</Text></TouchableOpacity>
          {!!initial.id && <TouchableOpacity onPress={del} style={{ padding: 12 }}><Text style={{ color: colors.error, textAlign: 'center' }}>Delete</Text></TouchableOpacity>}
          <TouchableOpacity onPress={onClose} style={{ padding: 10 }}><Text style={s.muted}>Cancel</Text></TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ---- savings goals -----------------------------------------------------------------------------------------------------
export function GoalsSection({ budget, extras, cur, onChanged }) {
  const { colors } = useTheme();
  const s = st(colors);
  const [edit, setEdit] = useState(null);
  const goals = extras?.goals || [];
  return (
    <View>
      <View style={s.secRow}><Text style={s.sec}>Savings goals</Text><TouchableOpacity onPress={() => setEdit({})}><Text style={s.link}>+ Add</Text></TouchableOpacity></View>
      {goals.length === 0 && <Text style={s.muted}>Saving for a truck, a holiday or an emergency fund? Add a goal and track it here.</Text>}
      {goals.map((g) => {
        const pct = Math.min(g.savedCents / g.targetCents, 1);
        let need = null;
        if (g.targetDate && g.savedCents < g.targetCents) {
          const t = new Date(`${g.targetDate}T12:00:00`); const n = new Date();
          const months = Math.max((t.getFullYear() - n.getFullYear()) * 12 + (t.getMonth() - n.getMonth()), 1);
          need = Math.ceil((g.targetCents - g.savedCents) / months);
        }
        return (
          <PressScale key={g.id} style={s.goal} onPress={() => setEdit(g)}>
            <View style={s.goalTop}><Text style={s.itemName}>{g.emoji || '🎯'} {g.name}</Text><Text style={s.itemAmt}>{Math.round(pct * 100)}%</Text></View>
            <View style={s.track}><View style={[s.fill, { width: `${Math.max(pct * 100, g.savedCents ? 2 : 0)}%`, backgroundColor: pct >= 1 ? GREEN : colors.primary }]} /></View>
            <Text style={s.itemSub}>{money(g.savedCents, cur)} of {money(g.targetCents, cur)}{need ? ` · save ${money(need, cur)}/mo to hit it` : ''}</Text>
          </PressScale>
        );
      })}
      {edit && <GoalSheet budget={budget} initial={edit} cur={cur} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); onChanged(); }} />}
    </View>
  );
}

function GoalSheet({ budget, initial, cur, onClose, onSaved }) {
  const { colors } = useTheme();
  const s = st(colors);
  const [name, setName] = useState(initial.name || '');
  const [emoji, setEmoji] = useState(initial.emoji || '');
  const [target, setTarget] = useState(initial.targetCents ? String(initial.targetCents / 100) : '');
  const [date, setDate] = useState(initial.targetDate || '');
  const [add, setAdd] = useState('');
  const save = async () => {
    const cents = toCents(target);
    if (!name.trim() || !cents) return Alert.alert('Add a name and a target amount');
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return Alert.alert('Target date', 'Use the format YYYY-MM-DD, or leave it empty.');
    try { await finSaveGoal(budget.id, { id: initial.id, name: name.trim(), emoji: emoji.trim(), targetCents: cents, targetDate: date || null }); onSaved(); }
    catch (e) { Alert.alert('Couldn’t save', e.message); }
  };
  const contribute = async (sign) => {
    const cents = toCents(add); if (!cents) return;
    try { await finGoalContribute(budget.id, initial.id, sign * cents); onSaved(); } catch (e) { Alert.alert('Couldn’t update', e.message); }
  };
  const del = () => Alert.alert('Delete this goal?', 'This can’t be undone.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: async () => { try { await finDeleteGoal(budget.id, initial.id); onSaved(); } catch (e) { Alert.alert('Couldn’t delete', e.message); } } }]);
  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.wrap}>
        <View style={s.sheet}>
          <Text style={s.sheetTitle}>{initial.id ? 'Edit goal' : 'New goal'}</Text>
          <View style={{ flexDirection: 'row' }}>
            <TextInput style={[s.input, { width: 70, marginRight: 10, textAlign: 'center' }]} value={emoji} onChangeText={setEmoji} placeholder="🎯" placeholderTextColor={colors.textTertiary} maxLength={4} />
            <TextInput style={[s.input, { flex: 1 }]} value={name} onChangeText={setName} placeholder="Name (e.g. Truck, Holiday)" placeholderTextColor={colors.textTertiary} />
          </View>
          <TextInput style={s.input} value={target} onChangeText={setTarget} keyboardType="decimal-pad" placeholder={`Target amount (${cur})`} placeholderTextColor={colors.textTertiary} />
          <TextInput style={s.input} value={date} onChangeText={setDate} placeholder="Target date, optional (YYYY-MM-DD)" placeholderTextColor={colors.textTertiary} />
          {!!initial.id && (
            <View style={{ flexDirection: 'row', alignItems: 'center', marginVertical: 6 }}>
              <TextInput style={[s.input, { flex: 1, marginVertical: 0 }]} value={add} onChangeText={setAdd} keyboardType="decimal-pad" placeholder="Amount" placeholderTextColor={colors.textTertiary} />
              <TouchableOpacity style={[s.small, { marginLeft: 8 }]} onPress={() => contribute(1)}><Text style={s.smallTxt}>Add</Text></TouchableOpacity>
              <TouchableOpacity style={[s.small, { marginLeft: 8, backgroundColor: colors.surfaceAlt }]} onPress={() => contribute(-1)}><Text style={[s.smallTxt, { color: colors.text }]}>Take out</Text></TouchableOpacity>
            </View>
          )}
          <TouchableOpacity style={s.primary} onPress={save}><Text style={s.primaryTxt}>Save</Text></TouchableOpacity>
          {!!initial.id && <TouchableOpacity onPress={del} style={{ padding: 12 }}><Text style={{ color: colors.error, textAlign: 'center' }}>Delete goal</Text></TouchableOpacity>}
          <TouchableOpacity onPress={onClose} style={{ padding: 10 }}><Text style={s.muted}>Cancel</Text></TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const st = (c) => StyleSheet.create({
  row2: { flexDirection: 'row', marginHorizontal: 16, marginTop: 12 },
  card: { flex: 1, backgroundColor: c.surface, borderRadius: 20, padding: 16, marginHorizontal: 4 },
  cardLabel: { color: c.textSecondary, fontSize: 12 },
  cardNum: { color: c.text, fontSize: 28, fontFamily: serif, marginVertical: 4 },
  cardSub: { color: c.textTertiary, fontSize: 12 },
  panel: { marginHorizontal: 16, marginTop: 16, backgroundColor: c.surface, borderRadius: 22, padding: 18 },
  panelHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 12 },
  panelTitle: { color: c.text, fontSize: 16, fontWeight: '600' },
  panelSub: { color: c.textTertiary, fontSize: 13 },
  chartRow: { flexDirection: 'row', justifyContent: 'space-between' },
  chartCol: { flex: 1, alignItems: 'center' },
  bars: { flexDirection: 'row', alignItems: 'flex-end' },
  bar: { width: 7, marginHorizontal: 1, borderRadius: 3 },
  chartOn: { backgroundColor: c.surfaceAlt, borderRadius: 8 },
  yearRow: { flexDirection: 'row', marginTop: 14 },
  yearCell: { flex: 1 },
  yearNum: { color: c.text, fontSize: 16, fontWeight: '600', marginTop: 2 },
  chartLbl: { color: c.textTertiary, fontSize: 12, marginTop: 6 },
  legend: { flexDirection: 'row', justifyContent: 'center', marginTop: 12 },
  legendItem: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 10 },
  legendTxt: { color: c.textSecondary, fontSize: 12, marginLeft: 6 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  stack: { flexDirection: 'row', height: 14, borderRadius: 7, overflow: 'hidden', marginBottom: 14, backgroundColor: c.surfaceAlt },
  brRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6 },
  brName: { flex: 1, color: c.text, fontSize: 14, marginLeft: 10 },
  brPct: { color: c.textTertiary, fontSize: 13, width: 44, textAlign: 'right' },
  brAmt: { color: c.text, fontSize: 14, fontWeight: '600', width: 86, textAlign: 'right' },
  secRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginHorizontal: 18, marginTop: 24, marginBottom: 8 },
  sec: { color: c.textSecondary, fontSize: 13, letterSpacing: 0.8, textTransform: 'uppercase' },
  link: { color: c.primary, fontSize: 15, fontWeight: '600' },
  item: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 16, marginBottom: 8, padding: 14, borderRadius: 16, backgroundColor: c.surface },
  itemName: { color: c.text, fontSize: 16 },
  itemSub: { color: c.textTertiary, fontSize: 12, marginTop: 3 },
  itemAmt: { color: c.text, fontSize: 16, fontWeight: '600' },
  payBtn: { marginLeft: 10, backgroundColor: c.primary, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 7 },
  payTxt: { color: c.background, fontWeight: '700', fontSize: 13 },
  goal: { marginHorizontal: 16, marginBottom: 8, padding: 14, borderRadius: 16, backgroundColor: c.surface },
  goalTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  track: { height: 8, borderRadius: 4, backgroundColor: c.surfaceAlt, marginVertical: 9, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  muted: { color: c.textTertiary, textAlign: 'center', marginVertical: 10, paddingHorizontal: 24, fontSize: 13 },
  hint: { color: c.textTertiary, fontSize: 12, marginBottom: 4, marginLeft: 4 },
  wrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: { backgroundColor: c.background, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, paddingBottom: 28 },
  sheetTitle: { color: c.text, fontSize: 26, fontFamily: serif, marginBottom: 10 },
  seg: { flexDirection: 'row', backgroundColor: c.surfaceAlt, borderRadius: 22, padding: 4, marginBottom: 6 },
  segBtn: { flex: 1, paddingVertical: 10, alignItems: 'center', borderRadius: 18 },
  segOn: { backgroundColor: c.primary },
  segTxt: { color: c.text, fontWeight: '600' },
  input: { backgroundColor: c.surfaceAlt, color: c.text, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, marginVertical: 6 },
  chip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 20, backgroundColor: c.surfaceAlt, marginRight: 8, alignSelf: 'center' },
  chipOn: { backgroundColor: c.primary },
  chipTxt: { color: c.text, fontSize: 14 },
  primary: { backgroundColor: c.primary, borderRadius: 26, paddingVertical: 14, alignItems: 'center', marginTop: 8 },
  primaryTxt: { color: c.background, fontSize: 16, fontWeight: '700' },
  small: { backgroundColor: c.primary, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 11 },
  smallTxt: { color: c.background, fontWeight: '700' },
});
