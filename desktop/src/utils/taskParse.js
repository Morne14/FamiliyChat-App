// Smart quick-add: turns one typed line into a task. Runs on the phone (free, instant, works offline).
//   "Pay hydro fri 9am !high @Chanel #Home every month remind 1h before"
// Returns { title, dueAt: Date|null, allDay, priority 0-3, remindMin: [], repeat, repeatEvery, assigneeId, listId, chips: [{key,label}] }
// Anything not understood stays in the title. The desktop copies this file.

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY_RE = '(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)';
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MON_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const dayIdx = (w) => DAYS.findIndex((d) => d.startsWith(w.toLowerCase().slice(0, 3)));
const monIdx = (w) => MONTHS.indexOf(w.toLowerCase().slice(0, 3));
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const pad = (n) => String(n).padStart(2, '0');
const fmtTime = (h, m) => `${h % 12 || 12}${m ? `:${pad(m)}` : ''}${h >= 12 ? 'pm' : 'am'}`;
const fmtDay = (d, now) => {
  const t = startOfDay(now); const diff = Math.round((startOfDay(d) - t) / 86400000);
  if (diff === 0) return 'Today'; if (diff === 1) return 'Tomorrow';
  if (diff > 1 && diff < 7) return d.toLocaleDateString('en-CA', { weekday: 'long' });
  return d.toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });
};
export const PRIORITY = [null, 'Low', 'Medium', 'High'];
export const remindLabel = (m) => (m === 0 ? 'at time' : m % 1440 === 0 ? `${m / 1440}d before` : m % 60 === 0 ? `${m / 60}h before` : `${m} min before`);
const unitMin = (u) => (/^d/i.test(u) ? 1440 : /^h/i.test(u) ? 60 : /^w/i.test(u) ? 10080 : 1);

export function parseTask(input, { people = [], lists = [], now = new Date(), meId = null } = {}) {
  let s = ` ${String(input || '').replace(/\s+/g, ' ').trim()} `;
  const out = { title: '', dueAt: null, allDay: true, priority: 0, remindMin: [], repeat: 'NONE', repeatEvery: 1, assigneeId: undefined, listId: undefined, chips: [] };
  let date = null; let time = null; let remindGiven = false;
  // fn may return false to say "not mine": the words then stay in the title, where they were typed
  const take = (re, fn) => { const m = s.match(re); if (!m) return false; if (fn(m) === false) return false; s = s.replace(m[0], ' '); return true; };

  // priority: !high !h !!! !3  p1 (= high)
  take(/\s(?:!(high|hi|h|urgent|medium|med|m|low|lo|l|[123])|(!{1,3})|p([123]))(?=\s)/i, (m) => {
    const w = (m[1] || '').toLowerCase();
    out.priority = m[2] ? m[2].length : m[3] ? 4 - +m[3] : /^(high|hi|h|urgent|3)$/.test(w) ? 3 : /^(medium|med|m|2)$/.test(w) ? 2 : 1;
  });
  // @person (first-name prefix), @me
  take(/\s@([\p{L}][\p{L}'-]*)(?=\s)/u, (m) => {
    const w = m[1].toLowerCase();
    if (w === 'me' && meId) { out.assigneeId = meId; out.chips.push({ key: 'who', label: '@me' }); return; }
    const p = people.find((x) => x.name && x.name.toLowerCase().split(' ')[0].startsWith(w));
    if (!p) return false;
    out.assigneeId = p.id; out.chips.push({ key: 'who', label: `@${p.name.split(' ')[0]}` });
  });
  // #list (prefix match on the name, spaces optional: #groc → Groceries)
  take(/\s#([\p{L}\d][\p{L}\d_-]*)(?=\s)/u, (m) => {
    const w = m[1].toLowerCase().replace(/[_-]/g, '');
    const l = lists.find((x) => x.name.toLowerCase().replace(/\s+/g, '').startsWith(w));
    if (!l) return false;
    out.listId = l.id; out.chips.push({ key: 'list', label: `#${l.name}` });
  });
  // reminders: "remind (me) 1h before", "remind 30 min before", "remind at time", "remind 1 day before"
  while (take(/\sremind(?:\s+me)?\s+(?:(\d+)\s*(m|min|mins|minutes?|h|hr|hrs|hours?|d|days?|w|weeks?)\s+before|(at (?:the )?time|on time))(?=\s)/i, (m) => {
    out.remindMin.push(m[3] ? 0 : +m[1] * unitMin(m[2])); remindGiven = true;
  }));
  // repeat: every day / weekday / week / month / year, every N weeks, every monday, daily/weekly/monthly
  take(new RegExp(`\\s(?:every\\s+(?:(\\d+)\\s+)?(day|weekday|week|month|year)s?|(daily|weekly|monthly|yearly|annually)|every\\s+${DAY_RE})(?=\\s)`, 'i'), (m) => {
    if (m[4]) { out.repeat = 'WEEKLY'; date = date || nextDow(now, dayIdx(m[4]), true); return; }
    const w = (m[2] || m[3] || '').toLowerCase();
    out.repeat = /^day|daily/.test(w) ? 'DAILY' : /weekday/.test(w) ? 'WEEKDAYS' : /^week/.test(w) ? 'WEEKLY' : /^month/.test(w) ? 'MONTHLY' : 'YEARLY';
    if (m[1]) out.repeatEvery = Math.min(365, Math.max(1, +m[1]));
  });
  // time: at 3pm, 3:30pm, 15:00, noon, midnight, morning/afternoon/evening/tonight
  take(/\s(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)(?=\s)/i, (m) => {
    let h = +m[1] % 12; if (/^p/i.test(m[3])) h += 12; time = [h, +(m[2] || 0)];
  }) || take(/\s(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)(?=\s)/, (m) => { time = [+m[1], +m[2]]; })
    || take(/\s(?:at\s+)?(noon|midday|midnight)(?=\s)/i, (m) => { time = /night/i.test(m[1]) ? [23, 59] : [12, 0]; })
    || take(/\s(?:in the\s+|this\s+)?(morning|afternoon|evening)(?=\s)/i, (m) => { time = { morning: [9, 0], afternoon: [14, 0], evening: [18, 0] }[m[1].toLowerCase()]; });
  if (take(/\s(tonight)(?=\s)/i, () => {})) { date = date || startOfDay(now); time = time || [20, 0]; }
  // relative: in 2 hours / in 30 min (sets date AND time)
  take(/\sin\s+(\d+)\s*(m|min|mins|minutes?|h|hr|hrs|hours?)(?=\s)/i, (m) => {
    const d = new Date(now.getTime() + +m[1] * unitMin(m[2]) * 60000); date = startOfDay(d); time = [d.getHours(), d.getMinutes()];
  });
  // date
  take(/\s(today|tod)(?=\s)/i, () => { date = startOfDay(now); })
    || take(/\s(tomorrow|tmrw|tmr|tom)(?=\s)/i, () => { date = addDays(startOfDay(now), 1); })
    || take(/\sin\s+(\d+)\s*(days?|weeks?|months?)(?=\s)/i, (m) => {
      const n = +m[1]; const u = m[2].toLowerCase();
      if (u.startsWith('m')) { const d = startOfDay(now); d.setMonth(d.getMonth() + n); date = d; } else date = addDays(startOfDay(now), n * (u.startsWith('w') ? 7 : 1));
    })
    || take(/\s(next week)(?=\s)/i, () => { date = nextDow(now, 1, false); })
    || take(new RegExp(`\\s(?:(next|this|on)\\s+)?${DAY_RE}(?=\\s)`, 'i'), (m) => { date = nextDow(now, dayIdx(m[2]), (m[1] || '').toLowerCase() !== 'next'); if ((m[1] || '').toLowerCase() === 'next' && Math.round((date - startOfDay(now)) / 86400000) < 7) date = addDays(date, 7); })
    || take(new RegExp(`\\s(?:on\\s+)?${MON_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?(?=\\s)`, 'i'), (m) => { date = mkDate(now, monIdx(m[1]), +m[2], m[3]); })
    || take(new RegExp(`\\s(?:on\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+${MON_RE}\\.?(?:\\s+(\\d{4}))?(?=\\s)`, 'i'), (m) => { date = mkDate(now, monIdx(m[2]), +m[1], m[3]); })
    || take(/\s(\d{4})-(\d{2})-(\d{2})(?=\s)/, (m) => { date = new Date(+m[1], +m[2] - 1, +m[3]); });

  if (time && !date) {      // a time alone: today, or tomorrow if that time has passed
    date = startOfDay(now);
    if (time[0] * 60 + time[1] <= now.getHours() * 60 + now.getMinutes()) date = addDays(date, 1);
  }
  if (date) {
    out.dueAt = new Date(date.getFullYear(), date.getMonth(), date.getDate(), time ? time[0] : 0, time ? time[1] : 0);
    out.allDay = !time;
    out.chips.unshift({ key: 'when', label: fmtDay(out.dueAt, now) + (time ? ` ${fmtTime(time[0], time[1])}` : '') });
  }
  if (out.repeat !== 'NONE') {
    const r = { DAILY: 'day', WEEKDAYS: 'weekday', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' }[out.repeat];
    out.chips.push({ key: 'repeat', label: `↻ every ${out.repeatEvery > 1 ? `${out.repeatEvery} ${r}s` : r}` });
    if (!out.dueAt) { out.dueAt = startOfDay(now); out.allDay = true; }
  }
  if (!remindGiven && out.dueAt && !out.allDay) out.remindMin = [0];          // a time means "remind me then"
  out.remindMin = [...new Set(out.remindMin)].sort((a, b) => a - b).slice(0, 5);
  if (out.remindMin.length) out.chips.push({ key: 'remind', label: `🔔 ${out.remindMin.map(remindLabel).join(', ')}` });
  if (out.priority) out.chips.push({ key: 'priority', label: `${'!'.repeat(out.priority)} ${PRIORITY[out.priority]}` });

  out.title = s.replace(/\s+/g, ' ').trim().replace(/^(to|on|at|by)\s+/i, '').replace(/\s+(on|at|by|for|due)$/i, '');
  return out;
}

function nextDow(now, dow, includeToday) {
  const t = startOfDay(now); let diff = (dow - t.getDay() + 7) % 7;
  if (diff === 0 && !includeToday) diff = 7;
  return addDays(t, diff);
}
function mkDate(now, mon, day, year) {
  let d = new Date(year ? +year : now.getFullYear(), mon, day);
  if (!year && d < startOfDay(now)) d = new Date(now.getFullYear() + 1, mon, day);     // "Jan 5" in December means next year
  return d;
}
