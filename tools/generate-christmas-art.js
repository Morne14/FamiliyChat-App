// Generates the Christmas theme artwork with Google's Nano Banana (Gemini image model).
// Usage:  set -a && . backend/.env && set +a && node tools/generate-christmas-art.js [name ...]
// Needs GEMINI_API_KEY in backend/.env (never commit it). Prompts contain no personal data.
const fs = require('fs'), path = require('path');
const KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image';   // Nano Banana. Pro: gemini-3-pro-image-preview
if (!KEY) { console.error('Set GEMINI_API_KEY first (backend/.env).'); process.exit(1); }
const OUT = path.join(__dirname, '..', 'mobile', 'assets', 'christmas');
const STYLE = 'Premium cinematic studio quality, rich deep pine-green and cranberry-red with warm gold light, soft bokeh, magical and cozy, family friendly, no text, no letters, no watermark.';
const ART = {
  'chat-bg': { ratio: '9:16', prompt: `A very dark, subtle vertical wallpaper for a chat app: a snowy midnight pine forest with tiny warm string lights far away and gently falling snow. Low contrast, mostly dark green-black so message bubbles stay readable. ${STYLE}` },
  'header-banner': { ratio: '16:9', prompt: `A wide festive banner: a lush pine garland with gold ornaments, red berries and glowing warm fairy lights across the top, dark green background fading to near-black at the bottom. ${STYLE}` },
  'board-bg-1': { ratio: '9:16', prompt: `A cozy Christmas living room at night seen softly out of focus: a glowing decorated tree, fireplace glow, wrapped gifts, warm bokeh lights. Dark and gentle for use behind photos. ${STYLE}` },
  'board-bg-2': { ratio: '9:16', prompt: `A snowy winter village at dusk, deep blue and green sky, glowing windows, falling snow, soft out of focus. Dark and gentle for use behind photos. ${STYLE}` },
  'board-bg-3': { ratio: '9:16', prompt: `Elegant gold and red Christmas ornaments and ribbon on dark green velvet, soft bokeh sparkle, lots of empty space. ${STYLE}` },
  'jarvis-avatar': { ratio: '1:1', prompt: `A friendly glowing round AI assistant orb character wearing a small red Santa hat with a white pom-pom, gold sparkles around it, dark green background, centered, app avatar. ${STYLE}` },
  'splash': { ratio: '9:16', prompt: `A magical Christmas night: a majestic decorated fir tree glowing with golden lights in falling snow, northern lights above, empty space in the middle-bottom for a logo. ${STYLE}` },
};
(async () => {
  const want = process.argv.slice(2), names = want.length ? want : Object.keys(ART);
  for (const n of names) {
    const a = ART[n]; if (!a) { console.log('skip unknown', n); continue; }
    process.stdout.write(`generating ${n} … `);
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY },
      body: JSON.stringify({ contents: [{ parts: [{ text: a.prompt }] }], generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: a.ratio } } }),
    });
    const j = await r.json();
    const part = j.candidates?.[0]?.content?.parts?.find((p) => p.inlineData || p.inline_data);
    const d = part && (part.inlineData || part.inline_data);
    if (!r.ok || !d) { console.log('FAILED', r.status, (j.error?.message || 'no image returned').slice(0, 160)); continue; }
    fs.writeFileSync(path.join(OUT, n + '.png'), Buffer.from(d.data, 'base64'));
    console.log('ok');
  }
})();
