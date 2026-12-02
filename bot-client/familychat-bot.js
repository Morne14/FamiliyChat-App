'use strict';
// FamilyChat bot client: the same shape as node-telegram-bot-api for the parts the trading bots use, so switching a
// bot over is mostly changing one require() line. No dependencies, needs Node 18+ (built-in fetch).
//
//   const FamilyChatBot = require('./familychat-bot');
//   const bot = new FamilyChatBot(token, { polling: false });
//   await bot.sendMessage(chatId, '<b>Trade opened</b> JP225', { parse_mode: 'HTML' });
//   bot.on('message', (msg) => { ... msg.chat.id, msg.text, msg.from.first_name ... });
//   bot.startPolling({ restart: false });
//
// chatId is a FamilyChat conversation id (a long string). Find it with bot.getChats() or from msg.chat.id.
const EventEmitter = require('events');

const DEFAULT_URL = 'https://pzbgpvihuqdhsoseiqko.supabase.co';
// the public "anon" key (the same one inside the app); it only allows calling the bot functions, which check the token
const DEFAULT_ANON = process.env.FAMILYCHAT_ANON_KEY
  || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB6YmdwdmlodXFkaHNvc2VpcWtvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY2MjYxODYsImV4cCI6MjA5MjIwMjE4Nn0.VuAQDj-dLnvTLGRtB-3gjLX2ZvTQVOaXGJe03rrHX7M';

const MAX_LEN = 3900; // the server accepts 4000; split long messages below that
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// minimal Markdown -> the HTML subset (*bold*, _italic_, `code`), for bots that use parse_mode: 'Markdown'
const markdownToHtml = (t) => esc(t).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/_([^_\n]+)_/g, '<i>$1</i>');

const splitText = (text) => {
  if (text.length <= MAX_LEN) return [text];
  const out = []; let rest = text;
  while (rest.length > MAX_LEN) {
    let cut = rest.lastIndexOf('\n', MAX_LEN); if (cut < MAX_LEN / 2) cut = MAX_LEN;
    out.push(rest.slice(0, cut)); rest = rest.slice(cut).replace(/^\n/, '');
  }
  if (rest) out.push(rest);
  return out;
};

class FamilyChatBot extends EventEmitter {
  constructor(token, options = {}) {
    super();
    if (!token || !String(token).includes(':')) throw new Error('FamilyChatBot: a bot token is required');
    this.token = String(token);
    this.apiUrl = (options.apiUrl || process.env.FAMILYCHAT_URL || DEFAULT_URL).replace(/\/$/, '');
    this.anonKey = options.anonKey || DEFAULT_ANON;
    this.pollInterval = options.pollInterval || 3000;
    this.timeoutMs = options.timeoutMs || 20000;
    this._textHandlers = [];
    this._polling = false;
    this._offset = 0;
    this._loopPromise = null;
    this._lastOk = 0;
    if (options.polling) this.startPolling();
  }

  async _rpc(fn, params) {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
    try {
      const res = await fetch(`${this.apiUrl}/rest/v1/rpc/${fn}`, {
        method: 'POST', signal: ctl.signal,
        headers: { apikey: this.anonKey, Authorization: `Bearer ${this.anonKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      const body = await res.text();
      let json; try { json = body ? JSON.parse(body) : null; } catch { json = null; }
      if (!res.ok) {
        const err = new Error((json && (json.message || json.error)) || `HTTP ${res.status}`);
        err.code = res.status; err.permanent = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429;
        throw err;
      }
      this._lastOk = Date.now();
      return json;
    } finally { clearTimeout(timer); }
  }

  getMe() { return this._rpc('fc_bot_get_me', { p_token: this.token }); }
  getChats() { return this._rpc('fc_bot_get_chats', { p_token: this.token }); }
  setMyCommands(commands) {
    return this._rpc('fc_bot_set_commands', { p_token: this.token, p_commands: commands.map((c) => ({ command: String(c.command).replace(/^\//, ''), description: c.description || '' })) });
  }

  /** Telegram-style: parse_mode 'HTML' | 'Markdown' | 'MarkdownV2' | undefined (plain). Retries network errors so alerts aren't lost. */
  async sendMessage(chatId, text, options = {}) {
    const mode = (options.parse_mode || '').toLowerCase();
    let body = String(text ?? '');
    let format = 'plain';
    if (mode === 'html') format = 'html';
    else if (mode.startsWith('markdown')) { body = markdownToHtml(body); format = 'html'; }
    let last;
    for (const part of splitText(body)) {
      let attempt = 0;
      for (;;) {
        try {
          last = await this._rpc('fc_bot_send_message', { p_token: this.token, p_conv_id: String(chatId), p_text: part, p_format: format, p_reply_to_id: options.reply_to_message_id ? String(options.reply_to_message_id) : null });
          break;
        } catch (e) {
          attempt += 1;
          if (e.permanent || attempt >= 4) throw e;
          await sleep(500 * 2 ** attempt);
        }
      }
    }
    return last;
  }

  /** bot.onText(/\/status/, (msg, match) => ...) */
  onText(regexp, callback) { this._textHandlers.push({ regexp, callback }); }
  removeTextListener(regexp) { this._textHandlers = this._textHandlers.filter((h) => String(h.regexp) !== String(regexp)); }

  isPolling() { return this._polling && (Date.now() - this._lastOk) < Math.max(60000, this.pollInterval * 10); }

  startPolling() {
    if (this._polling) return Promise.resolve();
    this._polling = true;
    this._loopPromise = this._loop();
    return Promise.resolve();
  }
  async stopPolling() { this._polling = false; try { await this._loopPromise; } catch { /* ignore */ } }

  _toMessage(m) {
    return {
      message_id: m.message_id, date: m.date, text: m.text, type: m.type,
      reply_to_message_id: m.reply_to_message_id || undefined,
      from: { id: m.from.id, is_bot: false, first_name: m.from.first_name || m.from.name, username: m.from.name },
      chat: { id: m.chat.id, type: m.chat.type, title: m.chat.title || undefined },
    };
  }

  async _loop() {
    let backoff = this.pollInterval;
    while (this._polling) {
      try {
        const updates = await this._rpc('fc_bot_get_updates', { p_token: this.token, p_offset: this._offset, p_limit: 100 });
        backoff = this.pollInterval;
        for (const u of updates || []) {
          this._offset = Number(u.update_id) + 1;
          const msg = this._toMessage(u.message);
          try {
            this.emit('message', msg);
            for (const h of this._textHandlers) { const mt = h.regexp.exec(msg.text || ''); if (mt) h.callback(msg, mt); }
          } catch (e) { this.emit('error', e); }
        }
        // acknowledge what we have seen, so the server can forget it, on the next call (the offset does that)
      } catch (e) {
        this.emit('polling_error', e);
        backoff = Math.min(backoff * 2, 60000);
        if (e.permanent) backoff = 60000; // bad/revoked token: don't hammer the server
      }
      await sleep(backoff);
    }
  }
}

module.exports = FamilyChatBot;
module.exports.FamilyChatBot = FamilyChatBot;
