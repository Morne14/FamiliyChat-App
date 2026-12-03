// Creates the 7 trading bots under the real admin account, each with a PRIVATE chat with the admin. Tokens -> a local file only.
const fs = require('fs'); const { Client } = require('pg');
const c = new Client({ connectionString: process.env.FC_DB_URL, ssl: { rejectUnauthorized: false } });
const BOTS = [
  { key: 'DEFAULT', name: 'JP225 Trading Bot', username: 'morne_jp225_trading_bot' },
  { key: 'SOLSIM', name: 'SOL SIM BOT', username: 'jp225scalper_bot' },
  { key: 'JP225N', name: 'JP225 15 Min', username: 'jp225native_bot' },
  { key: 'SIM15', name: 'JPY15', username: 'jpy15_bot' },
  { key: 'HK5015', name: 'JPY/USD', username: 'hk5015_bot' },
  { key: 'SA40X', name: 'SA15', username: 'sa40_bot' },
  { key: 'RFSIM', name: 'BTCNEWSTRATEGY', username: 'btcnewstrategybot' },
];
(async () => {
  await c.connect();
  const admins = (await c.query(`select id from familychat."User" where role='ADMIN' and "isActive" and not "isBot"`)).rows;
  if (admins.length !== 1) throw new Error('expected exactly one admin, found ' + admins.length);
  const me = admins[0].id;
  const existing = (await c.query(`select username from familychat."Bot" where "revokedAt" is null`)).rows.map((r) => r.username);
  const out = {};
  for (const b of BOTS) {
    if (existing.includes(b.username)) { console.log('already exists, skipped:', b.username); continue; }
    await c.query('begin'); await c.query('set local role authenticated');
    await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: me, role: 'authenticated' })]);
    const bot = (await c.query('select public.fc_create_bot($1,$2,$3) r', [b.name, b.username, 'Trading alerts (moved from Telegram)'])).rows[0].r;
    const chat = (await c.query('select public.fc_start_bot_chat($1) r', [bot.id])).rows[0].r;
    await c.query('commit');
    out[b.key] = { name: b.name, username: b.username, token: bot.token, chatId: chat.id };
    console.log('created', b.name.padEnd(20), '@' + b.username);
  }
  const file = process.argv[2];
  const prev = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  fs.writeFileSync(file, JSON.stringify({ ...prev, ...out }, null, 2));
  console.log('saved', Object.keys(out).length, 'new bot(s) to the local secrets file (not printed)');
  await c.end();
})().catch(async (e) => { console.error('FAILED', e.message); try { await c.query('rollback'); await c.end(); } catch {} process.exit(1); });
