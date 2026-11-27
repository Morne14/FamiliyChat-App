// Builds build/icon.ico (and a 512px PNG) from the same house-in-a-speech-bubble
// mark used by the mobile app, so desktop and phone share one logo.
//
// The .ico is written by hand: Windows Vista and later accept PNG-compressed icon
// entries, so each size is just a PNG blob with a directory entry pointing at it.

const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const GREEN = [7, 94, 84];
const WHITE = [255, 255, 255];
const SS = 4;

// ── PNG encoding ────────────────────────────────────────────────────────────
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) { let c = i; for (let j = 0; j < 8; j++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[i] = c; }
  return t;
})();
const crc32 = (b) => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
const chunk = (type, data) => {
  const t = Buffer.from(type);
  const len = Buffer.allocUnsafe(4); len.writeUInt32BE(data.length);
  const crc = Buffer.allocUnsafe(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
};
function pngBuffer(w, h, rgba) {
  const raw = Buffer.allocUnsafe((w * 4 + 1) * h);
  let o = 0;
  for (let y = 0; y < h; y++) { raw[o++] = 0; rgba.copy(raw, o, y * w * 4, (y + 1) * w * 4); o += w * 4; }
  const ihdr = Buffer.alloc(13);           // zero-filled: compression/filter/interlace must be 0
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ── shapes ──────────────────────────────────────────────────────────────────
const inRoundRect = (x, y, cx, cy, hw, hh, r) => {
  const dx = Math.abs(x - cx) - (hw - r);
  const dy = Math.abs(y - cy) - (hh - r);
  if (dx <= 0 && dy <= 0) return true;
  if (dx > 0 && dy > 0) return dx * dx + dy * dy <= r * r;
  return dx <= 0 ? Math.abs(y - cy) <= hh : Math.abs(x - cx) <= hw;
};
const edge = (px, py, ax, ay, bx, by) => (px - bx) * (ay - by) - (ax - bx) * (py - by);
const inTriangle = (px, py, a, b, c) => {
  const d1 = edge(px, py, a[0], a[1], b[0], b[1]);
  const d2 = edge(px, py, b[0], b[1], c[0], c[1]);
  const d3 = edge(px, py, c[0], c[1], a[0], a[1]);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};

function render(size, scale = 0.62) {
  const S = size * SS;
  const acc = Buffer.alloc(size * size * 4);
  const cx = S / 2, cy = S / 2, u = S * scale;
  const bw = u * 0.5, bh = u * 0.40, br = u * 0.17, byc = cy - u * 0.05;
  const tA = [cx - u * 0.28, byc + bh - u * 0.06];
  const tB = [cx - u * 0.02, byc + bh - u * 0.06];
  const tC = [cx - u * 0.34, byc + bh + u * 0.20];
  const hw = u * 0.20;
  const roofApex = [cx, byc - u * 0.17];
  const roofL = [cx - hw, byc - u * 0.005];
  const roofR = [cx + hw, byc - u * 0.005];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const px = x * SS + sx + 0.5, py = y * SS + sy + 0.5;
          let c = null;
          if (inRoundRect(px, py, cx, cy, S / 2, S / 2, S * 0.22)) c = GREEN;
          const inBubble = inRoundRect(px, py, cx, byc, bw, bh, br) || inTriangle(px, py, tA, tB, tC);
          if (inBubble) {
            c = WHITE;
            const roof = inTriangle(px, py, roofApex, roofL, roofR);
            const body = inRoundRect(px, py, cx, byc + u * 0.08, hw * 0.72, u * 0.09, u * 0.02);
            if (roof || body) c = GREEN;
          }
          if (c) { r += c[0]; g += c[1]; b += c[2]; a += 255; }
        }
      }
      const n = SS * SS, i = (y * size + x) * 4;
      if (a > 0) {
        acc[i] = Math.round(r / (a / 255));
        acc[i + 1] = Math.round(g / (a / 255));
        acc[i + 2] = Math.round(b / (a / 255));
        acc[i + 3] = Math.round(a / n);
      }
    }
  }
  return acc;
}

// ── ICO container ───────────────────────────────────────────────────────────
const SIZES = [16, 24, 32, 48, 64, 128, 256];
const pngs = SIZES.map((s) => ({ size: s, buf: pngBuffer(s, s, render(s)) }));

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);            // reserved
header.writeUInt16LE(1, 2);            // type 1 = icon
header.writeUInt16LE(pngs.length, 4);  // image count

let offset = 6 + pngs.length * 16;
const entries = [];
for (const { size, buf } of pngs) {
  const e = Buffer.alloc(16);
  e[0] = size >= 256 ? 0 : size;       // 0 means 256
  e[1] = size >= 256 ? 0 : size;
  e[2] = 0;                            // palette
  e[3] = 0;                            // reserved
  e.writeUInt16LE(1, 4);               // colour planes
  e.writeUInt16LE(32, 6);              // bits per pixel
  e.writeUInt32LE(buf.length, 8);
  e.writeUInt32LE(offset, 12);
  entries.push(e);
  offset += buf.length;
}

const outDir = path.join(__dirname, 'build');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'icon.ico'),
  Buffer.concat([header, ...entries, ...pngs.map((p) => p.buf)]));
fs.writeFileSync(path.join(outDir, 'icon.png'), pngBuffer(512, 512, render(512)));

console.log('build/icon.ico  ' + fs.statSync(path.join(outDir, 'icon.ico')).size + ' bytes  sizes: ' + SIZES.join(', '));
console.log('build/icon.png  ' + fs.statSync(path.join(outDir, 'icon.png')).size + ' bytes  512x512');
