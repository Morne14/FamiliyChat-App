// Proactive Jarvis alerts. One transaction, rolled back: nothing is kept and nobody gets a message.
// To make time-of-day rules testable at any hour, Morne is put in a fixed time zone where it is ~17:00 right now.
// Run: set -a && . ./.env && set +a && FC_DB_URL="${DIRECT_URL%%\?*}" node audit-alerts.js
const { Client } = require('pg');
const MORNE = '3a7b2485-b513-45ff-ab5f-e2569df4ddfd', CHANEL = '518ab05c-493a-4fc5-8f0c-e3ad168089b4', KAYLEE = 'ffd181c6-c4be-442e-87bb-4cb3eb03d049';
let pass = 0, fail = 0;
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra ?? ''); } };
(async () => {
  const c = new Client({ connectionString: process.env.FC_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const q = async (sql, p) => (await c.query(sql, p)).rows;
  const one = async (sql, p) => (await q(sql, p))[0];
  const as = async (uid) => { await c.query('reset role'); await c.query('set local role authenticated'); await c.query(`select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)`, [uid, JSON.stringify({ sub: uid, role: 'authenticated' })]); };
  const sys = async () => { await c.query('reset role'); };
  const tryErr = async (fn) => { await c.query('savepoint s'); try { const r = await fn(); await c.query('release savepoint s'); return { r }; } catch (e) { await c.query('rollback to savepoint s'); return { e: e.message }; } };
  const rpc = async (fn, args) => (await one(`select public.${fn} r`, args)).r;
  const utcH = new Date().getUTCHours();
  let k = 17 - utcH; if (k > 14) k -= 24; if (k < -12) k += 24;
  const TZ = k === 0 ? 'Etc/UTC' : `Etc/GMT${k > 0 ? '-' : '+'}${Math.abs(k)}`;      // Etc/GMT-5 means UTC+5
  const dm = async () => (await one(`select familychat.jarvis_dm($1) v`, [MORNE])).v;
  const since = async (t0) => { await sys(); return (await q(`select content from familychat."Message" where "conversationId"=$1 and "senderId"='jarvis' and "createdAt" >= $2 order by "createdAt"`, [await dm(), t0])).map((r) => r.content); };
  const under = async (id) => { await sys(); return (await q(`select content from familychat."Message" where "conversationId"=$1 and position($2 in content) > 0`, [await dm(), id])).map((r) => r.content).join('\n'); };
  const run = async (force = true) => { await sys(); return (await one(`select familychat.jarvis_alerts_for($1,$2) n`, [MORNE, force])).n; };
  const localDate = async (d) => (await one(`select to_char((now() at time zone $1)::date + $2::int, 'YYYY-MM-DD') d`, [TZ, d])).d;

  await c.query('begin');
  try {
    await c.query(`update familychat."User" set "timeZone"=$1 where id = $2`, [TZ, MORNE]);
    await c.query(`update familychat."User" set "timeZone"='America/Toronto' where id = any($1)`, [[CHANEL, KAYLEE]]);
    await c.query(`delete from familychat."JarvisAlertLog"`);
    await c.query(`delete from familychat."MealPlan"`);
    // start from a clean slate (all rolled back): real open tasks and pending buttons would change the counts below
    await c.query(`update familychat."Task" set "doneAt"=now() - interval '60 days' where "doneAt" is null`);
    await c.query(`update familychat."JarvisAction" set status='cancelled' where "userId"=$1 and status='pending'`, [MORNE]);
    // the daily limit is 10; pretend 5 were already sent today so it is reached during this run
    await c.query(`insert into familychat."JarvisAlertLog"("userId", key, kind, sent) select $1, 'audit-filler-' || g, 'task_soon', true from generate_series(1,5) g`, [MORNE]);
    const now = (await one(`select (now() at time zone $1)::time t`, [TZ])).t;
    console.log(`  (testing at local ${now.slice(0, 5)} in ${TZ})`);

    console.log('Settings');
    await as(MORNE);
    const quiet = await rpc(`fc_jarvis_save_alert_settings($1,$2,$3,$4,$5)`, [true, ['task_soon', 'overdue', 'assigned_done', 'birthday', 'no_dinner', 'budget', 'evening'], '03:00', '03:01',
      (await one(`select to_char((now() at time zone $1)::time - interval '1 minute', 'HH24:MI') t`, [TZ])).t]);
    ok(quiet.alerts === true && quiet.kinds.length === 7 && quiet.quietFrom === '03:00', 'save + read alert settings');
    ok(/HH:MM/.test((await tryErr(() => rpc(`fc_jarvis_save_alert_settings($1,$2,$3,$4,$5)`, [true, [], '25:00', '07:00', '20:00']))).e || ''), 'bad time refused');
    ok(/Unknown alert/.test((await tryErr(() => rpc(`fc_jarvis_save_alert_settings($1,$2,$3,$4,$5)`, [true, ['spam'], '21:00', '07:00', '20:00']))).e || ''), 'unknown alert type refused');

    console.log('Rules');
    const t0 = (await one('select clock_timestamp() t')).t;
    await as(MORNE);
    const list = (await rpc('fc_task_list_save($1,$2,$3)', [null, 'Alert test list', 'PRIVATE'])).id;
    const famList = (await rpc('fc_task_list_save($1,$2,$3)', [null, 'Alert family list', 'FAMILY'])).id;
    const up = (t) => rpc('fc_task_upsert($1,$2::jsonb)', [null, JSON.stringify(t)]);
    const soonAt = (await one(`select now() + interval '30 minutes' t`)).t;
    await up({ listId: list, title: 'Prep slides', dueAt: soonAt, allDay: false, checklist: [{ text: 'outline', done: true }, { text: 'charts' }, { text: 'send' }] });
    await up({ listId: list, title: 'Relaxed thing', dueAt: soonAt, allDay: false });                         // no steps, normal priority → no alert
    await up({ listId: list, title: 'Old bill', dueAt: (await one(`select ((now() at time zone $1)::date - 2)::timestamp at time zone 'UTC' t`, [TZ])).t, allDay: true });
    const gave = await up({ listId: famList, title: 'Pay hydro', assigneeId: CHANEL });
    await as(CHANEL); await rpc('fc_task_set_done($1,$2)', [gave.id, true]); await as(MORNE);
    const bdayDay = await localDate(2);
    await rpc(`fc_cal_save($1,$2,$3,$4,$5,$6,$7)`, [null, 'Mom’s birthday', null, `${bdayDay}T00:00:00Z`, `${bdayDay}T00:00:00Z`, true, 'FAMILY']);
    const memDay = new Date((await localDate(1)) + 'T12:00:00Z');
    await sys(); await c.query(`insert into familychat."JarvisMemory"("userId",fact) values($1,$2)`, [MORNE, `Gran's birthday is ${memDay.getUTCDate()} ${memDay.toLocaleString('en', { month: 'long', timeZone: 'UTC' })}`]);
    await as(MORNE);
    await sys(); const r = (await q(`select id from familychat."Recipe" limit 1`))[0]; await as(MORNE);
    if (r) await rpc('fc_meal_set($1,$2::jsonb)', [null, JSON.stringify({ day: await localDate(0), recipeId: r.id })]);
    const bud = await rpc('fc_fin_create_budget($1,$2)', ['Alert test budget', 'CAD']);
    const budId = typeof bud === 'string' ? bud : bud.id;
    const cat = await rpc('fc_fin_save_category($1,$2,$3,$4,$5,$6)', [budId, null, 'Eating out', '🍔', 'EXPENSE', 10000]);
    const catId = typeof cat === 'string' ? cat : cat.id;
    await rpc('fc_fin_save_txn($1,$2,$3,$4,$5,$6,$7)', [budId, null, catId, 'EXPENSE', 9500, 'pizza', await localDate(0)]);
    await up({ listId: list, title: 'Tomorrow thing', dueAt: (await one(`select ((now() at time zone $1)::date + 1)::timestamp at time zone 'UTC' t`, [TZ])).t, allDay: true });

    const n1 = await run();
    const msgs = await since(t0);
    const has = (re) => msgs.some((m) => re.test(m));
    if (process.env.SHOW) console.log('\n' + msgs.map((m) => m.replace(/ ?\[\[jarvis-action:[^\]]+\]\]/, '  [Approve]')).join('\n---\n') + '\n');
    ok(has(/^⏰ Starting in 3\d min\n• \d\d:\d\d · Prep slides\n\n2 of 3 steps still open\.\n\nTap “Mark done” when finished, or ✏️ to change it\. \[\[jarvis-action:[0-9a-f-]{36}\]\]$/), 'task soon: steps still open');
    ok(!has(/Relaxed thing/), 'task soon: nothing for a normal task with no steps');
    ok(has(/^⚠️ Overdue \(1\)\n• \w{3} \d\d \w{3} · Old bill\n\nTap “Move to tomorrow” to move them all, or ✏️ to tell me what else\. \[\[jarvis-action:[0-9a-f-]{36}\]\]$/), 'overdue: list + Approve button');
    ok(has(/^✅ Done by Chanel\n• Pay hydro$/), 'Chanel finished a task Morne gave her');
    ok(has(/^🎂 Birthday \w+day\n• \w{3} \d\d \w{3} · Mom’s birthday\n\nApprove adds a gift \/ card task for \w+\. \[\[jarvis-action:/), 'calendar birthday in 2 days + gift-task button');
    const capped = (await one(`select count(*)::int n from familychat."JarvisAlertLog" where "userId"=$1 and not sent`, [MORNE])).n;
    ok(n1 === 5 + (has(/^🌙/) ? 1 : 0) && capped >= 1, 'daily limit: stops at 10 a day (+ evening), the rest held back', `sent ${n1}, held ${capped}`);
    ok(has(/^🌙 Tomorrow, [^\n]+\n[\s\S]*✅ Tasks \(\d+\)\n[\s\S]*• All day · Tomorrow thing/), 'evening preview of tomorrow');
    ok(await run() === 0, 'running again sends nothing twice');

    console.log('Budget + memory birthday (limit lifted)');
    await sys(); await c.query(`delete from familychat."JarvisAlertLog" where not sent`);
    await c.query(`update familychat."JarvisAlertLog" set "createdAt" = now() - interval '2 days' where "userId"=$1`, [MORNE]);
    const t1 = (await one('select clock_timestamp() t')).t;
    await run();
    const more = await since(t1);
    ok(more.some((m) => /^💰 Budget 95% used\n• Eating out · 95\.00 of 100\.00 CAD( \([^)]+\))?\n\n\w+ has \d+ days to go\.$/.test(m)), 'budget at 95%', more.join(' | '));
    ok(more.some((m) => /^🎂 Birthday tomorrow\n• \w{3} \d\d \w{3} · Gran's birthday/.test(m)), 'birthday from Jarvis memory', more.join(' | '));
    ok(r ? more.some((m) => /^🍽 Dinner tomorrow\n• Nothing planned yet\n\n/.test(m)) : true, 'no dinner tomorrow (held back by the limit, sent once there was room)', r ? more.join(' | ') : '(no recipe: skipped)');

    console.log('One-tap answers');
    await sys();
    const act = await one(`select id, "expiresAt" > now() + interval '11 hours' long from familychat."JarvisAction" where "userId"=$1 and tool='clear_overdue' and status='pending'`, [MORNE]);
    ok(act && act.long, 'button stays valid for 12 hours');
    await c.query(`update familychat."JarvisAction" set "createdAt" = now() - interval '3 hours' where id=$1`, [act.id]);
    await c.query(`select familychat.jarvis_housekeeping()`);
    ok((await one(`select status from familychat."JarvisAction" where id=$1`, [act.id])).status === 'pending', 'housekeeping leaves a 3-hour-old alert button alone');
    await as(MORNE);
    const d = await rpc('fc_jarvis_decide($1,$2)', [act.id, true]);
    ok(d.status === 'done' && /✅ Moved to tomorrow\n• 1 task$/.test(await under(act.id)), 'Approve moves overdue to tomorrow, says so', JSON.stringify(d));
    await sys();
    const gift = await one(`select id from familychat."JarvisAction" where "userId"=$1 and tool='create_task' and status='pending' limit 1`, [MORNE]);
    await as(MORNE); await rpc('fc_jarvis_decide($1,$2)', [gift.id, true]);
    await sys();
    const giftTask = await one(`select title, priority from familychat."Task" where title like 'Gift / card:%' order by "createdAt" desc limit 1`);
    ok(giftTask && giftTask.priority === 2, 'Approve creates the gift task', JSON.stringify(giftTask));
    ok(/✅ Added to your tasks\n• Gift \/ card: /.test(await under(gift.id)), 'gift confirmation names the task');
    if (process.env.SHOW) console.log('\n' + (await since(t1)).map((m) => m.replace(/ ?\[\[jarvis-action:[^\]]+\]\]/, '  [Approve]')).join('\n---\n') + '\n');

    console.log('Who gets them');
    await c.query(`update familychat."JarvisAlertLog" set "createdAt" = now() - interval '2 days'`);
    await c.query(`insert into familychat."JarvisSettings"("userId", alerts, "quietFrom", "quietTo") values ($1, true, '03:00', '03:01') on conflict ("userId") do update set alerts=true, "quietFrom"='03:00', "quietTo"='03:01'`, [KAYLEE]);
    await c.query(`insert into familychat."JarvisSettings"("userId", alerts) values ($1, false) on conflict ("userId") do update set alerts=false`, [CHANEL]);
    const kid = (await one(`select count(*)::int n from familychat."Message" where "conversationId"=familychat.jarvis_dm($1) and "senderId"='jarvis' and "createdAt" >= clock_timestamp() - interval '1 second'`, [KAYLEE])).n;
    await c.query(`select familychat.jarvis_send_alerts()`);
    ok(!(await one(`select 1 x from familychat."JarvisAlertLog" where "userId"=$1`, [KAYLEE])), 'child: never, even when switched on');
    ok(!(await one(`select 1 x from familychat."JarvisAlertLog" where "userId"=$1`, [CHANEL])), 'Chanel: nothing while her alerts are off');
    await c.query(`update familychat."JarvisSettings" set "quietFrom"=((now() at time zone $2)::time - interval '1 hour'), "quietTo"=((now() at time zone $2)::time + interval '1 hour') where "userId"=$1`, [MORNE, TZ]);
    await c.query(`delete from familychat."JarvisAlertLog" where "userId"=$1`, [MORNE]);
    ok(await run(false) === 0, 'quiet hours: nothing sent');
    await as(CHANEL);
    const ch = await rpc('fc_jarvis_alert_settings()', []);
    ok(ch.alerts === false && ch.kinds.length >= 7, 'Chanel sees her own settings (off, all types ready)');
  } catch (e) { fail++; console.log('  ✗ crashed:', e.message); }
  finally { await c.query('rollback'); await c.end(); }
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
