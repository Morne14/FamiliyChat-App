// Bot accounts: create, token security, send, receive, permissions, rate limit, revoke. Rolled back at the end.
if (!process.env.FC_DB_URL) { console.error('Set FC_DB_URL first.'); process.exit(1); }
const { Client } = require('pg');
const c = new Client({ connectionString: process.env.FC_DB_URL, ssl: { rejectUnauthorized: false } });
const R = []; let n = 0;
const asUser = async (id) => { await c.query('reset role'); await c.query('set local role authenticated'); await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: id, role: 'authenticated' })]); };
const asAnon = async () => { await c.query('reset role'); await c.query('set local role anon'); await c.query("select set_config('request.jwt.claims','{\"role\":\"anon\"}',true)"); };
const t = async (name, fn, fails = false) => {
  const s = 's' + (++n); await c.query('savepoint ' + s);
  try { await fn(); if (fails) { R.push('FAIL  ' + name + '  (should have been refused)'); await c.query('rollback to ' + s); } else { R.push('PASS  ' + name); await c.query('release ' + s); } }
  catch (e) { await c.query('rollback to ' + s); R.push(fails ? 'PASS  ' + name + '  (refused: ' + e.message.slice(0, 55) + ')' : 'FAIL  ' + name + ' -> ' + e.message.slice(0, 140)); }
};
const call = async (f, ...a) => (await c.query(`select public.${f}(${a.map((_, i) => '$' + (i + 1)).join(',')}) r`, a)).rows[0].r;
const ok = (x, m) => { if (!x) throw new Error('assertion: ' + m); };

(async () => {
  await c.connect();
  const us = (await c.query(`select id,name,role from familychat."User" where "isActive" and not "isBot" and email not like '%example.com' order by (role='ADMIN') desc, name`)).rows;
  const [A, B] = us; // Morne (admin), Chanel (member)
  await c.query('begin');
  let bot, token, dm, grp;

  await asUser(B.id);
  await t('a non-admin cannot create a bot', () => call('fc_create_bot', 'Nope', 'nope_bot', null), true);
  await asAnon();
  await t('the public (not logged in) cannot create a bot', () => call('fc_create_bot', 'Nope', 'nope_bot', null), true);

  await asUser(A.id);
  await t('admin creates a bot and gets a token', async () => {
    bot = await call('fc_create_bot', 'Audit Bot', 'audit_bot', 'test bot'); token = bot.token;
    ok(bot.id && token.startsWith(bot.id + ':') && token.length > 50, 'token shape');
  });
  await t('the token is NOT stored (only a hash)', async () => {
    await c.query('reset role');
    const r = (await c.query(`select "tokenHash","tokenHint" from familychat."Bot" where id=$1`, [bot.id])).rows[0];
    ok(!token.includes(r.tokenHash) && r.tokenHash.length === 64 && token.endsWith(r.tokenHint), 'hash only'); await asUser(A.id);
  });
  await t('duplicate username is refused', () => call('fc_create_bot', 'Other', 'audit_bot', null), true);
  await t('invalid username is refused', () => call('fc_create_bot', 'Other', 'A B!', null), true);
  await t('owner sees the bot in their list', async () => { const l = await call('fc_list_bots'); ok(l.some((x) => x.id === bot.id), 'listed'); });
  await asUser(B.id);
  await t('another user does not see it', async () => ok((await call('fc_list_bots')).length === 0, 'invisible'));
  await asUser(A.id);

  await t('start a private chat with the bot (reused the 2nd time)', async () => { dm = (await call('fc_start_bot_chat', bot.id)).id; ok(dm, 'dm'); ok((await call('fc_start_bot_chat', bot.id)).id === dm, 'same dm'); });
  await t('bots do not appear in people search', async () => ok(!(await call('fc_search_users', 'Audit Bot')).some((x) => x.id === bot.id), 'hidden'));
  await t('bots do not appear in the admin family list', async () => ok(!(await call('fc_admin_list_users')).some((x) => x.id === bot.id), 'hidden'));

  // ---- the bot's side (uses only its token)
  await asAnon();
  await t('bot: get_me with the token', async () => { const m = await call('fc_bot_get_me', token); ok(m.username === 'audit_bot' && m.is_bot, 'me'); });
  await t('bot: a wrong token is refused', () => call('fc_bot_get_me', bot.id + ':' + 'a'.repeat(48)), true);
  await t('bot: a made-up token is refused', () => call('fc_bot_get_me', 'garbage'), true);
  await t('bot: sends a formatted message into its chat', async () => { const m = await call('fc_bot_send_message', token, dm, '<b>Trade</b> opened &amp; <code>JP225</code>', 'html', null); ok(m.message_id, 'sent'); });
  await t('bot: cannot send into a chat it is not in', async () => {
    await c.query('reset role'); const other = (await c.query(`select id from familychat."Conversation" where id <> $1 limit 1`, [dm])).rows[0].id; await asAnon();
    await call('fc_bot_send_message', token, other, 'hi', 'plain', null);
  }, true);
  await t('bot: empty message is refused', () => call('fc_bot_send_message', token, dm, '   ', 'plain', null), true);

  await asUser(A.id);
  await t('owner sees the bot message with its format and BOT flag', async () => {
    const m = (await call('fc_get_messages', dm, null, 20)).find((x) => x.content.includes('Trade'));
    ok(m && m.format === 'html' && m.sender.isBot === true, 'format+isBot: ' + JSON.stringify(m && [m.format, m.sender]));
  });
  await t('chat list preview is plain text (no tags)', async () => {
    const conv = (await call('fc_get_conversations')).find((x) => x.id === dm);
    const lm = typeof conv.lastMessage === 'string' ? conv.lastMessage : (conv.lastMessage && conv.lastMessage.content) || JSON.stringify(conv.lastMessage);
    ok(lm && !/<\/?b>|<code>/.test(lm) && lm.includes('Trade opened & JP225'), 'preview: ' + lm);
  });
  await t('participants carry the isBot flag', async () => { const g = await call('fc_get_conversation', dm); ok(g.participants.some((p) => p.user && p.user.isBot === true), 'isBot in participants'); });

  // ---- bot receives
  await t('owner writes to the bot', async () => { await call('fc_send_message', dm, 'TEXT', '/status', null, null, null, null, null, false); });
  await asAnon();
  let upd;
  await t('bot: receives the message with update_id, chat and sender', async () => {
    upd = await call('fc_bot_get_updates', token, 0, 100);
    ok(upd.length === 1 && upd[0].message.text === '/status' && upd[0].message.chat.type === 'private' && upd[0].message.from.name === A.name, JSON.stringify(upd));
  });
  await t('bot: its own messages are not echoed back to it', async () => ok(upd.every((u) => u.message.text !== '<b>Trade</b> opened &amp; <code>JP225</code>'), 'no echo'));
  await t('bot: acknowledging with offset removes it', async () => { const next = Number(upd[0].update_id) + 1; ok((await call('fc_bot_get_updates', token, next, 100)).length === 0, 'drained'); });
  await t('bot: set commands and read them back', async () => { await call('fc_bot_set_commands', token, JSON.stringify([{ command: 'status', description: 'Show status' }])); ok((await call('fc_bot_get_me', token)).commands.length === 1, 'commands'); });
  await t('bot: lists its chats', async () => ok((await call('fc_bot_get_chats', token)).some((x) => x.id === dm), 'chats'));

  // ---- groups: only the owner who is a group admin can add the bot
  await asUser(A.id);
  grp = (await call('fc_create_group', 'AUDIT bot group', [B.id], null)).id;
  await asUser(B.id);
  await t('a non-owner cannot add someone else\'s bot to a group', () => call('fc_add_bot_to_chat', bot.id, grp), true);
  await asUser(A.id);
  await t('owner (group admin) adds the bot to a group', () => call('fc_add_bot_to_chat', bot.id, grp));
  await t('bots cannot be put in Saved messages', async () => { const s = (await call('fc_get_or_create_saved')).id; await call('fc_add_bot_to_chat', bot.id, s); }, true);
  await asAnon();
  await t('bot can now send into the group', async () => { await call('fc_bot_send_message', token, grp, 'hello group', 'plain', null); });
  await asUser(B.id);
  await t('a group member writes; the bot receives it', async () => { await call('fc_send_message', grp, 'TEXT', 'hi bot', null, null, null, null, null, false); });
  await asAnon();
  await t('bot: gets the group message with chat type group', async () => { const u = await call('fc_bot_get_updates', token, 0, 100); ok(u.some((x) => x.message.text === 'hi bot' && x.message.chat.type === 'group'), 'group update'); });

  // ---- limits
  await t('bot: the 61st message in a minute is refused (rate limit)', async () => {
    for (let i = 0; i < 70; i++) await call('fc_bot_send_message', token, grp, 'spam ' + i, 'plain', null);
  }, true);

  // ---- token rotation and revoke
  await asUser(A.id);
  let newToken;
  await t('owner regenerates the token', async () => { newToken = (await call('fc_regenerate_bot_token', bot.id)).token; ok(newToken !== token, 'different'); });
  await asAnon();
  await t('regenerated: the OLD token no longer works', () => call('fc_bot_get_me', token), true);
  await t('regenerated: the NEW token works', async () => ok((await call('fc_bot_get_me', newToken)).id === bot.id, 'new works'));
  await asUser(B.id);
  await t('another user cannot revoke the bot', () => call('fc_revoke_bot', bot.id), true);
  await asUser(A.id);
  await t('owner revokes the bot', () => call('fc_revoke_bot', bot.id));
  await asAnon();
  await t('revoked bot: token no longer works', () => call('fc_bot_get_me', newToken), true);
  await t('revoked bot: cannot send', () => call('fc_bot_send_message', newToken, dm, 'x', 'plain', null), true);

  await c.query('reset role'); await c.query('rollback'); await c.end();
  R.forEach((x) => console.log(x));
  const f = R.filter((x) => x.startsWith('FAIL')).length; console.log(`\n${R.length - f}/${R.length} passed, ${f} failed`);
})().catch(async (e) => { console.error('HARNESS ERROR', e.message); try { await c.query('rollback'); await c.end(); } catch {} process.exit(1); });
