// Scenes and schedules. One transaction, rolled back: nothing reaches the real house or anyone's phone.
// Run: set -a && . ./.env && set +a && FC_DB_URL="${DIRECT_URL%%\?*}" node audit-home-automation.js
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
  const queued = async (hub) => { await svc(); return q(`select d.name, c.action, c.params, c."userId" from familychat."HomeCommand" c join familychat."HomeDevice" d on d.id=c."deviceId" where d."hubId"=$1 and c.status='queued' order by d.name`, [hub]); };
  const clearQ = async () => { await svc(); await q(`update familychat."HomeCommand" set status='done' where status='queued'`); };
  const saveSched = (a) => rpc(`fc_home_save_schedule($1,$2,$3,$4::jsonb,$5,$6,$7,$8::int[],$9)`,
    [a.id || null, a.name, a.scene || null, JSON.stringify(a.actions || []), a.kind || 'time', a.time || null, a.offset || 0, a.days || [0, 1, 2, 3, 4, 5, 6], a.enabled ?? true]);

  await c.query('begin');
  try {
    await as(MORNE); const hub = await rpc(`fc_home_create_hub($1)`, ['Automation test house']);
    await anon(); await rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [hub.token, JSON.stringify([
      { entityId: 'alarm', kind: 'alarm', name: 'DSC alarm', state: { state: 'disarmed' } },
      { entityId: 'porch', kind: 'light', name: 'Porch light', state: { on: false } },
      { entityId: 'tree', kind: 'switch', name: 'Christmas tree', state: { on: false } },
      { entityId: 'ecobee', kind: 'climate', name: 'Thermostat', state: { current: 21, target: 21, mode: 'heat' } },
      { entityId: 'front', kind: 'lock', name: 'Front door', state: { locked: true } },
    ])]);
    await svc(); const D = Object.fromEntries((await q(`select "entityId", id from familychat."HomeDevice" where "hubId"=$1`, [hub.id])).map((r) => [r.entityId, r.id]));
    const goodnight = [{ deviceId: D.alarm, action: 'arm_home' }, { deviceId: D.porch, action: 'turn_off' }, { deviceId: D.tree, action: 'turn_off' },
      { deviceId: D.ecobee, action: 'set_temperature', params: { target: 19.2 } }, { deviceId: D.front, action: 'lock' }];

    console.log('Who can use it');
    await as(KAYLEE); ok(/adults/.test((await tryErr(() => rpc('fc_home_automations()'))).e || ''), 'child cannot see scenes');
    ok(/adults/.test((await tryErr(() => rpc(`fc_home_save_scene(null,'x',null,$1::jsonb)`, [JSON.stringify(goodnight)]))).e || ''), 'child cannot make a scene');
    await anon(); ok(/permission/.test((await tryErr(() => rpc('fc_home_automations()'))).e || ''), 'not signed in: refused');
    ok(/permission/.test((await tryErr(() => q('select familychat.home_run_schedules()'))).e || ''), 'nobody outside can trigger the runner');

    console.log('Scenes');
    await as(CHANEL);
    const g = await rpc(`fc_home_save_scene(null,'Goodnight','moon',$1::jsonb)`, [JSON.stringify(goodnight)]);
    ok(!!g.id, 'adult creates "Goodnight"');
    ok(/can't disarm the alarm/.test((await tryErr(() => rpc(`fc_home_save_scene(null,'Bad','x',$1::jsonb)`, [JSON.stringify([{ deviceId: D.alarm, action: 'disarm' }])]))).e || ''), 'a scene can never disarm');
    ok(/can't unlock a door/.test((await tryErr(() => rpc(`fc_home_save_scene(null,'Bad','x',$1::jsonb)`, [JSON.stringify([{ deviceId: D.front, action: 'unlock' }])]))).e || ''), 'a scene can never unlock');
    ok(/can't arm away/.test((await tryErr(() => rpc(`fc_home_save_scene(null,'Bad','x',$1::jsonb)`, [JSON.stringify([{ deviceId: D.porch, action: 'arm_away' }])]))).e || ''), 'nonsense action refused');
    ok(/between 10 and 30/.test((await tryErr(() => rpc(`fc_home_save_scene(null,'Bad','x',$1::jsonb)`, [JSON.stringify([{ deviceId: D.ecobee, action: 'set_temperature', params: { target: 40 } }])]))).e || ''), 'silly temperature refused');
    ok(/at least one/.test((await tryErr(() => rpc(`fc_home_save_scene(null,'Empty','x','[]'::jsonb)`))).e || ''), 'empty scene refused');
    ok(/no longer exists/.test((await tryErr(() => rpc(`fc_home_save_scene(null,'Bad','x',$1::jsonb)`, [JSON.stringify([{ deviceId: 'nope', action: 'turn_on' }])]))).e || ''), 'unknown device refused');
    let au = await rpc('fc_home_automations()');
    ok(au.scenes.some((s) => s.name === 'Goodnight' && s.actions[3].params.target === 19), 'scene saved, temperature rounded to 19°');

    const r = await rpc(`fc_home_run_scene($1)`, [g.id]);
    let qd = await queued(hub.id);
    ok(r.queued === 5 && qd.length === 5 && qd.every((x) => x.userId === CHANEL), 'running it queues all 5 actions as Chanel', JSON.stringify(r));
    ok(qd.find((x) => x.name === 'DSC alarm').action === 'arm_home' && qd.find((x) => x.name === 'Thermostat').params.target === 19, 'arm stay + heat 19°');
    await svc(); ok((await one(`select message from familychat."HomeEvent" where "hubId"=$1 order by id desc limit 1`, [hub.id])).message === '▶ Goodnight', 'activity log says "▶ Goodnight"');

    console.log('Offline hub');
    await clearQ(); await q(`update familychat."HomeHub" set online=false where id=$1`, [hub.id]);
    await as(CHANEL); const r2 = await rpc(`fc_home_run_scene($1)`, [g.id]);
    ok(r2.queued === 0 && r2.skipped.length === 5 && /hub offline/.test(r2.skipped[0]), 'offline: nothing queued, says why');
    await svc(); await q(`update familychat."HomeHub" set online=true where id=$1`, [hub.id]);

    console.log('Schedules');
    await clearQ(); await as(MORNE);
    ok(/23:00/.test((await tryErr(() => saveSched({ name: 'x', actions: [{ deviceId: D.porch, action: 'turn_off' }], time: '25:00' }))).e || ''), 'bad time refused');
    ok(/at least one day/.test((await tryErr(() => saveSched({ name: 'x', actions: [{ deviceId: D.porch, action: 'turn_off' }], time: '23:00', days: [] }))).e || ''), 'no days refused');
    ok(/can't disarm/.test((await tryErr(() => saveSched({ name: 'x', actions: [{ deviceId: D.alarm, action: 'disarm' }], time: '07:00' }))).e || ''), 'a schedule can never disarm');
    const sun = await saveSched({ name: 'Porch on at sunset', actions: [{ deviceId: D.porch, action: 'turn_on' }], kind: 'sunset', offset: 15 });
    au = await rpc('fc_home_automations()');
    const sunMs = new Date(au.sun.sunset).getTime(), nextMs = new Date(sun.nextRunAt).getTime();
    ok(Math.abs((nextMs - sunMs) / 60000 - 15) < 1 || (nextMs - sunMs) / 3600000 > 20, 'sunset +15 min: next run is 15 min after sunset', `${au.sun.sunset} → ${sun.nextRunAt}`);
    const tree = await saveSched({ name: 'Tree on', actions: [{ deviceId: D.tree, action: 'turn_on' }], time: '17:00' });
    const night = await saveSched({ name: 'Goodnight at 23:00', scene: g.id, time: '23:00' });
    await svc(); await q('select familychat.home_run_schedules()');
    ok((await queued(hub.id)).length === 0, 'a schedule saved just now does not fire straight away for a time already passed');

    // make "Tree on" due one minute ago (in the house's time zone)
    const due = async (id) => q(`update familychat."HomeSchedule" set "atKind"='time', "atTime"=((now() - interval '1 minute') at time zone 'America/Toronto')::time, "lastRunAt"=now() - interval '1 day', days='{0,1,2,3,4,5,6}' where id=$1`, [id]);
    await due(tree.id);
    await q('select familychat.home_run_schedules()');
    qd = await queued(hub.id);
    ok(qd.length === 1 && qd[0].name === 'Christmas tree' && qd[0].action === 'turn_on' && qd[0].userId === null, 'due schedule fires: tree on (by the schedule, not a person)');
    await q('select familychat.home_run_schedules()');
    ok((await queued(hub.id)).length === 1, 'it fires only once');
    ok((await one(`select message from familychat."HomeEvent" where "hubId"=$1 order by id desc limit 1`, [hub.id])).message === '⏰ Tree on', 'activity log says "⏰ Tree on"');

    await clearQ(); await due(night.id); await q('select familychat.home_run_schedules()');
    ok((await queued(hub.id)).length === 5, 'a schedule can run a scene (Goodnight: 5 actions)');

    await clearQ(); await due(tree.id); await q(`update familychat."HomeSchedule" set enabled=false where id=$1`, [tree.id]);
    await q('select familychat.home_run_schedules()');
    ok((await queued(hub.id)).length === 0, 'switched-off schedule does not fire');
    await due(tree.id); await q(`update familychat."HomeSchedule" set days=array[(extract(dow from now() at time zone 'America/Toronto')::int + 3) % 7] where id=$1`, [tree.id]);
    await q(`update familychat."HomeSchedule" set enabled=true where id=$1`, [tree.id]);
    await q('select familychat.home_run_schedules()');
    ok((await queued(hub.id)).length === 0, 'not on today’s weekday: does not fire');

    await due(tree.id); await q(`update familychat."HomeSchedule" set "atTime"=((now() - interval '30 minutes') at time zone 'America/Toronto')::time where id=$1`, [tree.id]);
    await q('select familychat.home_run_schedules()');
    ok((await queued(hub.id)).length === 0, 'missed by more than 10 minutes (e.g. database was down): skipped, not run late');

    console.log('Removed device');
    await due(tree.id); await q(`delete from familychat."HomeDevice" where id=$1`, [D.tree]);
    await due(sun.id); await q(`update familychat."HomeSchedule" set actions=$2::jsonb where id=$1`, [sun.id, JSON.stringify([{ deviceId: D.porch, action: 'turn_on' }])]);
    await q('select familychat.home_run_schedules()');
    ok((await queued(hub.id)).some((x) => x.name === 'Porch light'), 'one broken schedule does not stop the others');
    ok(/Tree on didn’t run: A device/.test((await one(`select message from familychat."HomeEvent" where kind='error' order by id desc limit 1`)).message), 'the broken one is logged plainly');

    console.log('Cleanup and settings');
    await as(CHANEL); await rpc(`fc_home_delete_scene($1)`, [g.id]);
    await svc(); ok(!(await one(`select 1 x from familychat."HomeSchedule" where id=$1`, [night.id])), 'deleting a scene removes its schedules');
    await as(CHANEL); ok(/owner/.test((await tryErr(() => rpc(`fc_home_set_location(45.42,-75.69)`))).e || ''), 'only the owner sets the home location');
    await as(MORNE); await rpc(`fc_home_set_location(45.4215,-75.6972)`);
    await svc(); ok(Number((await one(`select lat from familychat."HomeSettings"`)).lat) === 45.42, 'location stored rounded to ~1 km');
    ok(/permission/.test((await tryErr(async () => { await as(MORNE); return q(`select * from familychat."HomeScene"`); })).e || ''), 'tables not readable directly');
  } catch (e) { fail++; console.log('CRASH', e.message); } finally { await c.query('rollback'); await c.end(); }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
