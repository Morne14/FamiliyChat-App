// Generates all required Expo assets as valid PNG files
// Colors: FamilyChat dark green #075E54, light green #25D366
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, 'assets');

// ── CRC32 ────────────────────────────────────────────────────────────────────
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function chunk(type, data) {
  const t = Buffer.from(type);
  const len = Buffer.allocUnsafe(4); len.writeUInt32BE(data.length);
  const crc = Buffer.allocUnsafe(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}

// ── PNG builder ───────────────────────────────────────────────────────────────
function makePNG(width, height, drawPixel) {
  const sig = Buffer.from([137,80,78,71,13,10,26,10]);

  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; // RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

  const raw = Buffer.allocUnsafe(height * (1 + width * 4));
  let p = 0;
  for (let y = 0; y < height; y++) {
    raw[p++] = 0; // filter None
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = drawPixel(x, y, width, height);
      raw[p++] = r; raw[p++] = g; raw[p++] = b; raw[p++] = a;
    }
  }

  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

// ── helpers ───────────────────────────────────────────────────────────────────
const GREEN  = [7,  94, 84, 255];   // #075E54
const LGREEN = [37, 211, 102, 255]; // #25D366
const WHITE  = [255,255,255,255];
const TRANS  = [0,  0,  0,   0];

function dist(x, y, cx, cy) { return Math.sqrt((x-cx)**2 + (y-cy)**2); }

// Smooth circle fill helper
function inCircle(x, y, cx, cy, r) { return dist(x,y,cx,cy) <= r; }

// Draw a rounded speech bubble on given canvas size
function speechBubble(x, y, W, H) {
  const cx = W / 2, cy = H * 0.46;
  const R  = W * 0.36;  // bubble radius
  const tail = { x: cx - R * 0.15, yTop: cy + R * 0.55, yBot: cy + R * 1.0, xTip: cx - R * 0.6 };

  // Inside main circle
  if (inCircle(x, y, cx, cy, R)) return WHITE;

  // Tail triangle approximation
  if (y >= tail.yTop && y <= tail.yBot) {
    const progress = (y - tail.yTop) / (tail.yBot - tail.yTop);
    const leftEdge = tail.xTip + progress * (tail.x - tail.xTip);
    const rightEdge = cx - R * 0.05;
    if (x >= leftEdge && x <= rightEdge) return WHITE;
  }

  return null;
}

// ── Icon 1024×1024 ────────────────────────────────────────────────────────────
console.log('Generating icon.png (1024×1024)...');
const iconSize = 1024;
const iconBuf = makePNG(iconSize, iconSize, (x, y, W, H) => {
  // Outer rounded square background — full green
  const cx = W/2, cy = H/2, R = W*0.46;
  // rounded rect: corner radius = W*0.22
  const cr = W * 0.22;
  function inRoundedSquare(px, py) {
    const dx = Math.max(0, Math.abs(px - cx) - (W/2 - cr));
    const dy = Math.max(0, Math.abs(py - cy) - (H/2 - cr));
    return dx*dx + dy*dy <= cr*cr;
  }
  if (!inRoundedSquare(x, y)) return TRANS;
  const bubble = speechBubble(x, y, W, H);
  return bubble || GREEN;
});
fs.writeFileSync(path.join(OUT, 'icon.png'), iconBuf);

// ── Adaptive icon 1024×1024 (foreground, transparent bg) ─────────────────────
console.log('Generating adaptive-icon.png (1024×1024)...');
const adaptBuf = makePNG(iconSize, iconSize, (x, y, W, H) => {
  // Centre area only (Android crops to circle)
  const cx = W/2, cy = H/2, R = W*0.42;
  if (!inCircle(x, y, cx, cy, R)) return TRANS;
  // Green circle with white bubble
  const bubble = speechBubble(x, y, W, H);
  return bubble || GREEN;
});
fs.writeFileSync(path.join(OUT, 'adaptive-icon.png'), adaptBuf);

// ── Splash 1284×2778 ──────────────────────────────────────────────────────────
console.log('Generating splash.png (1284×2778)...');
const splashBuf = makePNG(1284, 2778, (x, y, W, H) => {
  // Full green background
  // Centred bubble scaled up
  const scale = 0.55;
  const bW = W * scale, bH = W * scale;
  const ox = (W - bW) / 2, oy = (H - bH) / 2 - H * 0.04;
  const lx = (x - ox) / scale, ly = (y - oy) / scale;
  if (lx >= 0 && lx < W && ly >= 0 && ly < W) {
    const bubble = speechBubble(lx, ly, W, W);
    if (bubble) return bubble;
  }
  return GREEN;
});
fs.writeFileSync(path.join(OUT, 'splash.png'), splashBuf);

// ── notification.wav — 0.3s gentle tone ──────────────────────────────────────
console.log('Generating notification.wav...');
const sampleRate = 44100;
const duration   = 0.3;
const numSamples = Math.floor(sampleRate * duration);
const wavBuf     = Buffer.allocUnsafe(44 + numSamples * 2);

// RIFF header
wavBuf.write('RIFF', 0); wavBuf.writeUInt32LE(36 + numSamples * 2, 4);
wavBuf.write('WAVE', 8); wavBuf.write('fmt ', 12);
wavBuf.writeUInt32LE(16, 16); wavBuf.writeUInt16LE(1, 20);  // PCM
wavBuf.writeUInt16LE(1, 22);  // mono
wavBuf.writeUInt32LE(sampleRate, 24);
wavBuf.writeUInt32LE(sampleRate * 2, 28); // byte rate
wavBuf.writeUInt16LE(2, 32);  // block align
wavBuf.writeUInt16LE(16, 34); // bits per sample
wavBuf.write('data', 36); wavBuf.writeUInt32LE(numSamples * 2, 40);

// 880 Hz tone with fade-out
for (let i = 0; i < numSamples; i++) {
  const t    = i / sampleRate;
  const fade = Math.max(0, 1 - t / duration);
  const val  = Math.round(Math.sin(2 * Math.PI * 880 * t) * 16000 * fade);
  wavBuf.writeInt16LE(val, 44 + i * 2);
}
fs.writeFileSync(path.join(OUT, 'notification.wav'), wavBuf);

console.log('✓ All assets generated in ./assets/');
