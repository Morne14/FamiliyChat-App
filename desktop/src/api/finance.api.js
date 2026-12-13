import { supabase } from '../lib/supabase';

const rpc = async (fn, params = {}) => {
  const { data, error } = await supabase.rpc(fn, params);
  if (error) throw error;
  return data;
};
export const toCents = (text) => {
  const n = parseFloat(String(text).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
export const money = (cents) => {
  const c = Math.round(cents || 0); const neg = c < 0; const a = Math.abs(c);
  const whole = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const frac = a % 100;
  return `${neg ? '-' : ''}$${whole}${frac ? `.${String(frac).padStart(2, '0')}` : ''}`;
};
export const finListBudgets = () => rpc('fc_fin_list_budgets');
export const finMonth = (budget, year, month) => rpc('fc_fin_month', { p_budget: budget, p_year: year, p_month: month });
export const finSaveCategory = (budget, c) => rpc('fc_fin_save_category', {
  p_budget: budget, p_id: c.id || null, p_name: c.name, p_emoji: c.emoji || null, p_kind: c.kind || 'EXPENSE',
  p_limit_cents: c.limitCents ?? null, p_archived: !!c.archived, p_group: c.group || null,
});
export const finSaveTxn = (budget, t) => rpc('fc_fin_save_txn', {
  p_budget: budget, p_id: t.id || null, p_category: t.categoryId || null, p_kind: t.kind, p_amount_cents: t.amountCents,
  p_note: t.note || null, p_on: t.occurredOn,
});
export const finDeleteTxn = (budget, id) => rpc('fc_fin_delete_txn', { p_budget: budget, p_id: id });
