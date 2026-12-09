// Live end-to-end: fake ecobee (HomeKit) → home-bridge (real mode, HomeKit driver) → Supabase → app RPCs.
// Needs: tools/fake-ecobee.js running on 51991 and home-bridge/homekit-pairings.json paired with it.
// Self-contained: makes a temporary hub, runs the bridge, tests, then deletes the hub BEFORE stopping the
// bridge (so the watchdog never sends an "offline" alert). Never triggers the alarm (that pushes real alerts).
const { Client } = require('pg');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const ZZ = 'e17db99b-4fec-486f-9a26-36d0da22f08e';
const OWNER = '3a7b2485-b513-45ff-ab5f-e2569df4ddfd';
const BRIDGE = path.join(__dirname, '..', 'home-bridge');
let pass = 0, fail = 0;
const ok = (c, n, x) => { if (c) { pass++; console.log('  ✓', n); } else { fail++; console.log('  ✗', n, x ?? ''); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const anonKey = fs.readFileSync(path.join(BRIDGE, '.env'), 'utf8').match(/^FC_ANON_KEY=(.+)$/m)[1].trim();

(async () => {
  const c = new Client({ connectionString: process.env.DIRECT_URL.split('?')[0], ssl: { rejectUnauthorized: false } });
  await c.connect();
  const as = async (uid, sql, args = []) => {
    await c.query('begin'); await c.query('set local role authenticated');
    await c.query(`select set_config('request.jwt.claim.sub',$1,true)`, [uid]);
    try { const r = (await c.query(`select public.${sql} r`, args)).rows[0].r; await c.query('commit'); return r; }
    catch (e) { await c.query('rollback'); throw e; }
  };
  const app = (sql, args) => as(ZZ, sql, args);
  const waitFor = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(600); } return null; };

  let hubId = null, evl = null, bridge = null, bridgeLog = '';
  try {
    await c.query(`update familychat."User" set "isActive"=true where id=$1`, [ZZ]);
    const hub = await as(OWNER, `fc_home_create_hub('ecobee test house')`);
    hubId = hub.id;

    bridge = spawn(process.execPath, [path.join(BRIDGE, 'bridge.js')], {
      cwd: path.join(__dirname),            // so the bridge doesn't pick up home-bridge/.env (simulator token)
      env: { ...process.env, FC_HUB_TOKEN: hub.token, FC_ANON_KEY: anonKey, EVL_HOST: '', TAPO_CAMERAS: '', HA_URL: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    bridge.stdout.on('data', (d) => { bridgeLog += d; });
    bridge.stderr.on('data', (d) => { bridgeLog += d; });

    const dev = async (name) => (await app('fc_home_overview()')).devices.find((d) => d.name === name);
    const th = await waitFor(async () => { const d = await dev('Thermostat'); return d?.state?.current != null && d; });
    ok(th && th.kind === 'climate' && th.state.current === 20.5 && th.state.mode === 'heat', 'thermostat appears with live readings', JSON.stringify(th?.state));
    ok(th && th.room === 'Hallway' && th.state.humidity === 41, 'room and humidity come through');
    await app(`fc_home_command($1,'set_temperature','{"target":23}'::jsonb,null)`, [th.id]);
    ok(await waitFor(async () => (await dev('Thermostat')).state.target === 23), 'app sets 23° → thermostat shows 23°');
    const m = await app(`fc_home_command($1,'set_mode','{"mode":"cool"}'::jsonb,null)`, [th.id]);
    ok(await waitFor(async () => (await dev('Thermostat')).state.mode === 'cool'), 'app switches to cool');
    ok(await waitFor(async () => (await app(`fc_home_command_result($1)`, [m.id])).status === 'done'), 'command reported done');
    await app(`fc_home_command($1,'set_mode','{"mode":"heat"}'::jsonb,null)`, [th.id]);
    await app(`fc_home_command($1,'set_temperature','{"target":21}'::jsonb,null)`, [th.id]);
    ok(await waitFor(async () => { const d = await dev('Thermostat'); return d.state.mode === 'heat' && d.state.target === 21; }), 'back to heat at 21°');
  } catch (e) { fail++; console.log('CRASH', e.message); }
  finally {
    // order matters: hub first (no offline alert), then processes, then test data
    if (hubId) await c.query('delete from familychat."HomeHub" where id=$1', [hubId]);
    bridge?.kill(); evl?.kill();
    await c.query('delete from familychat."HomePin" where "userId"=$1', [ZZ]);
    await c.query(`update familychat."User" set "isActive"=false where id=$1`, [ZZ]);
    const left = (await c.query('select count(*)::int n from familychat."HomeHub"')).rows[0].n;
    console.log(`  cleanup: hubs left ${left}, zz inactive`);
    await c.end();
    if (fail) console.log('--- bridge log ---\n' + bridgeLog.slice(-1500));
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
