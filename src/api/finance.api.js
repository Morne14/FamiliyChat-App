import { supabase } from '../lib/supabase';

const rpc = async (fn, params = {}) => {
  const { data, error } = await supabase.rpc(fn, params);
  if (error) throw error;
  return data;
};

// Money is always whole cents. The UI works in dollars; these helpers are the only place that converts.
export const toCents = (text) => {
  const n = parseFloat(String(text).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
export const money = (cents, currency = 'CAD') => {
  const v = (cents || 0) / 100;
  try { return new Intl.NumberFormat('en-CA', { style: 'currency', currency, maximumFractionDigits: v % 1 === 0 ? 0 : 2 }).format(v); }
  catch { return `$${v.toFixed(2)}`; }
};

export const finListBudgets = () => rpc('fc_fin_list_budgets');
export const finCreateBudget = (name, currency = 'CAD') => rpc('fc_fin_create_budget', { p_name: name, p_currency: currency });
export const finRenameBudget = (budget, name) => rpc('fc_fin_rename_budget', { p_budget: budget, p_name: name });
export const finDeleteBudget = (budget) => rpc('fc_fin_delete_budget', { p_budget: budget });
export const finAddMember = (budget, userId) => rpc('fc_fin_add_member', { p_budget: budget, p_user_id: userId });
export const finRemoveMember = (budget, userId) => rpc('fc_fin_remove_member', { p_budget: budget, p_user_id: userId });
export const finMonth = (budget, year, month) => rpc('fc_fin_month', { p_budget: budget, p_year: year, p_month: month });
export const finSaveCategory = (budget, c) => rpc('fc_fin_save_category', {
  p_budget: budget, p_id: c.id || null, p_name: c.name, p_emoji: c.emoji || null, p_kind: c.kind || 'EXPENSE',
  p_limit_cents: c.limitCents ?? null, p_archived: !!c.archived,
});
export const finSaveTxn = (budget, t) => rpc('fc_fin_save_txn', {
  p_budget: budget, p_id: t.id || null, p_category: t.categoryId || null, p_kind: t.kind, p_amount_cents: t.amountCents,
  p_note: t.note || null, p_on: t.occurredOn,
});
export const finDeleteTxn = (budget, id) => rpc('fc_fin_delete_txn', { p_budget: budget, p_id: id });
