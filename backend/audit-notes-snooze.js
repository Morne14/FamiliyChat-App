// Meeting notes button, "In 1 hour" on a task reminder, sending account on the email preview (jarvis-notes-snooze.sql).
// One transaction, rolled back: nothing is kept, sent or paid for. With --trial it first applies the SQL file inside that
// transaction, so it can be tested before it is applied for real.
// Run: set -a && . ./.env && set +a && node audit-notes-snooze.js [--trial]
const fs = require('fs'), path = require('path');
const { Client } = require('pg');
const Z = 'e17db99b-4fec-486f-9a26-36d0da22f08e', OTHER = '518ab05c-493a-4fc5-8f0c-e3ad168089b4';
let pass = 0, fail = 0;
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra ?? ''); } };

(async () => {
  const c = new Client({ connectionString: (process.env.FC_DB_URL || process.env.DIRECT_URL).split('?')[0], ssl: { rejectUnauthorized: false } });
  await c.connect();
  const one = async (sql, p) => (await c.query(sql, p)).rows[0];
  const sys = () => c.query('reset role');
  const as = async (uid) => { await sys(); await c.query('set local role authenticated'); await c.query(`select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)`, [uid, JSON.stringify({ sub: uid, role: 'authenticated' })]); };
  const tryErr = async (fn) => { await c.query('savepoint s'); try { await fn(); await c.query('release savepoint s'); return ''; } catch (e) { await c.query('rollback to savepoint s'); return e.message; } };
  const rpc = async (fn, args) => (await one(`select public.${fn} r`, args)).r;

  await c.query('begin');
  try {
    if (process.argv.includes('--trial')) await c.query(fs.readFileSync(path.join(__dirname, '..', 'jarvis-notes-snooze.sql'), 'utf8'));
    await c.query(`update familychat."User" set "isActive"=true where id=$1`, [Z]);
    const dm = (await one(`select familychat.jarvis_dm($1) v`, [Z])).v;
    const action = async (tool, input) => (await one(`insert into familychat."JarvisAction"("userId","conversationId",tool,input,status,"expiresAt") values ($1,$2,$3,$4,'pending',now()+interval '12 hours') returning id`, [Z, dm, tool, JSON.stringify(input)])).id;
    const post = async (text, id) => c.query(`select familychat.jarvis_post($1,$2)`, [dm, `${text} [[jarvis-action:${id}]]`]);
    const content = async (id) => (await one(`select content from familychat."Message" where "conversationId"=$1 and position($2 in content) > 0 limit 1`, [dm, id])).content;

    console.log('In 1 hour');
    await as(Z);
    const list = (await rpc('fc_task_list_save($1,$2,$3)', [null, 'Snooze test', 'PRIVATE'])).id;
    const task = await rpc('fc_task_upsert($1,$2::jsonb)', [null, JSON.stringify({ listId: list, title: 'Snooze me', dueAt: new Date(Date.now() + 30 * 60000).toISOString(), allDay: false, priority: 3 })]);
    await sys();
    const a1 = await action('update_task', { id: task.id, done: true });
    await post('⏰ Starting in 30 min', a1);
    await as(Z);
    ok(await rpc('fc_jarvis_action_label($1)', [a1]) === 'Mark done', 'label is Mark done');
    await as(OTHER);
    ok(/not found/i.test(await tryErr(() => rpc('fc_jarvis_task_snooze($1)', [a1]))), 'someone else cannot snooze it');
    await as(Z);
    ok((await rpc('fc_jarvis_task_snooze($1)', [a1])).status === 'done', 'snooze works');
    await sys();
    const t = await one(`select round(extract(epoch from "dueAt" - now())/60)::int m, "doneAt" d, title, "listId" l, priority p from familychat."Task" where id=$1`, [task.id]);
    ok(t.m >= 58 && t.m <= 60 && !t.d && t.title === 'Snooze me' && t.l === list && t.p === 3, 'moved one hour, not done, nothing else changed', JSON.stringify(t));
    ok(/⏰ Moved to \d\d:\d\d/.test(await content(a1)), 'the message says the new time');
    await as(Z);
    ok((await rpc('fc_jarvis_task_snooze($1)', [a1])).status === 'done' && (await rpc('fc_jarvis_action_status($1)', [a1])) === 'done', 'tapping twice does nothing more');

    console.log('Meeting notes');
    await sys();
    const a2 = await action('list_tasks', { view: 'mine', meeting: 'Budget planning' });
    const a3 = await action('list_tasks', { view: 'mine' });
    await as(Z);
    ok(await rpc('fc_jarvis_action_label($1)', [a2]) === 'Add meeting notes', 'meeting button label');
    ok(await rpc('fc_jarvis_action_label($1)', [a3]) === 'Show my tasks', 'plain list button unchanged');
    const long = 'Sam to send the budget by Friday. '.repeat(100);      // 3400 characters
    ok(/too long/i.test(await tryErr(() => rpc('fc_jarvis_note($1,$2)', [a3, long]))), 'other notes still stop at 1000');
    const r = await rpc('fc_jarvis_note($1,$2)', [a2, long]);
    ok(r.job, 'long meeting notes accepted and a Jarvis job queued');
    await sys();
    const job = await one(`select prompt from familychat."JarvisJob" where "messageId"=$1`, [r.message]);
    ok(/notes from the meeting "Budget planning"/.test(job?.prompt || ''), 'Jarvis is told they are meeting notes', job?.prompt);
    ok((await one(`select status from familychat."JarvisAction" where id=$1`, [a2])).status === 'done', 'button is used up');
    await as(Z);
    ok(/too long/i.test(await tryErr(() => rpc('fc_jarvis_note($1,$2)', [a2, 'x'.repeat(8001)]))), '8000 character limit');

    console.log('Meeting message and email preview');
    await sys();
    const def = (await one(`select pg_get_functiondef('familychat.jarvis_meeting_alert(text,text,timestamptz,timestamptz,timestamptz)'::regprocedure) d`)).d;
    ok(def.includes("'meeting', v_title") && def.includes('Add meeting notes'), 'meeting-finished message updated');
    const a4 = await action('gmail_send', { to: 'a@example.com', cc: 'b@example.com', account: 'me@example.com', subject: 'Hi', body: 'Hello' });
    await as(Z);
    const p = await rpc('fc_jarvis_email_preview($1)', [a4]);
    ok(p.to === 'a@example.com' && p.cc === 'b@example.com' && p.account === 'me@example.com' && p.body === 'Hello', 'preview has from, to, cc, body', JSON.stringify(p));
    await as(OTHER);
    ok((await rpc('fc_jarvis_email_preview($1)', [a4])) === null, 'nobody else can read it');
  } catch (e) { fail++; console.log('  ✗ crashed:', e.message); }
  finally { await c.query('rollback'); await c.end(); }
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
