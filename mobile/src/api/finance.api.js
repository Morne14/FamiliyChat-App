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
  // Manual formatting: Intl is unreliable on some Android JS engines (no thousands separators / falls back).
  const c = Math.round(cents || 0); const neg = c < 0; const a = Math.abs(c);
  const whole = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const frac = a % 100;
  return `${neg ? '-' : ''}$${whole}${frac ? `.${String(frac).padStart(2, '0')}` : ''}`;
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
  p_limit_cents: c.limitCents ?? null, p_archived: !!c.archived, p_group: c.group || null,
});
export const finSaveTxn = (budget, t) => rpc('fc_fin_save_txn', {
  p_budget: budget, p_id: t.id || null, p_category: t.categoryId || null, p_kind: t.kind, p_amount_cents: t.amountCents,
  p_note: t.note || null, p_on: t.occurredOn,
});
export const finDeleteTxn = (budget, id) => rpc('fc_fin_delete_txn', { p_budget: budget, p_id: id });

// Dashboard extras: recurring bills, goals, trend, bulk import
export const finExtras = (budget) => rpc('fc_fin_extras', { p_budget: budget });
export const finTrend = (budget, year, month, months = 6) => rpc('fc_fin_trend', { p_budget: budget, p_year: year, p_month: month, p_months: months });
export const finSaveRecurring = (budget, r) => rpc('fc_fin_save_recurring', {
  p_budget: budget, p_id: r.id || null, p_name: r.name, p_kind: r.kind || 'EXPENSE', p_amount_cents: r.amountCents, p_day: r.dayOfMonth,
  p_category: r.categoryId || null, p_active: r.active !== false,
});
export const finDeleteRecurring = (budget, id) => rpc('fc_fin_delete_recurring', { p_budget: budget, p_id: id });
export const finPayRecurring = (budget, id, month) => rpc('fc_fin_pay_recurring', { p_budget: budget, p_id: id, p_month: month });
export const finSaveGoal = (budget, g) => rpc('fc_fin_save_goal', {
  p_budget: budget, p_id: g.id || null, p_name: g.name, p_emoji: g.emoji || null, p_target_cents: g.targetCents, p_target_date: g.targetDate || null,
});
export const finGoalContribute = (budget, id, deltaCents) => rpc('fc_fin_goal_contribute', { p_budget: budget, p_id: id, p_delta_cents: deltaCents });
export const finDeleteGoal = (budget, id) => rpc('fc_fin_delete_goal', { p_budget: budget, p_id: id });
export const finImport = (budget, rows) => rpc('fc_fin_import', { p_budget: budget, p_rows: rows });
