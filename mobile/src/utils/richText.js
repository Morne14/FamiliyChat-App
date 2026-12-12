// Formatted text from bots (Telegram-style HTML): <b> <i> <u> <s> <code> <pre> <a href> and line breaks.
// Only this small whitelist is understood; every other tag is dropped and its text kept, so a bot can never inject
// anything but styling and links. Plain-text-only function, no DOM: used by the Android app and the desktop app.
const ENTITIES = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&nbsp;': ' ' };
const decode = (s) => s.replace(/&(lt|gt|amp|quot|apos|nbsp|#39);/g, (m) => ENTITIES[m] ?? m);

const TAG = { b: 'bold', strong: 'bold', i: 'italic', em: 'italic', u: 'underline', ins: 'underline', s: 'strike', strike: 'strike', del: 'strike', code: 'code', pre: 'pre', a: 'link' };

/** -> [{ text, bold?, italic?, underline?, strike?, code?, pre?, href? }] */
export const parseBotHtml = (input) => {
  const src = String(input ?? '');
  const out = [];
  const stack = []; // { name, style, href }
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*)?)\s*(\/?)>/g;
  let last = 0; let m;
  const push = (raw) => {
    if (!raw) return;
    const style = {};
    stack.forEach((t) => { if (t.style === 'link') style.href = t.href; else if (t.style !== 'noop') style[t.style] = true; });
    const text = decode(raw);
    const prev = out[out.length - 1];
    if (prev && JSON.stringify({ ...prev, text: 0 }) === JSON.stringify({ ...style, text: 0 })) prev.text += text; else out.push({ text, ...style });
  };
  while ((m = re.exec(src)) !== null) {
    push(src.slice(last, m.index));
    last = re.lastIndex;
    const closing = m[1] === '/'; const name = m[2].toLowerCase();
    if (name === 'br') { push('\n'); continue; }
    const style = TAG[name];
    if (!style) continue; // unknown tag: drop the tag, keep the text
    if (closing) {
      for (let i = stack.length - 1; i >= 0; i--) { if (stack[i].name === name) { stack.splice(i, 1); break; } }
    } else if (!m[4]) {
      let href;
      if (style === 'link') {
        const h = /href\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(m[3] || '');
        href = h ? decode(h[1] ?? h[2] ?? '') : undefined;
        if (!href || !/^(https?:\/\/|mailto:)/i.test(href)) href = undefined; // only safe link types
      }
      stack.push({ name, style: style === 'link' && !href ? 'noop' : style, href });
    }
  }
  push(src.slice(last));
  return out.filter((x) => x.text !== '');
};

/** the same text without any formatting (for previews / copying) */
export const botHtmlToPlain = (input) => parseBotHtml(input).map((x) => x.text).join('');
