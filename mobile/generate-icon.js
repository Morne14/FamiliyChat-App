// Generates the FamilyChat app icon, adaptive foreground, splash and the Android
// launcher resources.
//
// The originals were placeholders (a plain green square with an empty white circle),
// which is why the app showed no recognisable logo. The mark is a speech bubble with
// a house inside — "home" + "chat" — on the app's dark green.
//
// PNGs are encoded by hand (zlib + CRC32) because the project has no image library.
// Everything is supersampled 4x and averaged down, which keeps the curves smooth.
//
// Run:  node generate-icon.js
// Note the Android res/ copies are written directly: a Gradle build does NOT
// regenerate launcher icons from assets/, so editing assets/ alone changes nothing
// on the phone.

const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, 'assets');
const GREEN = [7, 94, 84];   // #075E54, matches @color/iconBackground
const WHITE = [255, 255, 255];
const SS = 4;                // supersampling factor

// ── PNG encoding ────────────────────────────────────────────────────────────
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) { let c = i; for (let j = 0; j < 8; j++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[i] = c; }
  return t;
})();
const crc32 = (buf) => { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
const chunk = (type, data) => {
  const t = Buffer.from(type);
  const len = Buffer.allocUnsafe(4); len.writeUInt32BE(data.length);
  const crc = Buffer.allocUnsafe(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
};
function writePNG(file, w, h, rgba) {
  const raw = Buffer.allocUnsafe((w * 4 + 1) * h);
  let o = 0;
  for (let y = 0; y < h; y++) { raw[o++] = 0; rgba.copy(raw, o, y * w * 4, (y + 1) * w * 4); o += w * 4; }
  const ihdr = Buffer.alloc(13); // zero-filled: bytes 10-12 (compression/filter/interlace) MUST be 0
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  fs.writeFileSync(file, Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]));
}

// ── shape helpers ───────────────────────────────────────────────────────────
const inRoundRect = (x, y, cx, cy, hw, hh, r) => {
  const dx = Math.abs(x - cx) - (hw - r);
  const dy = Math.abs(y - cy) - (hh - r);
  if (dx <= 0 && dy <= 0) return true;
  if (dx > 0 && dy > 0) return dx * dx + dy * dy <= r * r;
  return dx <= 0 ? Math.abs(y - cy) <= hh : Math.abs(x - cx) <= hw;
};
const inCircle = (x, y, cx, cy, r) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
const edge = (px, py, ax, ay, bx, by) => (px - bx) * (ay - by) - (ax - bx) * (py - by);
const inTriangle = (px, py, a, b, c) => {
  const d1 = edge(px, py, a[0], a[1], b[0], b[1]);
  const d2 = edge(px, py, b[0], b[1], c[0], c[1]);
  const d3 = edge(px, py, c[0], c[1], a[0], a[1]);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};

/**
 * Draws the mark.
 *   withBg - paint the green backdrop (launcher icon). false = transparent,
 *            used for the adaptive foreground and the splash.
 *   round  - circular backdrop instead of a rounded square (ic_launcher_round).
 *   scale  - bubble size relative to the canvas.
 */
function render(size, { withBg, scale, round = false }) {
  const S = size * SS;
  const acc = Buffer.alloc(size * size * 4);
  const cx = S / 2, cy = S / 2;
  const u = S * scale;

  // bubble
  const bw = u * 0.5, bh = u * 0.40, br = u * 0.17;
  const byc = cy - u * 0.05;                 // nudged up to leave room for the tail
  // tail anchored on the flat part of the bottom edge so the join is seamless
  const tA = [cx - u * 0.28, byc + bh - u * 0.06];
  const tB = [cx - u * 0.02, byc + bh - u * 0.06];
  const tC = [cx - u * 0.34, byc + bh + u * 0.20];

  // house, punched back to green inside the bubble
  const hw = u * 0.20;
  const roofApex = [cx, byc - u * 0.17];
  const roofL = [cx - hw, byc - u * 0.005];
  const roofR = [cx + hw, byc - u * 0.005];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const px = x * SS + sx + 0.5;
          const py = y * SS + sy + 0.5;
          let c = null;

          if (withBg) {
            const inBg = round
              ? inCircle(px, py, cx, cy, S / 2)
              : inRoundRect(px, py, cx, cy, S / 2, S / 2, S * 0.22);
            if (inBg) c = GREEN;
          }

          const inBubble = inRoundRect(px, py, cx, byc, bw, bh, br)
            || inTriangle(px, py, tA, tB, tC);

          if (inBubble) {
            c = WHITE;
            const roof = inTriangle(px, py, roofApex, roofL, roofR);
            const body = inRoundRect(px, py, cx, byc + u * 0.08, hw * 0.72, u * 0.09, u * 0.02);
            if (roof || body) c = GREEN;
          }

          if (c) { r += c[0]; g += c[1]; b += c[2]; a += 255; }
        }
      }
      const n = SS * SS;
      const i = (y * size + x) * 4;
      if (a > 0) {
        // un-premultiply so edges blend cleanly against any backdrop
        acc[i] = Math.round(r / (a / 255));
        acc[i + 1] = Math.round(g / (a / 255));
        acc[i + 2] = Math.round(b / (a / 255));
        acc[i + 3] = Math.round(a / n);
      }
    }
  }
  return acc;
}

// ── Expo source assets ──────────────────────────────────────────────────────
writePNG(path.join(OUT, 'icon.png'), 1024, 1024, render(1024, { withBg: true, scale: 0.62 }));
writePNG(path.join(OUT, 'adaptive-icon.png'), 1024, 1024, render(1024, { withBg: false, scale: 0.42 }));
writePNG(path.join(OUT, 'splash.png'), 1024, 1024, render(1024, { withBg: false, scale: 0.34 }));
console.log('Expo assets:');
for (const f of ['icon.png', 'adaptive-icon.png', 'splash.png']) {
  console.log('  ' + f.padEnd(20) + fs.statSync(path.join(OUT, f)).size + ' bytes');
}

// ── Android launcher resources ──────────────────────────────────────────────
const RES = path.join(__dirname, 'android', 'app', 'src', 'main', 'res');
const DENSITIES = { mdpi: 108, hdpi: 162, xhdpi: 216, xxhdpi: 324, xxxhdpi: 432 };

if (fs.existsSync(RES)) {
  console.log('');
  console.log('Android launcher resources:');
  for (const [dpi, px] of Object.entries(DENSITIES)) {
    const dir = path.join(RES, 'mipmap-' + dpi);
    if (!fs.existsSync(dir)) continue;
    writePNG(path.join(dir, 'ic_launcher.png'), px, px, render(px, { withBg: true, scale: 0.62 }));
    writePNG(path.join(dir, 'ic_launcher_round.png'), px, px, render(px, { withBg: true, scale: 0.62, round: true }));
    // Foreground sits on @color/iconBackground, masked to Android's centre safe zone
    writePNG(path.join(dir, 'ic_launcher_foreground.png'), px, px, render(px, { withBg: false, scale: 0.42 }));
    console.log('  mipmap-' + dpi.padEnd(8) + ' ' + px + 'x' + px);
  }
}
