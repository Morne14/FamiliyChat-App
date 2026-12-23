// Home security checks. Everything runs in one transaction that is rolled back.
// Run: set -a && . ./.env && set +a && FC_DB_URL="${DIRECT_URL%%\?*}" node audit-home.js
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
  const jarvisMsgs = async (uid, like) => (await one(`select count(*)::int n from familychat."Message" m where m."senderId"='jarvis' and m.content like $2 and m."conversationId"=familychat.jarvis_dm($1)`, [uid, like])).n;

  const states = (over = {}) => [
    { entityId: 'alarm_control_panel.dsc', kind: 'alarm', name: 'DSC alarm', state: { state: over.alarm || 'disarmed' } },
    { entityId: 'binary_sensor.back_door', kind: 'zone', name: 'Back door', room: 'Kitchen', state: { open: !!over.backOpen }, attrs: { zone: 6 } },
    { entityId: 'light.kitchen', kind: 'light', name: 'Kitchen light', room: 'Kitchen', state: { on: false } },
    { entityId: 'climate.ecobee', kind: 'climate', name: 'Thermostat', state: { current: 21, target: 21, mode: 'heat' } },
    { entityId: 'camera.tapo', kind: 'camera', name: 'Driveway', state: {} },
    { entityId: 'lock.front', kind: 'lock', name: 'Front door', state: { locked: true } },
  ];

  await c.query('begin');
  try {
    console.log('Hub pairing');
    await as(CHANEL); ok(/owner/i.test((await tryErr(() => rpc(`fc_home_create_hub($1)`, ['Home']))).e || ''), 'only the owner can add a hub');
    await as(KAYLEE); ok(/adults/i.test((await tryErr(() => rpc(`fc_home_create_hub($1)`, ['Home']))).e || ''), 'child cannot add a hub');
    await as(MORNE); const hub = await rpc(`fc_home_create_hub($1)`, ['Test house']);
    ok(/^[0-9a-f-]{36}\.[0-9a-f]{48}$/.test(hub.token), 'owner gets a hub token (shown once)');
    await svc(); ok(!JSON.stringify(await one(`select * from familychat."HomeHub" where id=$1`, [hub.id])).includes(hub.token.split('.')[1]), 'only a hash of the token is stored');
    const T = hub.token;

    console.log('Bridge token');
    await anon();
    ok(/Invalid hub token/.test((await tryErr(() => rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [hub.id + '.wrong', '[]']))).e || ''), 'wrong secret rejected');
    ok(/Invalid hub token/.test((await tryErr(() => rpc(`fc_home_bridge_sync($1,$2::jsonb)`, ['', '[]']))).e || ''), 'empty token rejected');
    const s1 = await rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [T, JSON.stringify(states())]);
    ok(s1.devices === 6 && s1.commands.length === 0, 'bridge registers 6 devices, no commands yet');
    await svc(); ok((await one(`select online from familychat."HomeHub" where id=$1`, [hub.id])).online, 'hub marked online');

    console.log('Who can see the house');
    await as(KAYLEE); ok(/adults/i.test((await tryErr(() => rpc('fc_home_overview()'))).e || ''), 'child cannot see the house');
    await as(CHANEL); const ov = await rpc('fc_home_overview()');
    ok(ov.devices.length === 6 && ov.hubs.find((h) => h.id === hub.id).online && !ov.isOwner && !ov.hasPin, 'adult sees devices; not owner; no PIN yet');
    const dev = Object.fromEntries(ov.devices.map((d) => [d.kind, d]));

    console.log('Commands');
    let r = await rpc(`fc_home_command($1,'turn_on','{}'::jsonb,null)`, [dev.light.id]);
    ok(r.status === 'queued', 'adult can switch a light on');
    ok(/can't do/.test((await tryErr(() => rpc(`fc_home_command($1,'disarm','{}'::jsonb,null)`, [dev.light.id]))).e || ''), 'invalid action for a device is refused');
    ok(/between 10 and 30/.test((await tryErr(() => rpc(`fc_home_command($1,'set_temperature','{"target":45}'::jsonb,null)`, [dev.climate.id]))).e || ''), 'silly thermostat value refused');
    r = await rpc(`fc_home_command($1,'set_temperature','{"target":21.3}'::jsonb,null)`, [dev.climate.id]);
    ok(r.status === 'queued', 'thermostat change queued');
    await as(KAYLEE); ok(!!(await tryErr(() => rpc(`fc_home_command($1,'turn_on','{}'::jsonb,null)`, [dev.light.id]))).e, 'child cannot send commands');

    console.log('PIN');
    await as(CHANEL);
    ok((await rpc(`fc_home_command($1,'disarm','{}'::jsonb,null)`, [dev.alarm.id])).error === 'Set your security PIN first', 'disarm needs a PIN to be set');
    ok(/too easy/.test((await tryErr(() => rpc(`fc_home_set_pin(null,'111111')`))).e || ''), 'weak PIN refused');
    ok(/6 digits/.test((await tryErr(() => rpc(`fc_home_set_pin(null,'12ab')`))).e || ''), 'non-6-digit PIN refused');
    await rpc(`fc_home_set_pin(null,'482913')`);
    await svc(); ok(!(await one(`select "pinHash" from familychat."HomePin" where "userId"=$1`, [CHANEL])).pinHash.includes('482913'), 'PIN stored hashed');
    await as(CHANEL);
    ok(/Current PIN is wrong/.test((await tryErr(() => rpc(`fc_home_set_pin('000000','739184')`))).e || ''), "can't change PIN without the current one");
    ok((await rpc(`fc_home_command($1,'disarm','{}'::jsonb,'999999')`, [dev.alarm.id])).error === 'Wrong PIN', 'wrong PIN refused');
    ok((await rpc(`fc_home_command($1,'disarm','{}'::jsonb,'482913')`, [dev.alarm.id])).status === 'queued', 'right PIN disarms');
    await as(MORNE); await rpc(`fc_home_set_pin(null,'615204')`);
    ok((await rpc(`fc_home_command($1,'disarm','{}'::jsonb,'482913')`, [dev.alarm.id])).error === 'Wrong PIN', "someone else's PIN doesn't work for you");
    await as(CHANEL);
    for (let i = 0; i < 5; i++) await rpc(`fc_home_command($1,'unlock','{}'::jsonb,'000001')`, [dev.lock.id]);
    r = await rpc(`fc_home_command($1,'unlock','{}'::jsonb,'482913')`, [dev.lock.id]);
    ok(r.error === 'PIN locked for 15 minutes', '5 wrong tries lock the PIN, even the right one is refused', JSON.stringify(r));
    await svc(); ok(await jarvisMsgs(MORNE, '🔐%') === 1, 'PIN lockout alerts the adults');
    await as(CHANEL); ok((await rpc('fc_home_overview()')).pinLockedUntil, 'app sees the lock');
    ok((await rpc(`fc_home_command($1,'arm_away','{}'::jsonb,null)`, [dev.alarm.id])).status === 'queued', 'arming needs no PIN even when locked');

    console.log('Bridge gets the commands');
    await anon(); const s2 = await rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [T, JSON.stringify(states())]);
    const acts = s2.commands.map((x) => x.entityId + ':' + x.action);
    ok(acts.includes('light.kitchen:turn_on') && acts.includes('climate.ecobee:set_temperature') && acts.includes('alarm_control_panel.dsc:arm_away'), 'bridge receives queued commands', acts.join(','));
    ok(!acts.includes('alarm_control_panel.dsc:disarm'), 'a newer alarm command replaced the older disarm');
    ok(s2.commands.find((x) => x.action === 'set_temperature').params.target === 21.5, 'temperature rounded to 0.5');
    ok((await rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [T, JSON.stringify(states())])).commands.length === 0, 'commands are handed over once');
    await rpc(`fc_home_bridge_result($1,$2,false,'{"error":"HA timeout"}'::jsonb)`, [T, s2.commands[0].id]);
    await svc(); ok((await one(`select status from familychat."HomeCommand" where id=$1`, [s2.commands[0].id])).status === 'failed', 'failed command recorded');

    console.log('Alarm events + alerts');
    await anon(); await rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [T, JSON.stringify(states({ alarm: 'armed_away' }))]);
    await rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [T, JSON.stringify(states({ alarm: 'armed_away', backOpen: true }))]);
    await svc();
    ok(await jarvisMsgs(CHANEL, '⚠️ Back door opened while the alarm is armed (away)%') === 1, 'zone opened while armed → alert to adults');
    ok(await jarvisMsgs(KAYLEE, '⚠️%') === 0, 'child is not alerted');
    await anon(); await rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [T, JSON.stringify(states({ alarm: 'triggered', backOpen: true }))]);
    await svc(); ok(await jarvisMsgs(MORNE, '🚨 ALARM at home! Last opened: Back door%') === 1, 'alarm triggered → 🚨 alert naming the zone');
    await as(MORNE); const ev = (await rpc('fc_home_overview()')).events.map((e) => e.message);
    ok(ev.includes('Alarm: ALARM') && ev.includes('Back door opened') && ev.some((m) => /Kitchen light: turn on/.test(m)), 'activity log has alarm, zone and who did what');

    console.log('Cameras');
    await svc(); await q(`update familychat."HomeCommand" set status='done' where action='snapshot' and status in ('queued','sent')`);   // the alarm above already asked for an alert picture
    await as(CHANEL); await rpc(`fc_home_request_snapshot($1)`, [dev.camera.id]); await rpc(`fc_home_request_snapshot($1)`, [dev.camera.id]);
    await anon(); const s3 = await rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [T, JSON.stringify(states({ alarm: 'triggered', backOpen: true }))]);
    ok(s3.commands.filter((x) => x.action === 'snapshot').length === 1, 'repeated snapshot requests are merged');
    ok(/JPEG/.test((await tryErr(() => rpc(`fc_home_bridge_snapshot($1,'camera.tapo',$2)`, [T, Buffer.from('not a jpeg').toString('base64')]))).e || ''), 'non-JPEG upload refused');
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)]);  // > 76 base64 chars
    await rpc(`fc_home_bridge_snapshot($1,'camera.tapo',$2)`, [T, jpeg.toString('base64')]);
    await as(CHANEL); ok((await rpc(`fc_home_snapshot($1)`, [dev.camera.id])).jpeg === jpeg.toString('base64'), 'adult can view the snapshot');
    await as(KAYLEE); ok(!!(await tryErr(() => rpc(`fc_home_snapshot($1)`, [dev.camera.id]))).e, 'child cannot view cameras');

    console.log('Owner tools, hub offline, Jarvis');
    await as(CHANEL); ok(/owner/.test((await tryErr(() => rpc(`fc_home_update_device($1,'X',null,false)`, [dev.light.id]))).e || ''), 'only owner renames devices');
    await as(MORNE); await rpc(`fc_home_update_device($1,'Kitchen pendants','Kitchen',false)`, [dev.light.id]);
    await anon(); await rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [T, JSON.stringify(states())]);
    await svc(); ok((await one(`select name from familychat."HomeDevice" where id=$1`, [dev.light.id])).name === 'Kitchen pendants', "bridge doesn't overwrite a name set in the app");
    await c.query(`update familychat."HomeHub" set "lastSeenAt"=now()-interval '3 minutes' where id=$1`, [hub.id]);
    await q('select familychat.home_watchdog()');
    ok(await jarvisMsgs(CHANEL, '📴%') === 1, 'hub silent 2+ min → offline alert');
    await as(CHANEL); ok((await rpc(`fc_home_command($1,'turn_off','{}'::jsonb,null)`, [dev.light.id])).error === 'The home hub is offline', 'commands refused while offline');
    await svc(); const okBefore = await jarvisMsgs(CHANEL, '✅%');   // earlier real messages don't count
    await anon(); await rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [T, JSON.stringify(states())]);
    await svc(); ok(await jarvisMsgs(CHANEL, '✅%') - okBefore === 1, 'back online → alert');
    const hs = (await one('select familychat.jarvis_home_status() r')).r;
    ok(hs.alarm === 'Disarmed' && hs.hubs.some((h) => h.name === 'Test house' && h.online), "Jarvis's home_status reads the real house", JSON.stringify(hs).slice(0, 120));
    await c.query(`update familychat."HomeCommand" set "createdAt"=now()-interval '2 minutes', status='queued' where "deviceId"=$1`, [dev.lock.id]);
    await anon(); const s4 = await rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [T, JSON.stringify(states())]);
    ok(!s4.commands.some((x) => x.entityId === 'lock.front'), 'commands older than 60 s are never delivered');

    console.log('Lockdown');
    for (const role of ['anon', 'authenticated']) {
      await svc(); await c.query(`set local role ${role}`);
      for (const t of ['HomeHub', 'HomeDevice', 'HomePin', 'HomeSnapshot', 'HomeCommand'])
        ok(!!(await tryErr(() => q(`select * from familychat."${t}" limit 1`))).e, `${role} cannot read ${t}`);
    }
    await svc(); await c.query('set local role anon');
    ok(!!(await tryErr(() => rpc('fc_home_overview()'))).e, 'anon cannot call app RPCs');
    ok(!!(await tryErr(() => q(`select familychat.home_alert('x')`))).e, 'anon cannot send alerts');
    await svc();
  } catch (e) { fail++; console.log('CRASH', e.message); }
  await c.query('rollback');
  await c.end();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
