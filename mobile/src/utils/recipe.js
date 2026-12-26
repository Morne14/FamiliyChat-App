// Recipe maths shared by the cookbook screens (pure functions, no React): scaling, friendly fractions,
// metric ⇄ cups, timers. The desktop copies this file.

// 1.5 → "1½", 0.333 → "⅓", 2.25 → "2¼", 0.1 → "0.1", 1250 → "1250"
const FR = [[1 / 8, '⅛'], [1 / 4, '¼'], [1 / 3, '⅓'], [3 / 8, '⅜'], [1 / 2, '½'], [5 / 8, '⅝'], [2 / 3, '⅔'], [3 / 4, '¾'], [7 / 8, '⅞']];
export function niceQty(q) {
  if (q == null || !isFinite(q)) return '';
  if (q >= 20) return String(Math.round(q));
  const whole = Math.floor(q + 1e-9);
  const rest = q - whole;
  if (rest < 0.07) return String(whole);
  if (rest > 0.93) return String(whole + 1);
  const hit = FR.find(([v]) => Math.abs(v - rest) < 0.04);
  if (hit) return whole ? `${whole}${hit[1]}` : hit[1];
  return String(Math.round(q * 10) / 10);
}

// grams per US cup for common ingredients (for "≈ g" conversion); default = water-like
const DENSITY = [
  [/flour/, 120], [/icing|powdered sugar|confectioner/, 120], [/brown sugar/, 220], [/sugar/, 200], [/butter/, 227],
  [/oats?\b/, 90], [/rice/, 185], [/cocoa/, 85], [/honey|syrup|molasses/, 340], [/milk|water|stock|broth|cream|juice|oil/, 240],
  [/cheese/, 100], [/nuts?|almond|walnut|pecan/, 120], [/chocolate chips?/, 170], [/breadcrumbs?/, 110],
];
const VOL_ML = { cup: 236.6, cups: 236.6, c: 236.6, tbsp: 14.79, tablespoon: 14.79, tablespoons: 14.79, tbs: 14.79, T: 14.79, tsp: 4.93, teaspoon: 4.93, teaspoons: 4.93, t: 4.93,
  ml: 1, l: 1000, liter: 1000, litre: 1000, liters: 1000, litres: 1000 };
const MASS_G = { g: 1, gram: 1, grams: 1, kg: 1000, kilogram: 1000, kilograms: 1000, oz: 28.35, ounce: 28.35, ounces: 28.35, lb: 453.6, lbs: 453.6, pound: 453.6, pounds: 453.6 };
const unitKey = (u) => (u || '').trim().replace(/\.$/, '');
const isVol = (u) => VOL_ML[unitKey(u)] != null || VOL_ML[unitKey(u).toLowerCase()] != null;
const mlOf = (u) => VOL_ML[unitKey(u)] ?? VOL_ML[unitKey(u).toLowerCase()];
const gOf = (u) => MASS_G[unitKey(u).toLowerCase()];

/**
 * One ingredient line for display.
 * factor = servings scale; system = 'as-written' | 'metric' | 'us'
 * Returns { qty: "1½", unit: "cups", item, note, approx: bool }
 */
export function showIngredient(ing, factor = 1, system = 'as-written') {
  let q = ing.qty != null ? ing.qty * factor : null;
  let unit = ing.unit || '';
  let approx = false;
  if (q != null && system === 'metric') {
    if (isVol(unit) && !/^(ml|l|lit)/i.test(unit)) {
      const ml = q * mlOf(unit);
      const dens = DENSITY.find(([re]) => re.test(ing.item.toLowerCase()));
      if (dens && /^(c|cups?)$/i.test(unitKey(unit)) || (dens && ml >= 60)) { q = (ml / 236.6) * dens[1]; unit = 'g'; }
      else { q = ml; unit = 'ml'; }
      q = q >= 100 ? Math.round(q / 5) * 5 : Math.round(q);
      approx = true;
    } else if (gOf(unit) && !/^(g|kg|grams?|kilograms?)$/i.test(unitKey(unit))) {
      q = Math.round(q * gOf(unit)); unit = 'g'; approx = true;
    }
  } else if (q != null && system === 'us') {
    if (/^(g|grams?|kg|kilograms?)$/i.test(unitKey(unit))) {
      const g = q * gOf(unit);
      const dens = DENSITY.find(([re]) => re.test(ing.item.toLowerCase()));
      if (dens) { q = g / dens[1]; unit = q < 0.25 ? 'tbsp' : 'cups'; if (unit === 'tbsp') q = q * 16; }
      else { q = g / 28.35; unit = 'oz'; }
      approx = true;
    } else if (/^(ml|l|liters?|litres?)$/i.test(unitKey(unit))) {
      const ml = q * mlOf(unit);
      if (ml < 15) { q = ml / 4.93; unit = 'tsp'; } else if (ml < 60) { q = ml / 14.79; unit = 'tbsp'; } else { q = ml / 236.6; unit = 'cups'; }
      approx = true;
    }
  }
  if (q != null && unit === 'g' && q >= 1000) { q = q / 1000; unit = 'kg'; }
  return { qty: q != null ? niceQty(q) : '', unit, item: ing.item, note: ing.note || '', approx };
}
export const ingredientText = (ing, factor, system) => {
  const s = showIngredient(ing, factor, system);
  return [s.approx ? `≈${s.qty}` : s.qty, s.unit, s.item].filter(Boolean).join(' ') + (s.note ? `, ${s.note}` : '');
};

// ½× 1× 2× 3× buttons on a recipe
export const BATCHES = [[0.5, '½×'], [1, '1×'], [2, '2×'], [3, '3×']];
export const batchNote = (f) => {
  if (Math.abs(f - 1) < 0.001) return '';
  const word = Math.abs(f - 0.5) < 0.001 ? 'halved' : Math.abs(f - 2) < 0.001 ? 'doubled' : Math.abs(f - 3) < 0.001 ? 'tripled' : 'adjusted';
  return `Amounts ${word}. Check pan size and baking time.`;
};

export const minutesLabel = (m) => (!m ? '' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);
export const clock = (sec) => { const s = Math.max(0, Math.round(sec)); const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`; };

// a short label for a timer from its step text: "Bake", "Simmer the sauce"
export const timerLabel = (text, n) => {
  const first = (text || '').split(/[.,;:]/)[0].trim().split(/\s+/).slice(0, 4).join(' ');
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : `Step ${n}`;
};

// ingredient lines grouped by section, keeping positions (for step links)
export const sections = (ingredients) => {
  const out = [];
  (ingredients || []).forEach((ing, i) => {
    const name = ing.section || '';
    let g = out.find((x) => x.name === name);
    if (!g) { g = { name, items: [] }; out.push(g); }
    g.items.push({ ...ing, idx: i });
  });
  return out;
};

// ---- parsing typed lines (same rules as the importer) ----
const FRAC = { '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875 };
const UNITS = 'cups?|tablespoons?|tbsps?|tbs|teaspoons?|tsps?|grams?|g|kilograms?|kgs?|ml|millilit(?:er|re)s?|l|lit(?:er|re)s?|oz|ounces?|lbs?|pounds?|pinch(?:es)?|dash(?:es)?|cloves?|cans?|tins?|packets?|packages?|sticks?|slices?|bunch(?:es)?|handfuls?|sprigs?|stalks?|heads?|pieces?|T|t|c';
export function parseIngredient(raw, section = null) {
  let s = String(raw || '').replace(/[½⅓⅔¼¾⅛⅜⅝⅞]/g, (f) => ` ${FRAC[f]} `).replace(/\s+/g, ' ').trim();
  let qty = null;
  const num = s.match(/^(\d+(?:[.,]\d+)?)(?:\s+(\d+)\/(\d+)|\s+(0?\.\d+)|\/(\d+))?(?:\s*(?:-|–|to)\s*\d+(?:[.,]\d+)?)?\s*/);
  if (num) {
    const a = parseFloat(num[1].replace(',', '.'));
    qty = num[2] ? a + +num[2] / +num[3] : num[4] ? a + parseFloat(num[4]) : num[5] ? a / +num[5] : a;
    s = s.slice(num[0].length);
  }
  let unit = null;
  const um = s.match(new RegExp(`^(${UNITS})(?=\\s|$|\\.)\\.?\\s*(?:of\\s+)?`, 'i'));
  if (um && qty !== null) { unit = um[1]; s = s.slice(um[0].length); }
  let note = null;
  const nm = s.match(/^(.*?),\s*(.+)$/);
  if (nm && nm[1].length > 1) { s = nm[1]; note = nm[2]; }
  return { qty: qty && isFinite(qty) && qty > 0 ? Math.round(qty * 1000) / 1000 : null, unit, item: s.trim() || String(raw).trim(), note, section };
}
export function timerFrom(text) {
  const m = String(text || '').match(/(\d+(?:[.,]\d+)?)\s*(?:(?:-|–|to)\s*\d+(?:[.,]\d+)?\s*)?(hours?|hrs?|h\b|minutes?|mins?|m\b|seconds?|secs?)/i);
  if (!m) return null;
  const v = parseFloat(m[1].replace(',', '.')); const u = m[2].toLowerCase();
  const sec = u.startsWith('h') ? v * 3600 : u.startsWith('s') ? v : v * 60;
  return sec >= 5 && sec <= 86400 ? Math.round(sec) : null;
}
// "1½ cups flour, sifted" back from a structured ingredient (for editing)
export const ingredientLine = (i) => [i.qty != null ? niceQty(i.qty) : '', i.unit, i.item].filter(Boolean).join(' ') + (i.note ? `, ${i.note}` : '');

// Which kind of document can the importer read? Returns 'pdf' | 'docx' | 'txt' | null. Some file apps give no extension.
export const documentKind = (name, mime) => {
  const ext = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (ext === 'docx' || /wordprocessingml\.document/.test(mime || '')) return 'docx';
  if (ext === 'txt' || ext === 'md' || mime === 'text/plain') return 'txt';
  return null;
};
