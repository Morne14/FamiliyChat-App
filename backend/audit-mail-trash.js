// Delete on the email dashboard (jarvis-mail-trash.sql). One transaction, rolled back: nothing is kept, and the queued
// call to Google is never sent. With --trial it first applies the SQL file inside that transaction.
// Run: set -a && . ./.env && set +a && node audit-mail-trash.js [--trial]
const fs = require('fs'), path = require('path');
const { Client } = require('pg');
const Z = 'e17db99b-4fec-486f-9a26-36d0da22f08e', OTHER = '518ab05c-493a-4fc5-8f0c-e3ad168089b4';
const MODIFY = 'https://www.googleapis.com/auth/gmail.modify', READ = 'https://www.googleapis.com/auth/gmail.readonly';
let pass = 0, fail = 0;
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra ?? ''); } };

(async () => {
  const c = new Client({ connectionString: (process.env.FC_DB_URL || process.env.DIRECT_URL).split('?')[0], ssl: { rejectUnauthorized: false } });
  await c.connect();
  const one = async (sql, p) => (await c.query(sql, p)).rows[0];
  const sys = () => c.query('reset role');
  const as = async (uid) => { await sys(); await c.query('set local role authenticated'); await c.query(`select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)`, [uid, JSON.stringify({ sub: uid, role: 'authenticated' })]); };
  const tryErr = async (fn) => { await c.query('savepoint s'); try { await fn(); await c.query('release savepoint s'); return ''; } catch (e) { await c.query('rollback to savepoint s'); return e.message; } };

  await c.query('begin');
  try {
    if (process.argv.includes('--trial')) await c.query(fs.readFileSync(path.join(__dirname, '..', 'jarvis-mail-trash.sql'), 'utf8'));
    await c.query(`update familychat."User" set "isActive"=true where id=$1`, [Z]);
    const dm = (await one(`select familychat.jarvis_dm($1) v`, [Z])).v;
    const account = (email, scopes) => c.query(`insert into familychat."GoogleAccount"("userId",email,"tokenEnc",scopes) values ($1,$2,'fake',$3)`, [Z, email, scopes]);
    const action = async (tool, input) => (await one(`insert into familychat."JarvisAction"("userId","conversationId",tool,input,status,"expiresAt") values ($1,$2,$3,$4,'pending',now()+interval '12 hours') returning id`, [Z, dm, tool, JSON.stringify(input)])).id;
    const item = async (email, extra) => action('create_task', { title: 'ZZ mail', email: { id: '18abc', from: 'a@example.com', subject: 'ZZ', ...email }, ...extra });
    const status = async (id) => (await one(`select status from familychat."JarvisAction" where id=$1`, [id])).status;
    const trash = async (id) => tryErr(() => c.query(`select public.fc_mail_trash($1)`, [id]));
    const sent = async () => (await c.query(`select convert_from(body,'UTF8')::jsonb b from net.http_request_queue where convert_from(body,'UTF8') like '%gmail_trash%' and convert_from(body,'UTF8') like $1`, [`%${Z}%`])).rows.map((r) => r.b);

    await account('one@example.com', [READ, MODIFY]);
    const reply = await action('gmail_send', { account: 'one@example.com', to: 'a@example.com', body: 'x' });
    const a = await item({ account: 'one@example.com' }, { replyAction: reply });
    await c.query(`select familychat.jarvis_post($1,$2)`, [dm, `ZZ digest [[jarvis-action:${a}]]`]);

    await as(OTHER);
    ok(/no longer on the list|not active|approval/i.test(await trash(a)), 'someone else cannot delete my email');
    await as(Z);
    let err = await trash(a);
    ok(err === '', 'Delete works', err);
    await sys();
    let q = await sent();
    ok(q.length === 1 && q[0].tool === 'gmail_trash' && q[0].input.ids[0] === '18abc' && q[0].input.account === 'one@example.com', 'exactly one bin request, right email and account', JSON.stringify(q));
    ok(await status(a) === 'cancelled' && await status(reply) === 'cancelled', 'suggestion and drafted reply are both closed');
    ok(/Moving to the Gmail Bin/.test((await one(`select content from familychat."Message" where "conversationId"=$1 and position($2 in content)>0`, [dm, a])).content), 'the chat says it is moving');
    // Google's answer comes back through google_action_done
    const trashId = async (mailId) => (await one(`select id from familychat."JarvisAction" where "userId"=$1 and tool='gmail_trash' and input->>'mail_action'=$2`, [Z, mailId])).id;
    const text = async (id) => (await one(`select content from familychat."Message" where "conversationId"=$1 and position($2 in content)>0 and content like 'ZZ digest%'`, [dm, id])).content;
    await c.query('savepoint g');
    await c.query(`select public.google_action_done($1,$2,$3)`, [Z, `${dm}#${await trashId(a)}`, '🗑️ Moved 1 email to the Bin']);
    ok(/Moved to the Gmail Bin/.test(await text(a)) && await status(a) === 'cancelled', 'Google says yes: chat says Moved');
    await c.query('rollback to savepoint g');
    await c.query(`select public.google_action_done($1,$2,$3)`, [Z, `${dm}#${await trashId(a)}`, "That didn't work: no"]);
    ok(!/Gmail Bin/.test(await text(a)) && await status(a) === 'pending' && await status(reply) === 'pending', 'Google says no: email and draft are back on the list', await text(a));
    await c.query('rollback to savepoint g');
    await as(Z);
    ok(/no longer on the list/.test(await trash(a)), 'a second tap does nothing');
    ok((await one(`select public.fc_mail_widget() r`)).r.every((r) => r.id !== a), 'gone from the dashboard');

    await sys();
    const b = await item({});                       // older suggestion without an account, one account connected
    await as(Z); ok(await trash(b) === '', 'older suggestion: the only account is used');
    await sys(); await account('two@example.com', [READ]);
    const d = await item({}), e = await item({ account: 'two@example.com' });
    await as(Z);
    ok(/which account/.test(await trash(d)), 'two accounts and no record: says so instead of guessing');
    ok(/allow Gmail replies/.test(await trash(e)), 'read-only account: says how to allow it');
    await sys();
    ok(await status(d) === 'pending' && await status(e) === 'pending' && (await sent()).length === 2, 'refused ones stay on the list, nothing sent');

    await c.query(`select public.google_mail_suggest($1, '{}', $2, null, 0, 0, 0)`, [Z, JSON.stringify([{ id: 'zz19', title: 'ZZ new', from: 'b@example.com', subject: 's', account: 'one@example.com' }])]);
    ok((await one(`select input->'email'->>'account' v from familychat."JarvisAction" where "userId"=$1 and input->'email'->>'id'='zz19'`, [Z]))?.v === 'one@example.com', 'new suggestions remember their account');
    ok(!(await one(`select has_function_privilege('anon','public.fc_mail_trash(text)','execute') v`)).v, 'signed-out callers have no access');
  } catch (e) { fail++; console.log('  ✗ crashed:', e.message); }
  finally { await c.query('rollback'); await c.end(); }
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
