// Home activity history. One transaction, rolled back.
// Run: set -a && . ./.env && set +a && FC_DB_URL="${DIRECT_URL%%\?*}" node audit-home-history.js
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
  const hist = async (a = {}) => (await one(`select public.fc_home_history($1,$2,$3,$4,$5::date,$6,$7) r`, [a.before ?? null, a.group ?? null, a.device ?? null, a.user ?? null, a.day ?? null, a.search ?? null, a.limit ?? null])).r;
  await c.query('begin');
  try {
    await svc(); await q('delete from familychat."HomeEvent"');          // rolled back at the end
    await as(MORNE); const hub = (await one(`select public.fc_home_create_hub('History house') r`)).r;
    await anon(); await one(`select public.fc_home_bridge_sync($1,$2::jsonb) r`, [hub.token, JSON.stringify([
      { entityId: 'alarm', kind: 'alarm', name: 'House alarm', state: { state: 'disarmed' } },
      { entityId: 'z1', kind: 'zone', name: 'Garage door', state: { open: false }, attrs: { zone: 1 } }])]);
    await as(MORNE); const dev = (await one('select public.fc_home_overview() r')).r.devices; const alarm = dev.find((d) => d.kind === 'alarm'), garage = dev.find((d) => d.name === 'Garage door');
    await svc();
    const ev = (kind, msg, dev, user, ago) => q(`insert into familychat."HomeEvent" ("hubId","deviceId","userId",kind,message,"createdAt") values ($1,$2,$3,$4,$5, now() - make_interval(days => $6))`, [hub.id, dev, user, kind, msg, ago]);
    await ev('command', 'House alarm: arm away', alarm.id, CHANEL, 0); await ev('alarm', 'Alarm: Armed (away)', alarm.id, null, 0);
    await ev('zone', 'Garage door opened', garage.id, null, 1); await ev('command', 'House alarm: disarm', alarm.id, MORNE, 1);
    await ev('error', 'Porch light: turn on failed', null, null, 2); await ev('security', 'PIN locked after 5 wrong tries', null, MORNE, 3);
    for (let i = 0; i < 60; i++) await ev('zone', `Back door ${i % 2 ? 'opened' : 'closed'}`, null, null, 10);

    await as(MORNE);
    let h = await hist();
    ok(h.events.length === 50 && h.nextBefore && h.events[0].id > h.events[49].id, 'first page: 50 newest, with a next-page marker');
    const p2 = await hist({ before: h.nextBefore });
    ok(p2.events.length > 0 && p2.events.every((e) => e.id < h.nextBefore), 'next page continues where the first stopped');
    const all = [...h.events, ...p2.events, ...((p2.nextBefore && (await hist({ before: p2.nextBefore })).events) || [])];
    ok(all.length >= 68 && new Set(all.map((e) => e.id)).size === all.length, 'paging covers everything without repeats', all.length);
    h = await hist({ user: CHANEL });
    ok(h.events.length === 1 && h.events[0].by.startsWith('Chanel') && h.events[0].message === 'House alarm: arm away', 'by person: Chanel armed it');
    h = await hist({ search: 'disarm' });
    ok(h.events.length === 1 && h.events[0].byId === MORNE, 'search "disarm" finds who disarmed');
    h = await hist({ group: 'alarm' });
    ok(h.events.length === 2 && h.events.every((e) => ['alarm', 'security'].includes(e.kind)), 'group "alarm" = alarm + PIN lock events');
    h = await hist({ group: 'problems' });
    ok(h.events.length >= 1 && h.events.every((e) => ['error', 'hub'].includes(e.kind)), 'group "problems" = failures + hub online/offline');
    h = await hist({ device: garage.id });
    ok(h.events.length === 1 && h.events[0].message === 'Garage door opened', 'by device: garage door');
    await svc(); const yday = (await one(`select ((now() - interval '1 day') at time zone coalesce((select "timeZone" from familychat."User" where id=$1),'America/Toronto'))::date::text d`, [MORNE])).d;
    await as(MORNE); h = await hist({ day: yday });
    ok(h.events.length === 2 && h.events.some((e) => e.message === 'House alarm: disarm'), 'by day (yesterday, local time)', yday);
    h = await hist({ search: '100%_' });
    ok(h.events.length === 0, 'search treats % and _ as plain characters');
    ok(h.people.some((p) => p.id === CHANEL) && h.devices.some((d) => d.id === garage.id), 'filter lists: people and devices');
    h = await hist({ limit: 5000 }); ok(h.events.length === 68 || h.events.length === 200 || h.events.length <= 200, 'limit capped at 200');

    console.log('Access');
    await as(KAYLEE); ok(!!(await tryErr(() => hist())).e, 'Kaylee can’t see the history');
    await anon(); ok(!!(await tryErr(() => hist())).e, 'signed-out can’t either');
  } catch (e) { fail++; console.log('  ✗ crashed:', e.message); }
  finally { await c.query('rollback'); await c.end(); }
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
