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
  const m = lines[0]?.match(/^☀️\s+Good morning\s+(.+)$/u);
  if (!m) return null;
  const [date, ...chips] = (lines[1] || '').split(' · ');
  const out = { name: m[1], date, chips, quote: null, sections: [], empty: null };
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
