// Colour themes for the desktop app. The UI is styled entirely with CSS variables (styles.css), so a theme is just a
// set of values for those variables, applied on <html>. The choice is remembered per computer.
export const PALETTES = {
  classic: { name: 'Classic green', swatch: '#00a884', vars: {} },
  ocean: { name: 'Ocean', swatch: '#4c9be8', vars: {
    '--bg': '#0a141c', '--panel': '#12202b', '--panel-2': '#1e3140', '--hover': '#1e3140', '--accent': '#4c9be8', '--accent-dim': '#0b3c5d',
    '--border': '#1b2b38', '--bubble-own': '#1f4e79', '--bubble-other': '#15242f' } },
  sunset: { name: 'Sunset', swatch: '#ff8a5b', vars: {
    '--bg': '#1a100b', '--panel': '#2a1810', '--panel-2': '#38251b', '--hover': '#38251b', '--accent': '#ff8a5b', '--accent-dim': '#c2410c',
    '--border': '#3a261b', '--bubble-own': '#7a3416', '--bubble-other': '#2b1b13' } },
  midnight: { name: 'Midnight', swatch: '#4c9be8', vars: {
    '--bg': '#0f1419', '--panel': '#1a222c', '--panel-2': '#212b36', '--hover': '#212b36', '--accent': '#4c9be8', '--accent-dim': '#2b5278',
    '--border': '#212b36', '--bubble-own': '#2b5278', '--bubble-other': '#212b36' } },
  violet: { name: 'Violet', swatch: '#a07bff', vars: {
    '--bg': '#120d1f', '--panel': '#20183a', '--panel-2': '#2c2250', '--hover': '#2c2250', '--accent': '#a07bff', '--accent-dim': '#4c2a85',
    '--border': '#2c2250', '--bubble-own': '#4a3485', '--bubble-other': '#21183a' } },
  slate: { name: 'Slate and mint', swatch: '#3ccfb0', vars: {
    '--bg': '#0d1416', '--panel': '#1a2428', '--panel-2': '#25343a', '--hover': '#25343a', '--accent': '#3ccfb0', '--accent-dim': '#263238',
    '--border': '#25343a', '--bubble-own': '#1b5e50', '--bubble-other': '#1a2428' } },
};
export const PALETTE_ORDER = ['classic', 'ocean', 'sunset', 'midnight', 'violet', 'slate'];

const KEY = 'fc-palette';
const ALL_VARS = ['--bg', '--panel', '--panel-2', '--hover', '--accent', '--accent-dim', '--border', '--bubble-own', '--bubble-other'];

export const getPalette = () => {
  try { const p = localStorage.getItem(KEY); return PALETTES[p] ? p : 'classic'; } catch { return 'classic'; }
};

export const applyPalette = (id) => {
  const p = PALETTES[id] || PALETTES.classic;
  const el = document.documentElement;
  ALL_VARS.forEach((v) => el.style.removeProperty(v));
  Object.entries(p.vars).forEach(([k, v]) => el.style.setProperty(k, v));
  try { localStorage.setItem(KEY, PALETTES[id] ? id : 'classic'); } catch {}
};
