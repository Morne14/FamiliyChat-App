// Live end-to-end check: app RPCs → Supabase → home-bridge --simulate → back. Uses the throwaway test account.
// Needs: the bridge running with --simulate against a hub. Does NOT trigger the alarm (that would push real alerts).
const { Client } = require('pg');
const ZZ = 'e17db99b-4fec-486f-9a26-36d0da22f08e';
const SIM = 'http://127.0.0.1:8124';
let pass = 0, fail = 0;
const ok = (c, n, x) => { if (c) { pass++; console.log('  ✓', n); } else { fail++; console.log('  ✗', n, x ?? ''); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const c = new Client({ connectionString: process.env.DIRECT_URL.split('?')[0], ssl: { rejectUnauthorized: false } });
  await c.connect();
  await c.query(`update familychat."User" set "isActive"=true where id=$1`, [ZZ]);
  // each call is its own transaction, as the app would do
  const app = async (sql, args = []) => {
    await c.query('begin'); await c.query('set local role authenticated');
    await c.query(`select set_config('request.jwt.claim.sub',$1,true)`, [ZZ]);
    try { const r = (await c.query(`select public.${sql} r`, args)).rows[0].r; await c.query('commit'); return r; }
    catch (e) { await c.query('rollback'); throw e; }
  };
  const dev = async (name) => (await app('fc_home_overview()')).devices.find((d) => d.name === name);
  const waitFor = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(700); } return null; };

  try {
    const ov = await waitFor(async () => { const o = await app('fc_home_overview()'); return o.devices.length >= 14 && o; });
    ok(ov && ov.hubs.some((h) => h.name === 'Simulated house' && h.online), 'simulated hub online with all devices', ov?.devices.length);
    ok(ov.devices.filter((d) => d.kind === 'zone').length === 8, 'all 8 DSC zones present');

    await app(`fc_home_command($1,'turn_on','{"brightness":40}'::jsonb,null)`, [(await dev('Porch light')).id]);
    ok(await waitFor(async () => (await dev('Porch light')).state.on && (await dev('Porch light')).state.brightness === 40), 'porch light turns on at 40%');

    await app(`fc_home_command($1,'set_temperature','{"target":22.5}'::jsonb,null)`, [(await dev('Thermostat')).id]);
    ok(await waitFor(async () => (await dev('Thermostat')).state.target === 22.5), 'thermostat set to 22.5°');

    await fetch(`${SIM}/zone/5/open`);
    ok(await waitFor(async () => (await dev('Kitchen window')).state.open), 'opening a zone shows up in the app');
    const alarm = (await dev('House alarm')).id;
    await app(`fc_home_command($1,'arm_away','{}'::jsonb,null)`, [alarm]);
    ok(await waitFor(async () => (await app('fc_home_overview()')).events.some((e) => /House alarm: arm away failed \(can't arm: Kitchen window open\)/.test(e.message))), "arming with a window open fails and says which one");
    await fetch(`${SIM}/zone/5/close`);
    await waitFor(async () => !(await dev('Kitchen window')).state.open);

    await app(`fc_home_command($1,'arm_away','{}'::jsonb,null)`, [alarm]);
    ok(await waitFor(async () => (await dev('House alarm')).state.state === 'arming'), 'arm away → exit delay (arming)');
    ok(await waitFor(async () => (await dev('House alarm')).state.state === 'armed_away', 20000), 'then armed (away)');

    await app(`fc_home_set_pin(null,'384920')`).catch(async () => app(`fc_home_set_pin('384920','384920')`));
    ok((await app(`fc_home_command($1,'disarm','{}'::jsonb,'000000')`, [alarm])).error === 'Wrong PIN', 'wrong PIN refused');
    await app(`fc_home_command($1,'disarm','{}'::jsonb,'384920')`, [alarm]);
    ok(await waitFor(async () => (await dev('House alarm')).state.state === 'disarmed'), 'right PIN disarms');

    const cam = (await dev('Driveway (Tapo)')).id;
    await app(`fc_home_request_snapshot($1)`, [cam]);
    const snap = await waitFor(async () => app(`fc_home_snapshot($1)`, [cam]));
    ok(snap && Buffer.from(snap.jpeg, 'base64').slice(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) && !snap.jpeg.includes('\n'), 'camera snapshot arrives as a clean JPEG', snap?.jpeg.length);
    const t1 = snap.takenAt; await sleep(1200); await app(`fc_home_request_snapshot($1)`, [cam]);
    ok(await waitFor(async () => (await app(`fc_home_snapshot($1)`, [cam])).takenAt !== t1), 'requesting again gives a newer picture');
    const ms = await waitFor(async () => { const t0 = Date.now(); await app(`fc_home_command($1,'turn_off','{}'::jsonb,null)`, [(await dev('Porch light')).id]); const ok2 = await waitFor(async () => !(await dev('Porch light')).state.on); return ok2 && Date.now() - t0; });
    ok(ms && ms < 6000, `command round trip ${ms} ms`);
  } catch (e) { fail++; console.log('CRASH', e.message); }
  // tidy: test account PIN + off again
  await c.query(`delete from familychat."HomePin" where "userId"=$1`, [ZZ]);
  await c.query(`update familychat."User" set "isActive"=false where id=$1`, [ZZ]);
  await c.end();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
