// Zone bypass. One transaction, rolled back: nothing is sent.
// Run: set -a && . ./.env && set +a && FC_DB_URL="${DIRECT_URL%%\?*}" node audit-home-bypass.js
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
  const sync = async (T, alarm, garage, garageBypassed = false) => { await anon(); return rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [T, JSON.stringify([
    { entityId: 'alarm', kind: 'alarm', name: 'House alarm', state: { state: alarm } },
    { entityId: 'z1', kind: 'zone', name: 'Garage door', state: { open: garage, bypassed: garageBypassed }, attrs: { zone: 1 } },
    { entityId: 'z6', kind: 'zone', name: 'Back door', state: { open: false }, attrs: { zone: 6 } },
    { entityId: 'porch', kind: 'light', name: 'Porch light', state: { on: false } }])]); };
  const alerts = async (like) => { await svc(); return Number((await one(`select count(*) n from familychat."Message" where "senderId"='jarvis' and "createdAt" >= now() and content like $1 and "conversationId"=familychat.jarvis_dm($2)`, [like, MORNE])).n); };
  await c.query('begin');
  try {
    await as(MORNE); const hub = await rpc(`fc_home_create_hub($1)`, ['Bypass test house']);
    await as(MORNE); const other = await rpc(`fc_home_create_hub($1)`, ['Other house']);
    await sync(hub.token, 'disarmed', true);
    await anon(); await rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [other.token, JSON.stringify([{ entityId: 'z9', kind: 'zone', name: 'Shed', state: { open: false }, attrs: { zone: 9 } }])]);
    await as(MORNE); const dev = (await rpc('fc_home_overview()')).devices;
    const alarm = dev.find((d) => d.kind === 'alarm' && d.hubId === hub.id), garage = dev.find((d) => d.name === 'Garage door'),
      back = dev.find((d) => d.name === 'Back door'), porch = dev.find((d) => d.name === 'Porch light'), shed = dev.find((d) => d.name === 'Shed');

    console.log('Arming with a bypass');
    let r = await rpc(`fc_home_command($1,'arm_away',$2::jsonb,null)`, [alarm.id, JSON.stringify({ bypass: [garage.id] })]);
    ok(r.status === 'queued', 'arm away + bypass garage → queued');
    await svc(); const cmd = await one('select params from familychat."HomeCommand" where id=$1', [r.id]);
    ok(JSON.stringify(cmd.params.bypass) === '[1]' && cmd.params.bypassNames === 'Garage door', 'hub gets panel zone number 1 (not the device id)', JSON.stringify(cmd.params));
    const ev = await one(`select message from familychat."HomeEvent" where "deviceId"=$1 order by id desc limit 1`, [alarm.id]);
    ok(/arm away \(bypassing Garage door\)/.test(ev.message), 'activity: "House alarm: arm away (bypassing Garage door)"', ev.message);
    await as(MORNE); r = await rpc(`fc_home_command($1,'arm_home',$2::jsonb,null)`, [alarm.id, JSON.stringify({ bypass: [garage.id, back.id, garage.id] })]);
    await svc(); const c2 = await one('select params from familychat."HomeCommand" where id=$1', [r.id]);
    ok(JSON.stringify(c2.params.bypass) === '[1,6]', 'two zones, duplicates removed', JSON.stringify(c2.params));
    await as(MORNE); r = await rpc(`fc_home_command($1,'arm_away','{"bypass":[]}'::jsonb,null)`, [alarm.id]);
    await svc(); ok(JSON.stringify((await one('select params from familychat."HomeCommand" where id=$1', [r.id])).params) === '{}', 'empty bypass list → plain arm');

    console.log('Refused');
    await as(MORNE);
    ok(/only bypass this house/.test((await tryErr(() => rpc(`fc_home_command($1,'arm_away',$2::jsonb,null)`, [alarm.id, JSON.stringify({ bypass: [shed.id] })]))).e || ''), 'a zone from another house → refused');
    ok(/only bypass/.test((await tryErr(() => rpc(`fc_home_command($1,'arm_away',$2::jsonb,null)`, [alarm.id, JSON.stringify({ bypass: [porch.id] })]))).e || ''), 'a light is not a zone → refused');
    ok(/only bypass/.test((await tryErr(() => rpc(`fc_home_command($1,'arm_away',$2::jsonb,null)`, [alarm.id, JSON.stringify({ bypass: ['nope'] })]))).e || ''), 'unknown id → refused');
    r = await rpc(`fc_home_command($1,'disarm',$2::jsonb,'000000')`, [alarm.id, JSON.stringify({ bypass: [garage.id] })]);
    ok(!!r.error, 'disarm still needs the PIN (bypass can’t sneak past it)', JSON.stringify(r));
    await as(KAYLEE); ok(!!(await tryErr(() => rpc(`fc_home_command($1,'arm_away',$2::jsonb,null)`, [alarm.id, JSON.stringify({ bypass: [garage.id] })]))).e, 'Kaylee can’t');

    console.log('Alerts');
    await sync(hub.token, 'armed_away', false, true); await sync(hub.token, 'armed_away', true, true);
    ok(await alerts('⚠️ Garage door opened%') === 0, 'bypassed garage opens while armed → no alert');
    await sync(hub.token, 'armed_away', true, false); await sync(hub.token, 'armed_away', false, false); await sync(hub.token, 'armed_away', true, false);
    ok(await alerts('⚠️ Garage door opened%') === 1, 'not bypassed → alert as before');
    await as(MORNE); const z = (await rpc('fc_home_overview()')).devices.find((d) => d.id === garage.id);
    ok(z.state.bypassed === false, 'overview shows the bypass state to the app');
  } catch (e) { fail++; console.log('  ✗ crashed:', e.message); }
  finally { await c.query('rollback'); await c.end(); }
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
