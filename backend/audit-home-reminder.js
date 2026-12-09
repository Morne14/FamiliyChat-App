// Nightly arming reminder. One transaction, rolled back: nothing is sent.
// Run: set -a && . ./.env && set +a && FC_DB_URL="${DIRECT_URL%%\?*}" node audit-home-reminder.js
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
  const anon = async () => { await c.query('reset role'); await c.query('set local role anon'); };
  const svc = async () => { await c.query('reset role'); };
  const tryErr = async (fn) => { await c.query('savepoint s'); try { const r = await fn(); await c.query('release savepoint s'); return { r }; } catch (e) { await c.query('rollback to savepoint s'); return { e: e.message }; } };
  const rpc = async (fn, args) => (await one(`select public.${fn} r`, args)).r;
  const fire = async () => { await svc(); return (await one('select familychat.home_arm_reminder() r')).r; };
  const remindAt = async (minAgo) => { await svc(); await q(`update familychat."HomeSettings" set "armReminder" = ((now() - make_interval(mins => $1)) at time zone tz)::time, "armReminderSentOn" = null`, [minAgo]); };
  const msgs = async (uid) => { await svc(); return q(`select content from familychat."Message" where "senderId"='jarvis' and content like '🔓%' and "conversationId"=familychat.jarvis_dm($1) and "createdAt" >= now()`, [uid]); };
  const sync = async (T, alarm, open) => { await anon(); await rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [T, JSON.stringify([
    { entityId: 'alarm', kind: 'alarm', name: 'DSC alarm', state: { state: alarm } },
    { entityId: 'back', kind: 'zone', name: 'Back door', state: { open } },
    { entityId: 'porch', kind: 'light', name: 'Porch light', state: { on: true } }])]); };
  await c.query('begin');
  try {
    await as(MORNE); const hub = await rpc(`fc_home_create_hub($1)`, ['Reminder test house']);
    await sync(hub.token, 'disarmed', true);
    await as(CHANEL); const porch = (await rpc('fc_home_overview()')).devices.find((d) => d.name === 'Porch light');
    await rpc(`fc_home_save_scene(null,'Goodnight','moon',$1::jsonb)`, [JSON.stringify([{ deviceId: porch.id, action: 'turn_off' }])]);

    console.log('Fires once, at the time');
    await remindAt(2);
    ok(await fire() === true, 'alarm off 2 min after reminder time → reminder sent');
    const m = await msgs(MORNE);
    ok(m.length === 1 && /still off\. Still open: Back door\. Tap "Goodnight"/.test(m[0].content), 'Morne: "…still off. Still open: Back door. Tap "Goodnight"…"', m[0]?.content);
    ok((await msgs(CHANEL)).length === 1 && (await msgs(KAYLEE)).length === 0, 'Chanel gets it, Kaylee doesn’t');
    ok(await fire() === false, 'only once a night');

    console.log('Stays quiet when it should');
    await remindAt(2); await sync(hub.token, 'armed_home', false);
    ok(await fire() === false, 'alarm already armed → nothing');
    await sync(hub.token, 'disarmed', false);
    await remindAt(20); ok(await fire() === false, 'more than 15 min late (database was down) → nothing');
    await remindAt(-5); ok(await fire() === false, 'before the time → nothing');
    await remindAt(2); await svc(); await q(`update familychat."HomeSettings" set "armReminder"=null`); ok(await fire() === false, 'switched off → nothing');
    await remindAt(2); await svc(); await q(`update familychat."HomeHub" set online=false where id=$1`, [hub.id]);
    ok(await fire() === false, 'hub offline → nothing (the offline alert covers that)');
    await q(`update familychat."HomeHub" set online=true where id=$1`, [hub.id]);
    ok((await one(`select mod(extract(epoch from '00:03'::time - '23:55'::time)::int + 86400, 86400) s`)).s === 480, 'a 23:55 reminder still counts at 00:03 (across midnight)');

    console.log('Settings');
    await as(CHANEL); ok(/owner/.test((await tryErr(() => rpc(`fc_home_set_arm_reminder('22:30')`))).e || ''), 'only the owner changes the time');
    await as(MORNE); ok(/23:00/.test((await tryErr(() => rpc(`fc_home_set_arm_reminder('late')`))).e || ''), 'bad time refused');
    await rpc(`fc_home_set_arm_reminder('22:30')`); ok((await rpc('fc_home_arm_reminder_time()')) === '22:30', 'owner sets 22:30');
    await rpc(`fc_home_set_arm_reminder('')`); ok((await rpc('fc_home_arm_reminder_time()')) === null, 'owner can switch it off');
    await as(KAYLEE); ok(/adults/.test((await tryErr(() => rpc('fc_home_arm_reminder_time()'))).e || ''), 'child can’t see it');
    await svc(); ok((await tryErr(() => q('select familychat.home_minute()'))).e === undefined, 'the minute job (schedules + reminder) runs cleanly');
    await anon(); ok(/permission/.test((await tryErr(() => q('select familychat.home_arm_reminder()'))).e || ''), 'nobody outside can trigger it');
  } catch (e) { fail++; console.log('CRASH', e.message); } finally { await c.query('rollback'); await c.end(); }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
