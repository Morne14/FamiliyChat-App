// Live end-to-end: fake Smart Life devices (Tuya 3.3) → home-bridge (Tuya driver) → Supabase → app RPCs.
// Needs: home-bridge/tools/run-fake-tuya.js running (it writes tuya-devices.json).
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
    const hub = await as(OWNER, `fc_home_create_hub('Smart Life test house')`);
    hubId = hub.id;

    bridge = spawn(process.execPath, [path.join(BRIDGE, 'bridge.js')], {
      cwd: path.join(__dirname),            // so the bridge doesn't pick up home-bridge/.env (simulator token)
      env: { ...process.env, FC_HUB_TOKEN: hub.token, FC_ANON_KEY: anonKey, EVL_HOST: '', TAPO_CAMERAS: '', HA_URL: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    bridge.stdout.on('data', (d) => { bridgeLog += d; });
    bridge.stderr.on('data', (d) => { bridgeLog += d; });

    const dev = async (name) => (await app('fc_home_overview()')).devices.find((d) => d.name === name);
    const fakeState = () => JSON.parse(fs.readFileSync(path.join(BRIDGE, '.fake-tuya-state.json'), 'utf8'));
    const tree = await waitFor(async () => { const d = await dev('Christmas tree'); return d && !d.state.unavailable && d; });
    ok(tree && tree.kind === 'switch' && tree.state.on === false, 'Smart Life plug appears, off', JSON.stringify(tree?.state));
    const lamp = await dev('Bedroom lamp');
    ok(lamp && lamp.kind === 'light', 'Smart Life bulb appears as a light');
    await app(`fc_home_command($1,'turn_on','{}'::jsonb,null)`, [tree.id]);
    ok(await waitFor(async () => fakeState().plug['1'] === true && (await dev('Christmas tree')).state.on), 'app turns the plug on → device on, app shows on');
    const cmdR = await app(`fc_home_command($1,'turn_on','{"brightness":60}'::jsonb,null)`, [lamp.id]);
    ok(await waitFor(async () => fakeState().bulb['22'] === 604 && (await dev('Bedroom lamp')).state.brightness === 60), 'bulb on at 60% (device value 604)');
    ok(await waitFor(async () => (await app(`fc_home_command_result($1)`, [cmdR.id])).status === 'done'), 'command reported done');
    await app(`fc_home_command($1,'turn_off','{}'::jsonb,null)`, [tree.id]);
    await app(`fc_home_command($1,'turn_off','{}'::jsonb,null)`, [lamp.id]);
    ok(await waitFor(async () => !fakeState().plug['1'] && !fakeState().bulb['20']), 'both off again');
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
