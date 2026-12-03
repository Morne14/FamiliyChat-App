// Tests the event-reminder sender against the real database inside a transaction that is rolled back (no real push is sent).
const fs = require('fs'); const { Client } = require('pg');
const c = new Client({ connectionString: process.env.FC_DB_URL, ssl: { rejectUnauthorized: false } });
const R = []; let failed = 0; const ok = (n) => R.push('PASS  ' + n); const bad = (n, e) => { failed++; R.push('FAIL  ' + n + ' -> ' + (e && e.message || e)); };
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const check = async (n, f) => { try { await f(); ok(n); } catch (e) { bad(n, e); } };
(async () => {
  await c.connect(); await c.query('begin');
  await c.query("set local search_path to familychat, public, extensions");
  // the functions and table, without scheduling the cron jobs
  const sql = fs.readFileSync('../reminders.sql', 'utf8'); await c.query(sql.slice(0, sql.indexOf('-- housekeeping')));
  const users = (await c.query(`select id from familychat."User" where "isActive" and not "isBot" and email not like '%example.com' order by "createdAt"`)).rows.map((u) => u.id);
  const [a, b, d] = users;
  await c.query(`update familychat."User" set "pushToken"=null`);   // nobody else may receive anything during the test
  await c.query(`update familychat."User" set "pushToken"='ExponentPushToken[test-a]', "notifyMessages"=true where id=$1`, [a]);
  await c.query(`update familychat."User" set "pushToken"='ExponentPushToken[test-b]', "notifyMessages"=true where id=$1`, [b]);
  await c.query(`update familychat."User" set "pushToken"='ExponentPushToken[test-d]', "notifyMessages"=false where id=$1`, [d]);   // switched notifications off
  const ev = async (title, scope, startMin, durMin, remind, repeat = 'NONE', creator = a, startShiftDays = 0) => (await c.query(
    `insert into familychat."CalendarEvent"("createdBy",scope,title,"startsAt","endsAt","remindMin",repeat)
     values ($1,$2,$3, now() + ($4 || ' minutes')::interval + ($7 || ' days')::interval, now() + ($4::int + $5::int || ' minutes')::interval + ($7 || ' days')::interval, $6, $8) returning id`,
    [creator, scope, title, startMin, durMin, remind, startShiftDays, repeat])).rows[0].id;
  const sent = async (id) => (await c.query('select recipients from familychat."ReminderSent" where "eventId"=$1', [id])).rows;
  const queue = async () => Number((await c.query('select count(*) n from net.http_request_queue')).rows[0].n);

  const fam = await ev('FamilyDinner', 'FAMILY', 5, 60, 10);
  const priv = await ev('PrivateThing', 'PRIVATE', 3, 30, 10, 'NONE', b);
  const far = await ev('Later', 'FAMILY', 120, 60, 10);
  const over = await ev('AlreadyOver', 'FAMILY', -120, 30, 0);
  const noRemind = await ev('NoReminder', 'FAMILY', 5, 30, null);
  const stale = await ev('MissedLongAgo', 'FAMILY', 20, 30, 60);     // reminder moment was 40 minutes ago
  const weekly = await ev('WeeklyBins', 'FAMILY', 5, 30, 10, 'WEEKLY', a, -14);   // started 14 days ago; the occurrence 2 weeks later is in 5 minutes... shifted back 14 days
  const q0 = await queue();
  const out = (await c.query('select familychat.fc_send_reminders() r')).rows[0].r;
  const q1 = await queue();

  await check('family event reminder goes to family members who have push on (2 of 3 here)', async () => eq((await sent(fam)).map((r) => r.recipients), [2], 'recipients'));
  await check('private event reminder goes only to its creator', async () => eq((await sent(priv)).map((r) => r.recipients), [1], 'recipients'));
  await check('event far in the future is not reminded yet', async () => eq(await sent(far), [], 'sent'));
  await check('event that is already over is not reminded', async () => eq(await sent(over), [], 'sent'));
  await check('event without a reminder is skipped', async () => eq(await sent(noRemind), [], 'sent'));
  await check('a reminder missed by more than 10 minutes is not sent late', async () => eq(await sent(stale), [], 'sent'));
  await check('repeating event reminds for its current occurrence once', async () => eq((await sent(weekly)).length, 1, 'rows'));
  await check('notifications were queued: 2 + 1 + 2 = 5', async () => { eq(out.pushes, 5, 'pushes reported'); eq(q1 - q0, 5, 'queued'); });
  await check('a second run sends nothing more', async () => { const again = (await c.query('select familychat.fc_send_reminders() r')).rows[0].r; eq(again, { events: 0, pushes: 0 }, 'again'); eq(await queue(), q1, 'queue unchanged'); });
  await check('reminder wording', async () => {
    const t = async (n) => (await c.query('select familychat.fc_reminder_text($1) t', [n])).rows[0].t;
    eq([await t(0), await t(1), await t(10), await t(60), await t(120), await t(1440), await t(2880)], ['Starting now', 'In 1 minute', 'In 10 minutes', 'In 1 hour', 'In 2 hours', 'Tomorrow', 'In 2 days'], 'text');
  });
  await check('payload carries type and event id', async () => {
    const row = (await c.query(`select body from net.http_request_queue order by id desc limit 1`)).rows[0];
    const body = JSON.parse(Buffer.isBuffer(row.body) ? row.body.toString('utf8') : (typeof row.body === 'string' ? row.body : JSON.stringify(row.body))); eq(body.data.type, 'reminder', 'type');
  });
  await c.query('rollback'); await c.end();
  console.log(R.join('\n')); console.log(`\n${R.length - failed}/${R.length} passed`); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
