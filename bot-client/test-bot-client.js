// End-to-end test of familychat-bot.js against the real service, using a throwaway admin + bot (deleted at the end).
// Needs FC_DB_URL (to set up/clean up the throwaway data) and the mobile app's anon key (read from the app source).
if (!process.env.FC_DB_URL) { console.error('Set FC_DB_URL first.'); process.exit(1); }
const fs = require('fs'); const path = require('path'); const { Client } = require('pg');
const FamilyChatBot = require('./familychat-bot');
const KEY = fs.readFileSync(path.join(__dirname, '../mobile/src/lib/supabase.js'), 'utf8').match(/SUPABASE_ANON_KEY =\s*'([^']+)'/)[1];
const db = new Client({ connectionString: process.env.FC_DB_URL, ssl: { rejectUnauthorized: false } });
const R = []; const pass = (n) => R.push('PASS  ' + n); const fail = (n, e) => R.push('FAIL  ' + n + ' -> ' + (e && e.message || e));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = async (name, fn) => { try { await fn(); pass(name); } catch (e) { fail(name, e); } };
const eq = (a, b, m) => { if (a !== b) throw new Error(`${m}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };

const asUser = async (uid, sql, args = []) => {   // run one statement as a logged-in user, committed
  await db.query('begin'); await db.query('set local role authenticated');
  await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: uid, role: 'authenticated' })]);
  try { const r = await db.query(sql, args); await db.query('commit'); return r.rows[0] && r.rows[0].r; } catch (e) { await db.query('rollback'); throw e; }
};

(async () => {
  await db.connect();
  await fetch('https://pzbgpvihuqdhsoseiqko.supabase.co/auth/v1/signup', { method: 'POST', headers: { apikey: KEY, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'zz.sender@example.com', password: 'ZzTest#2026x', data: { name: 'ZZ Tester' } }) });
  const uid = (await db.query("select id from auth.users where email='zz.sender@example.com'")).rows[0].id;
  await db.query(`update familychat."User" set "isActive"=true, role='ADMIN' where id=$1`, [uid]);
  const bot = await asUser(uid, "select public.fc_create_bot('Test Bot','zz_client_test_bot',null) r");
  const dm = (await asUser(uid, 'select public.fc_start_bot_chat($1) r', [bot.id])).id;
  const b = new FamilyChatBot(bot.token, { pollInterval: 1000 });

  await check('getMe', async () => eq((await b.getMe()).username, 'zz_client_test_bot', 'username'));
  await check('getChats lists the private chat', async () => { const c = await b.getChats(); eq(c.some((x) => x.id === dm && x.type === 'private'), true, 'dm listed'); });
  await check('sendMessage with HTML is stored as html', async () => {
    const r = await b.sendMessage(dm, '<b>Trade opened</b> JP225 &amp; more', { parse_mode: 'HTML' });
    const row = (await db.query('select content,format from familychat."Message" where id=$1', [r.message_id])).rows[0];
    eq(row.format, 'html', 'format'); eq(row.content, '<b>Trade opened</b> JP225 &amp; more', 'content');
  });
  await check('sendMessage with no parse_mode is plain (tags stay literal)', async () => {
    const r = await b.sendMessage(dm, 'a <b> b');
    eq((await db.query('select format from familychat."Message" where id=$1', [r.message_id])).rows[0].format, 'plain', 'format');
  });
  await check('Markdown is converted (*bold* _it_ `code`, and < is escaped)', async () => {
    const r = await b.sendMessage(dm, '*Bold* and _it_ and `c` 1<2', { parse_mode: 'Markdown' });
    eq((await db.query('select content from familychat."Message" where id=$1', [r.message_id])).rows[0].content, '<b>Bold</b> and <i>it</i> and <code>c</code> 1&lt;2', 'converted');
  });
  await check('a very long message is split into parts (not rejected)', async () => {
    const before = (await db.query('select count(*) n from familychat."Message" where "conversationId"=$1', [dm])).rows[0].n;
    await b.sendMessage(dm, ('line of text number\n').repeat(400), {});
    const after = (await db.query('select count(*) n from familychat."Message" where "conversationId"=$1', [dm])).rows[0].n;
    eq(Number(after) - Number(before), 3, 'parts');
  });
  await check('a wrong token fails with a permanent error', async () => {
    const bad = new FamilyChatBot(bot.id + ':' + 'b'.repeat(48)); let err; try { await bad.sendMessage(dm, 'x'); } catch (e) { err = e; }
    eq(!!err && err.permanent === true, true, 'permanent error');
  });

  // ---- receiving by polling, like the Telegram command handlers
  const got = []; const cmd = [];
  b.on('message', (m) => got.push(m));
  b.onText(/^\/status\b/, (m) => cmd.push(m.text));
  b.startPolling();
  await sleep(1500);
  await asUser(uid, "select public.fc_send_message($1,'TEXT','/status now',null,null,null,null,null,false) r", [dm]);
  for (let i = 0; i < 12 && got.length === 0; i++) await sleep(1000);
  await check('polling delivers a message to on(\"message\")', async () => {
    eq(got.length, 1, 'count'); eq(got[0].text, '/status now', 'text'); eq(got[0].chat.id, dm, 'chat.id'); eq(got[0].chat.type, 'private', 'chat.type'); eq(typeof got[0].from.first_name, 'string', 'from');
  });
  await check('onText(/^\\/status/) handler fires', async () => eq(cmd[0], '/status now', 'command text'));
  await check('chat.id works the way the trading bots check it (toString compare)', async () => eq(got[0].chat.id.toString() === dm.toString(), true, 'match'));
  await sleep(2500);
  await check('the update is acknowledged and removed from the queue', async () => {
    const n = (await db.query('select count(*) n from familychat."BotUpdate" where "botId"=$1', [bot.id])).rows[0].n; eq(Number(n), 0, 'queue length');
  });
  await check('isPolling is true while running, false after stopPolling', async () => { eq(b.isPolling(), true, 'running'); await b.stopPolling(); eq(b.isPolling(), false, 'stopped'); });
  await check('after revoke the token stops working', async () => {
    await asUser(uid, 'select public.fc_revoke_bot($1) r', [bot.id]);
    let err; try { await b.sendMessage(dm, 'x'); } catch (e) { err = e; } eq(!!err && err.permanent === true, true, 'refused');
  });

  // cleanup
  await db.query(`delete from familychat."Conversation" where id=$1`, [dm]);
  await db.query(`delete from familychat."BotUpdate" where "botId"=$1`, [bot.id]);
  await db.query(`delete from familychat."Bot" where id=$1`, [bot.id]);
  for (const q of ['delete from familychat."User" where id=$1']) await db.query(q, [bot.id]).catch(() => {});
  for (const q of ['delete from familychat."User" where id=$1', 'delete from auth.users where id=$1']) await db.query(q, [uid]).catch(() => {});
  await db.end();
  R.forEach((x) => console.log(x)); const f = R.filter((x) => x.startsWith('FAIL')).length; console.log(`\n${R.length - f}/${R.length} passed, ${f} failed`);
})().catch(async (e) => { console.error('HARNESS ERROR', e.message); try { await db.end(); } catch {} process.exit(1); });
