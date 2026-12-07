// Reads a budget exported from a spreadsheet (Google Sheets / Excel "Download as CSV") and turns it into transactions.
//
// Supported layout (the common "monthly grid"): a header row of month names across the top, line items down the left,
// income lines first, then a "TOTAL INCOME" row, then expense lines. Total/blank-label rows, section headings and anything
// below the expenses (debt lists, notes) are ignored. Every non-empty cell becomes ONE transaction dated the 1st of that month,
// with the line item as its note and category. No network or storage here: pure functions, so it can be tested on its own.

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// Minimal RFC-4180 CSV parser (quoted fields, escaped quotes, commas/newlines inside quotes).
export function parseCsv(text) {
  const rows = []; let row = []; let cell = ''; let q = false;
  const s = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// "$4,163" -> 416300, "R63000" -> 6300000, "1 234,50" is NOT supported (comma = thousands). Empty / not a number -> null.
export function cellToCents(raw) {
  const t = String(raw ?? '').trim();
  if (!t) return null;
  const neg = /^\(.*\)$/.test(t) || /^-/.test(t);
  const n = parseFloat(t.replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100) * (neg ? -1 : 1);
}

const monthIndex = (cell) => {
  const t = String(cell || '').trim().toLowerCase();
  if (t.length < 3) return -1;
  return MONTHS.indexOf(t.slice(0, 3));
};

// Returns { year, months:[{col, month}], income:[{label, values:{month:cents}}], expense:[...], rows:[...tx], warnings:[] }
export function parseBudgetGrid(text, opts = {}) {
  const grid = parseCsv(text);
  const warnings = [];
  const titleYear = grid.slice(0, 3).flat().join(' ').match(/\b(20\d\d)\b/);
  const year = opts.year || (titleYear ? parseInt(titleYear[1], 10) : new Date().getFullYear());

  // header row = the first row with at least 3 month names
  let h = -1; let cols = [];
  for (let r = 0; r < Math.min(grid.length, 15); r++) {
    const found = grid[r].map((c, i) => ({ col: i, month: monthIndex(c) })).filter((x) => x.month >= 0);
    if (found.length >= 3) { h = r; cols = found; break; }
  }
  if (h < 0) return { error: 'I couldn’t find a row of month names (Jan, Feb, March…). Is this a monthly budget grid?', year, warnings };

  const income = []; const expense = [];
  let mode = 'income'; let seenExpense = false;
  for (let r = h + 1; r < grid.length; r++) {
    const row = grid[r];
    const label = String(row[0] ?? '').trim();
    const values = {}; let any = false;
    for (const { col, month } of cols) {
      const c = cellToCents(row[col]);
      if (c) { values[month] = c; any = true; }
    }
    if (/^total\s*income/i.test(label)) { mode = 'expense'; continue; }
    if (/^(debt|debts|passive income|notes?)\b/i.test(label)) break;           // everything below the expenses is a different table
    if (!label) { if (any && seenExpense) break; continue; }                   // an unlabeled row of numbers = the totals row: stop
    if (/^total/i.test(label)) continue;
    if (!any) continue;                                                         // section headings ("Subscriptions") and empty lines
    if (mode === 'expense') seenExpense = true;
    (mode === 'income' ? income : expense).push({ label, values });
  }

  const rows = [];
  const push = (lines, kind) => lines.forEach((ln) => Object.entries(ln.values).forEach(([m, cents]) => {
    if (cents <= 0) { warnings.push(`Skipped ${ln.label} (${MONTHS[m]}): not a positive amount`); return; }
    rows.push({ date: `${year}-${String(+m + 1).padStart(2, '0')}-01`, amountCents: cents, kind, note: ln.label, category: ln.label });
  }));
  push(income, 'INCOME'); push(expense, 'EXPENSE');
  // Debt block: "Debt" heading, then label + one amount per row, until the next heading / blank run.
  const debts = []; const di = grid.findIndex((r, i) => i > h && /^debts?\s*$/i.test(String(r[0] ?? '').trim()));
  if (di >= 0) {
    for (let r = di + 1; r < grid.length; r++) {
      const label = String(grid[r][0] ?? '').trim();
      const raw = grid[r].slice(1).find((c) => String(c ?? '').trim() !== '');
      if (!label) { if (!raw) break; continue; }
      if (raw === undefined) break;                       // next heading (Emergency Funds, ...)
      const cents = cellToCents(raw);
      if (!cents || cents <= 0) break;
      const foreign = /^\s*[A-Za-z]{1,3}\s*\d/.test(String(raw));  // e.g. R63000: not this budget's currency
      debts.push({ name: label, cents, foreign, raw: String(raw).trim() });
    }
  }
  return { year, months: cols.map((c) => c.month), income, expense, rows, debts, warnings };
}

// Sheet line items that should land in one of the app's starter categories instead of making a duplicate.
const ALIASES = { rent: 'Mortgage / Rent', food: 'Groceries', groceries: 'Groceries', salary: 'Salary' };
export const mapCategoryName = (label) => ALIASES[String(label).trim().toLowerCase()] || String(label).trim();

export function summarize(parsed) {
  const sum = (lines) => lines.reduce((a, l) => a + Object.values(l.values).reduce((x, y) => x + y, 0), 0);
  return {
    monthCount: parsed.months.length, incomeLines: parsed.income.length, expenseLines: parsed.expense.length,
    txCount: parsed.rows.length, incomeCents: sum(parsed.income), expenseCents: sum(parsed.expense),
  };
}
