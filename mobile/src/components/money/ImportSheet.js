import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Modal, TextInput, Alert, ActivityIndicator, ScrollView } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system';
import { useTheme } from '../../contexts/ThemeContext';
import { serif } from '../../theme/fonts';
import { parseBudgetGrid, summarize, mapCategoryName } from '../../utils/budgetSheetImport';
import { finSaveCategory, finImport, finSaveGoal, finExtras, money } from '../../api/finance.api';
import { logError } from '../../utils/logger';

const EMOJI = [
  [/hydro|electric/i, '💡'], [/enbridge|gas|heat/i, '🔥'], [/internet|wifi/i, '🌐'], [/mobile|phone/i, '📱'], [/netflix|youtube|prime|tv|stream/i, '📺'],
  [/fuel|petrol/i, '⛽'], [/insurance/i, '🛡️'], [/car|vehicle|uber/i, '🚗'], [/pet|dog|cat|bear/i, '🐾'], [/dance|jijitso|jiu|sport|gym/i, '🥋'],
  [/train|bus|transit/i, '🚆'], [/cloth/i, '👕'], [/birthday|christmas|gift/i, '🎁'], [/kk|kid|pocket|school/i, '🧸'], [/camp/i, '⛺'],
  [/bank|fee|interest/i, '🏦'], [/claude|google|drive|subscript|blink|affirm|trading/i, '🧾'], [/entertain|fun/i, '🎉'], [/income|pay|cra|tax|salary/i, '💵'],
];
const emojiFor = (label) => (EMOJI.find(([re]) => re.test(label)) || [null, '•'])[1];

export default function ImportSheet({ budget, categories, onClose, onDone }) {
  const { colors } = useTheme();
  const s = st(colors);
  const [text, setText] = useState(null);
  const [fileName, setFileName] = useState('');
  const [year, setYear] = useState('');
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState(null);

  const parsed = text ? parseBudgetGrid(text, year && /^\d{4}$/.test(year) ? { year: parseInt(year, 10) } : {}) : null;
  const sum = parsed && !parsed.error ? summarize(parsed) : null;
  const cur = budget.currency;

  const pick = async () => {
    try {
      const r = await DocumentPicker.getDocumentAsync({ type: ['text/csv', 'text/comma-separated-values', 'text/plain', 'application/vnd.ms-excel', '*/*'], copyToCacheDirectory: true });
      if (r.canceled || !r.assets?.[0]) return;
      const a = r.assets[0];
      const t = await FileSystem.readAsStringAsync(a.uri);
      setText(t); setFileName(a.name || 'file.csv'); setYear('');
    } catch (e) { logError('ImportSheet.pick', e); Alert.alert('Couldn’t read that file', e.message); }
  };

  const run = async () => {
    if (!sum) return;
    try {
      // 1) make a category for every sheet line that doesn't exist yet (owner only), keeping the sheet's own structure
      const have = new Set(categories.map((c) => `${c.kind}|${c.name.trim().toLowerCase()}`));
      const need = [];
      [['INCOME', parsed.income], ['EXPENSE', parsed.expense]].forEach(([kind, lines]) => lines.forEach((l) => {
        const name = mapCategoryName(l.label); const key = `${kind}|${name.toLowerCase()}`;
        if (!have.has(key)) { have.add(key); need.push({ name, kind, emoji: emojiFor(l.label) }); }
      }));
      for (let i = 0; i < need.length; i++) { setBusy(`Creating categories ${i + 1}/${need.length}…`); await finSaveCategory(budget.id, need[i]); }
      // 2) the transactions, in chunks (re-importing the same file is safe: existing rows are skipped)
      const rows = parsed.rows.map((r) => ({ ...r, category: mapCategoryName(r.category) }));
      let imported = 0; let skipped = 0;
      for (let i = 0; i < rows.length; i += 500) {
        setBusy(`Importing ${Math.min(i + 500, rows.length)}/${rows.length}…`);
        const out = await finImport(budget.id, rows.slice(i, i + 500));
        imported += out.imported; skipped += out.skipped;
      }
      // 3) debts -> payoff goals (skips ones already there by name, and amounts in another currency)
      let goals = 0;
      const mine = (parsed.debts || []).filter((d) => !d.foreign);
      if (mine.length) {
        setBusy('Adding debt payoff goals…');
        const ex = await finExtras(budget.id); const names = new Set((ex.goals || []).map((g) => g.name.trim().toLowerCase()));
        for (const d of mine) { const nm = `Pay off ${d.name}`; if (names.has(nm.toLowerCase())) continue; await finSaveGoal(budget.id, { name: nm, emoji: '💳', targetCents: d.cents }); goals++; }
      }
      setBusy(''); setResult({ imported, skipped, categories: need.length, goals });
    } catch (e) { setBusy(''); logError('ImportSheet.run', e); Alert.alert('Import stopped', `${e.message}\n\nNothing is lost: run it again and it will carry on without duplicating anything.`); }
  };

  return (
    <Modal visible animationType="slide" transparent onRequestClose={busy ? undefined : onClose}>
      <View style={s.wrap}><View style={s.sheet}>
        <Text style={s.title}>Import from a spreadsheet</Text>
        {result ? (<>
          <Text style={s.big}>✅ Done</Text>
          <Text style={s.p}>{result.imported} transactions added{result.categories ? `, ${result.categories} new categories` : ''}{result.skipped ? `, ${result.skipped} skipped (already there)` : ''}{result.goals ? `, ${result.goals} debt payoff goals` : ''}.</Text>
          <TouchableOpacity style={s.primary} onPress={onDone}><Text style={s.primaryTxt}>View my budget</Text></TouchableOpacity>
        </>) : busy ? (
          <View style={{ alignItems: 'center', padding: 30 }}><ActivityIndicator color={colors.primary} size="large" /><Text style={[s.p, { marginTop: 16 }]}>{busy}</Text></View>
        ) : !text ? (<>
          <Text style={s.p}>In Google Sheets choose File → Download → Comma-separated values (.csv), then pick the file here. It should have month names across the top and your income and expense lines down the side.</Text>
          <TouchableOpacity style={s.primary} onPress={pick}><Text style={s.primaryTxt}>Choose CSV file</Text></TouchableOpacity>
          <TouchableOpacity onPress={onClose} style={{ padding: 12 }}><Text style={s.muted}>Cancel</Text></TouchableOpacity>
        </>) : parsed.error ? (<>
          <Text style={[s.p, { color: colors.error }]}>{parsed.error}</Text>
          <TouchableOpacity style={s.primary} onPress={pick}><Text style={s.primaryTxt}>Choose another file</Text></TouchableOpacity>
          <TouchableOpacity onPress={onClose} style={{ padding: 12 }}><Text style={s.muted}>Cancel</Text></TouchableOpacity>
        </>) : (<>
          <Text style={s.file}>{fileName}</Text>
          <View style={s.stats}>
            <View style={s.stat}><Text style={s.statNum}>{sum.monthCount}</Text><Text style={s.statLbl}>months</Text></View>
            <View style={s.stat}><Text style={s.statNum}>{sum.incomeLines + sum.expenseLines}</Text><Text style={s.statLbl}>line items</Text></View>
            <View style={s.stat}><Text style={s.statNum}>{sum.txCount}</Text><Text style={s.statLbl}>transactions</Text></View>
          </View>
          <ScrollView style={{ maxHeight: 130 }}>
            <Text style={s.p}>Income {money(sum.incomeCents, cur)} · Spending {money(sum.expenseCents, cur)} in total.</Text>
            <Text style={s.hint}>Each amount becomes a transaction on the 1st of its month, named after its line. Lines that aren’t categories yet are created for you. Totals rows are ignored.</Text>
            {parsed.debts?.length ? <Text style={s.hint}>Debts found: {parsed.debts.map((d) => `${d.name} (${d.raw})`).join(', ')}. {parsed.debts.some((d) => !d.foreign) ? 'These become payoff goals' : ''}{parsed.debts.some((d) => d.foreign) ? ' — amounts in another currency (e.g. R) are skipped; add those by hand.' : '.'}</Text> : null}
          </ScrollView>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8 }}>
            <Text style={s.p}>Year</Text>
            <TextInput style={s.year} value={year || String(parsed.year)} onChangeText={setYear} keyboardType="number-pad" maxLength={4} />
          </View>
          <TouchableOpacity style={s.primary} onPress={run}><Text style={s.primaryTxt}>Import {sum.txCount} transactions</Text></TouchableOpacity>
          <TouchableOpacity onPress={pick} style={{ padding: 10 }}><Text style={s.link}>Choose a different file</Text></TouchableOpacity>
          <TouchableOpacity onPress={onClose} style={{ padding: 6 }}><Text style={s.muted}>Cancel</Text></TouchableOpacity>
        </>)}
      </View></View>
    </Modal>
  );
}

const st = (c) => StyleSheet.create({
  wrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: { backgroundColor: c.background, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 22, paddingBottom: 30 },
  title: { color: c.text, fontSize: 26, fontFamily: serif, marginBottom: 8 },
  big: { color: c.text, fontSize: 34, fontFamily: serif, marginVertical: 6 },
  p: { color: c.textSecondary, fontSize: 15, lineHeight: 22, marginVertical: 6 },
  hint: { color: c.textTertiary, fontSize: 13, lineHeight: 19 },
  file: { color: c.primary, fontSize: 14, marginBottom: 8 },
  muted: { color: c.textTertiary, textAlign: 'center' },
  link: { color: c.primary, textAlign: 'center', fontSize: 15 },
  primary: { backgroundColor: c.primary, borderRadius: 26, paddingVertical: 14, alignItems: 'center', marginTop: 10 },
  primaryTxt: { color: c.background, fontSize: 16, fontWeight: '700' },
  stats: { flexDirection: 'row', marginVertical: 8 },
  stat: { flex: 1, backgroundColor: c.surface, borderRadius: 16, padding: 12, marginHorizontal: 4, alignItems: 'center' },
  statNum: { color: c.text, fontSize: 26, fontFamily: serif },
  statLbl: { color: c.textTertiary, fontSize: 12 },
  year: { backgroundColor: c.surfaceAlt, color: c.text, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8, marginLeft: 12, fontSize: 16, minWidth: 80, textAlign: 'center' },
});
