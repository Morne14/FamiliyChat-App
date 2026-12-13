// Shared drawing helpers for desktop boards (same rules as the phone: a stroke's points live in its own box).
export const INK = ['#1d1d1f', '#e5383b', '#1c7ed6', '#2f9e44', '#f08c00', '#7048e8', '#ffffff'];
export const NOTE_COLORS = ['#fff176', '#ffab91', '#a5d6a7', '#90caf9', '#ce93d8', '#f8bbd0'];
export const BACKGROUNDS = [
  { type: 'color', value: '#14161c', name: 'Midnight' }, { type: 'color', value: '#f6f1e7', name: 'Paper' },
  { type: 'color', value: '#e9d8bf', name: 'Cork' }, { type: 'color', value: '#1f3a34', name: 'Forest' },
  { type: 'color', value: '#27304a', name: 'Navy' }, { type: 'color', value: '#f4d9d9', name: 'Blush' },
  { type: 'gradient', value: ['#2a1f3d', '#14161c'], name: 'Dusk' }, { type: 'gradient', value: ['#43cea2', '#185a9d'], name: 'Lagoon' },
  { type: 'dots', value: '#14161c', name: 'Dots' }, { type: 'grid', value: '#f6f1e7', name: 'Grid' },
];

export const parsePts = (s) => String(s || '').split(' ').filter(Boolean)
  .map((p) => { const [x, y] = p.split(','); return [Number(x), Number(y)]; }).filter((p) => isFinite(p[0]) && isFinite(p[1]));

export const smoothPath = (pts) => {
  if (!pts.length) return '';
  if (pts.length === 1) return `M${pts[0][0]} ${pts[0][1]} l0.01 0`;
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) d += ` Q${pts[i][0]} ${pts[i][1]} ${(pts[i][0] + pts[i + 1][0]) / 2} ${(pts[i][1] + pts[i + 1][1]) / 2}`;
  const l = pts[pts.length - 1];
  return d + ` L${l[0]} ${l[1]}`;
};

// is a world point on (or within r of) a stroke?
export const strokeHit = (it, wx, wy, r) => {
  const a = -((it.rot || 0) * Math.PI) / 180, dx = wx - (it.x + it.w / 2), dy = wy - (it.y + it.h / 2);
  const lx = dx * Math.cos(a) - dy * Math.sin(a) + it.w / 2, ly = dx * Math.sin(a) + dy * Math.cos(a) + it.h / 2;
  const d = it.data || {}, vw = d.vw || it.w, vh = d.vh || it.h, kx = vw / it.w, ky = vh / it.h;
  const px = lx * kx, py = ly * ky, rr = r * Math.max(kx, ky) + (d.sw || 4) / 2;
  if (px < -rr || py < -rr || px > vw + rr || py > vh + rr) return false;
  const pts = parsePts(d.pts);
  if (pts.length === 1) return Math.hypot(px - pts[0][0], py - pts[0][1]) <= rr;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[i + 1], sx = x2 - x1, sy = y2 - y1, len2 = sx * sx + sy * sy;
    const t = len2 ? Math.max(0, Math.min(1, ((px - x1) * sx + (py - y1) * sy) / len2)) : 0;
    if (Math.hypot(px - (x1 + t * sx), py - (y1 + t * sy)) <= rr) return true;
  }
  return false;
};

// turn world points into a stroke item (box around the points, points stored inside the box)
export const strokeItem = (id, world, color, sw, z) => {
  const pad = sw;
  const xs = world.map((p) => p[0]), ys = world.map((p) => p[1]);
  const x = Math.min(...xs) - pad, y = Math.min(...ys) - pad;
  const w = Math.max(8, Math.max(...xs) - Math.min(...xs) + pad * 2), h = Math.max(8, Math.max(...ys) - Math.min(...ys) + pad * 2);
  const pts = world.map((p) => `${Math.round((p[0] - x) * 10) / 10},${Math.round((p[1] - y) * 10) / 10}`).join(' ');
  return { id, type: 'stroke', x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), rot: 0, z, data: { pts, vw: Math.round(w), vh: Math.round(h), color, sw } };
};

export const bgStyle = (bg) => {
  const v = bg?.value;
  if (bg?.type === 'gradient' && Array.isArray(v)) return { background: `linear-gradient(160deg, ${v[0]}, ${v[1]})` };
  if (bg?.type === 'dots') return { backgroundColor: v || '#14161c', backgroundImage: 'radial-gradient(rgba(255,255,255,.18) 2px, transparent 2px)', backgroundSize: '40px 40px' };
  if (bg?.type === 'grid') return { backgroundColor: v || '#f6f1e7', backgroundImage: 'linear-gradient(rgba(0,0,0,.09) 1px, transparent 1px), linear-gradient(90deg, rgba(0,0,0,.09) 1px, transparent 1px)', backgroundSize: '48px 48px' };
  return { backgroundColor: typeof v === 'string' ? v : '#14161c' };
};
