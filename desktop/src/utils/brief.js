// Jarvis's morning brief arrives as plain text in a fixed layout (see jarvis_brief_text in tasks-jarvis.sql):
//   ☀️ Good morning NAME
//   Sunday 13 December · 3 events · 5 tasks · 1 overdue
//   💬 “quote” — Author
//   📅 Schedule · 3        (then "• 08:00 · Title" lines, "+ N more" or "Tip: …" notes)
// parseBrief turns it into pieces for the card; any other text returns null and shows as a normal message.
const HEAD = /^(📅|✅|⚠️|⏰|🍽|🗓)\s+(.+?)(?:\s·\s(\d+))?$/u;
const KIND = { '📅': 'schedule', '✅': 'todo', '⚠️': 'overdue', '⏰': 'reminders', '🍽': 'dinner', '🗓': 'tomorrow' };
const PRIO = { '🔴': 3, '🟠': 2, '🔵': 1 };

export function parseBrief(text) {
  const lines = String(text || '').split('\n').map((l) => l.replace(/\s+$/, ''));
  const m = lines[0]?.match(/^(☀️\s+Good morning|📊\s+Your week,)\s+(.+)$/u);
  if (!m) return null;
  const week = m[1].startsWith('📊');
  const [date, ...chips] = (lines[1] || '').split(' · ');
  const out = { name: m[2], week, date, chips, quote: null, sections: [], empty: null };
  let cur = null;
  for (const raw of lines.slice(2)) {
    const l = raw.trim();
    if (!l) continue;
    if (l.startsWith('💬')) { out.quote = l.replace(/^💬\s*/u, ''); continue; }
    const h = l.match(HEAD);
    if (h && KIND[h[1]]) { cur = { kind: KIND[h[1]], icon: h[1], title: h[2], count: h[3] ? +h[3] : null, rows: [], notes: [] }; out.sections.push(cur); continue; }
    if (l.startsWith('•') && cur) {
      let body = l.replace(/^•\s*/, ''), prio = 0;
      for (const k of Object.keys(PRIO)) if (body.includes(k)) { prio = PRIO[k]; body = body.replace(k, '').replace(/\s+$/, ''); }
      const i = body.indexOf(' · ');
      cur.rows.push(i > 0 && i <= 12 ? { when: body.slice(0, i), title: body.slice(i + 3), prio } : { when: '', title: body, prio });
      continue;
    }
    if (cur) cur.notes.push(l); else out.empty = l;
  }
  // text that is not part of a section (e.g. "Nothing planned today") after the quote
  if (!out.sections.length && !out.empty) out.empty = 'Nothing planned today. Enjoy it 🙂';
  return out;
}

// ---- other Jarvis notices (reminder, nudge, quiet-hours digest, Google connect, home alert) ----
// Same grammar: "ICON Title[: body]" then optional "• row" lines and plain paragraphs.
const NOTICE = {
  '⏰': { tone: 'reminders', title: 'Reminder' },
  '👋': { tone: 'schedule', title: 'Nudge' },
  '🌙': { tone: 'tomorrow', title: 'While you were away' },
  '🔗': { tone: 'todo', title: 'Google connected' },
  '🔌': { tone: 'overdue', title: 'Needs attention' },
  '🚨': { tone: 'overdue', title: 'Home alert' },
  '🏁': { tone: 'tomorrow', title: 'Day wrap-up' },
  '⏳': { tone: 'reminders', title: 'Still open today' },
  '⚠️': { tone: 'overdue', title: 'Overdue' },
  '🍽': { tone: 'dinner', title: 'Dinner' },
  '📅': { tone: 'schedule', title: 'Meeting' },
  '📝': { tone: 'todo', title: 'Meeting notes' },
};
// these put the whole first line in the title ("Still open today (2)"), not "Title: text"
const WHOLE_TITLE = new Set(['⏳', '⚠️', '🍽', '📅', '📝']);
const SYSTEM_LINE = /^(That request expired\.|Cancelled\. Nothing was done\.|You've switched me off\.)/;

export function parseSystemLine(text) {
  const t = String(text || '').trim();
  return t.length < 140 && !t.includes('\n') && SYSTEM_LINE.test(t) ? t : null;
}

export function parseNotice(text) {
  const lines = String(text || '').split('\n').map((l) => l.replace(/\s+$/, ''));
  const m = lines[0]?.match(/^(⏰|👋|🌙|🔗|🔌|🚨|🏁|⏳|⚠️|🍽|📅|📝)\s*(.*)$/u);
  if (!m || lines.length > 30) return null;
  const def = NOTICE[m[1]];
  let title = def.title, body = [];
  const rest = m[2].trim();
  const c = rest.indexOf(': ');
  if (WHOLE_TITLE.has(m[1])) title = rest || title;
  else if (m[1] === '🚨' || m[1] === '⏰' && c < 0) body.push(rest.replace(/^Reminder:\s*/, ''));
  else if (rest.endsWith(':')) title = rest.slice(0, -1);
  else if (c > 0 && c < 60) { title = rest.slice(0, c); body.push(rest.slice(c + 2)); }
  else if (m[1] === '🔗' || m[1] === '🔌') title = rest || title;
  else body.push(rest);
  if (m[1] === '⏰' && c > 0 && /^Reminder$/.test(rest.slice(0, c))) title = 'Reminder';
  const rows = [], paras = [];
  for (const raw of lines.slice(1)) {
    const l = raw.trim();
    if (!l) continue;
    if (l.startsWith('•')) {
      const b = l.replace(/^•\s*/, '');
      const t = b.match(/^(\d{1,2}:\d{2})\s+(?:·\s+)?(.*)$/);
      rows.push(t ? { when: t[1], title: t[2] } : { when: '', title: b });
    } else paras.push(l);
  }
  if (m[1] === '👋' && paras.length) { /* keep the quoted note and the closing hint as paragraphs */ }
  return { icon: m[1], tone: def.tone, title, body: body.filter(Boolean), rows, paras };
}
