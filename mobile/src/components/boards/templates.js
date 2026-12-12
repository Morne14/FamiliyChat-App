import { newId } from '../../api/boards.api';

// Ready-made starting boards. Items are placed around the middle (0,0) of the board. Goal cards start empty on purpose:
// the template gives the shape, the family fills in the dreams.
export const FONTS = {
  elegant: { name: 'Elegant', family: 'InstrumentSerif', weight: 'normal' },
  bold: { name: 'Bold', family: 'sans-serif-condensed', weight: 'bold' },
  hand: { name: 'Handwritten', family: 'cursive', weight: 'normal' },
  classic: { name: 'Classic', family: 'serif', weight: 'bold' },
  marker: { name: 'Marker', family: 'casual', weight: 'normal' },
  clean: { name: 'Clean', family: 'sans-serif-light', weight: 'normal' },
};
export const BACKGROUNDS = [
  { type: 'color', value: '#14161c', name: 'Midnight' }, { type: 'color', value: '#f6f1e7', name: 'Paper' },
  { type: 'color', value: '#e9d8bf', name: 'Cork' }, { type: 'color', value: '#1f3a34', name: 'Forest' },
  { type: 'color', value: '#27304a', name: 'Navy' }, { type: 'color', value: '#f4d9d9', name: 'Blush' },
  { type: 'gradient', value: ['#2a1f3d', '#14161c'], name: 'Dusk' }, { type: 'gradient', value: ['#ff9a8b', '#ff6a88'], name: 'Sunset' },
  { type: 'gradient', value: ['#43cea2', '#185a9d'], name: 'Lagoon' }, { type: 'gradient', value: ['#f6d365', '#fda085'], name: 'Golden' },
  { type: 'gradient', value: ['#a18cd1', '#fbc2eb'], name: 'Lavender' }, { type: 'gradient', value: ['#0f2027', '#2c5364'], name: 'Deep sea' },
  { type: 'dots', value: '#14161c', name: 'Dots' }, { type: 'grid', value: '#f6f1e7', name: 'Grid' },
];
export const isLightBg = (bg) => {
  const c = bg?.type === 'gradient' ? bg.value?.[0] : bg?.value;
  if (!/^#[0-9a-f]{6}$/i.test(c || '')) return false;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  return (r * 299 + g * 587 + b * 114) / 1000 > 150;
};

const text = (t, x, y, w, size, font = 'elegant', color = '#ffffff', extra = {}) =>
  ({ id: newId(), type: 'text', x, y, w, h: size * 1.5, rot: 0, z: 1, data: { text: t, font, size, color, align: 'center', ...extra } });
const goal = (title, emoji, x, y, steps = [], extra = {}) =>
  ({ id: newId(), type: 'goal', x, y, w: 300, h: 250, rot: 0, z: 2, data: { title, emoji, steps: steps.map((t, i) => ({ id: 's' + i, text: t })), ...extra } });
const sticker = (emoji, x, y, size = 90) => ({ id: newId(), type: 'sticker', x, y, w: size, h: size, rot: 0, z: 3, data: { emoji } });

export const TEMPLATES = [
  { key: 'year', name: 'My year', emoji: '✨', blurb: 'Goals for the year, one board', background: BACKGROUNDS[6],
    make: () => [text(`My ${new Date().getFullYear() + (new Date().getMonth() > 8 ? 1 : 0)}`, -250, -330, 500, 72), goal('Health', '💪', -330, -200, ['Move 3x a week']), goal('Money', '💰', 20, -200), goal('Family', '🏡', -330, 90), goal('Fun', '🎉', 20, 90), sticker('⭐', 250, -330, 80)] },
  { key: 'home', name: 'Dream home', emoji: '🏡', blurb: 'Rooms, ideas and a savings goal', background: BACKGROUNDS[1],
    make: () => [text('Our dream home', -280, -300, 560, 64, 'elegant', '#2a2a2a'), goal('Save the deposit', '🔑', -330, -170, ['Open a savings account'], { money: { targetCents: 5000000, savedCents: 0 } }), sticker('🛋️', 60, -170, 110), sticker('🌿', 200, -90, 90)] },
  { key: 'travel', name: 'Travel', emoji: '✈️', blurb: 'Places to go, with a countdown', background: BACKGROUNDS[8],
    make: () => [text('Where next?', -240, -320, 480, 68, 'hand'), goal('Our big trip', '🌍', -330, -190, ['Pick the dates', 'Book flights'], { money: { targetCents: 600000, savedCents: 0 } }), sticker('🗺️', 60, -190, 110), sticker('📸', 200, -90, 90)] },
  { key: 'health', name: 'Health', emoji: '🥗', blurb: 'Habits and targets', background: BACKGROUNDS[3],
    make: () => [text('Strong & well', -260, -320, 520, 64, 'bold'), goal('Fitness', '🏃', -330, -190, ['Walk 30 min daily']), goal('Eating well', '🥗', 20, -190), sticker('🧘', 250, -320, 80)] },
  { key: 'money', name: 'Money', emoji: '💸', blurb: 'Savings goals, linked to Money', background: BACKGROUNDS[4],
    make: () => [text('Money goals', -240, -320, 480, 64, 'classic'), goal('Emergency fund', '🛟', -330, -190, [], { money: { targetCents: 1000000, savedCents: 0 } }), goal('Holiday fund', '🏖️', 20, -190, [], { money: { targetCents: 300000, savedCents: 0 } })] },
  { key: 'blank', name: 'Blank', emoji: '🖼️', blurb: 'Start from nothing', background: BACKGROUNDS[0], make: () => [] },
];
