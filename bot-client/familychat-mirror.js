// Bridge between the trading bots' existing Telegram code and FamilyChat. ES module (the trading bots are ESM).
//
// A bot file keeps using its Telegram token as before; this module looks that token up in a private "bridge" file
// (/root/trading-bot/.familychat-bridge.json: { "<first 16 hex of sha256(telegramToken)>": { token, chatId, name } })
// and, if the Telegram bot has a FamilyChat twin, sends the same message there. Nothing here can ever throw into the
// calling bot: a FamilyChat problem must never affect trading code.
import { createRequire } from 'module';
import fs from 'fs';
import crypto from 'crypto';

const require = createRequire(import.meta.url);
const BRIDGE_FILE = process.env.FAMILYCHAT_BRIDGE_FILE || new URL('../.familychat-bridge.json', import.meta.url).pathname;
let FamilyChatBot = null;
let bridge = null;
let loadedAt = 0;
const bots = new Map();

const keyOf = (telegramToken) => crypto.createHash('sha256').update(String(telegramToken || '')).digest('hex').slice(0, 16);

const load = () => {
  if (bridge && Date.now() - loadedAt < 60000) return bridge;
  try { bridge = JSON.parse(fs.readFileSync(BRIDGE_FILE, 'utf8')); } catch { bridge = bridge || {}; }
  loadedAt = Date.now();
  return bridge;
};

/** { token, chatId, name } of the FamilyChat bot that replaces this Telegram token, or null */
export function familyChatFor(telegramToken) {
  try { const e = load()[keyOf(telegramToken)]; return e ? { token: e.token, chatId: e.chatId, name: e.name } : null; } catch { return null; }
}

/** Fire-and-forget copy of an HTML message to the twin FamilyChat bot. Returns true when a twin exists (message queued). */
export function mirrorToFamilyChat(telegramToken, html) {
  try {
    const mode = (process.env.NOTIFY_TRANSPORT || 'telegram').toLowerCase();
    if (mode !== 'both' && mode !== 'familychat') return false; // off unless switched on in .env
    const e = familyChatFor(telegramToken);
    if (!e || html == null || String(html).trim() === '') return false;
    if (!FamilyChatBot) FamilyChatBot = require('./familychat-bot.cjs');
    let b = bots.get(e.token);
    if (!b) { b = new FamilyChatBot(e.token); bots.set(e.token, b); }
    b.sendMessage(e.chatId, String(html), { parse_mode: 'HTML' }).catch((err) => console.error('[FAMILYCHAT] send failed:', err.message));
    return true;
  } catch (err) { console.error('[FAMILYCHAT] mirror error:', err.message); return false; }
}

/** a ready-to-use FamilyChat bot object (same API as node-telegram-bot-api) for this Telegram token, or null */
export function createFamilyChatBot(telegramToken) {
  try {
    const e = familyChatFor(telegramToken);
    if (!e) return null;
    if (!FamilyChatBot) FamilyChatBot = require('./familychat-bot.cjs');
    return { bot: new FamilyChatBot(e.token, { polling: false }), chatId: e.chatId, name: e.name };
  } catch (err) { console.error('[FAMILYCHAT] could not start:', err.message); return null; }
}
