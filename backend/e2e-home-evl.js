// Live end-to-end: fake Envisalink (DSC) → home-bridge (real mode, EVL driver) → Supabase → app RPCs.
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
    const hub = await as(OWNER, `fc_home_create_hub('EVL test house')`);
    hubId = hub.id;

    evl = spawn(process.execPath, [path.join(BRIDGE, 'tools', 'fake-envisalink.js'), '14025'], { stdio: ['ignore', 'pipe', 'pipe'] });
    await new Promise((r) => evl.stdout.once('data', r));
    bridge = spawn(process.execPath, [path.join(BRIDGE, 'bridge.js')], {
      cwd: path.join(__dirname),            // so the bridge doesn't pick up home-bridge/.env (simulator token)
      env: { ...process.env, FC_HUB_TOKEN: hub.token, FC_ANON_KEY: anonKey, EVL_HOST: '127.0.0.1', EVL_PORT: '14025', EVL_PASSWORD: 'user', ALARM_CODE: '1234',
             EVL_ZONES: '1:Front / garage door,2:Motion,3:Washroom window,4:Stairs,5:Kitchen window,6:Back door,7:Family room window,8:Basement', HA_URL: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    bridge.stdout.on('data', (d) => { bridgeLog += d; });
    bridge.stderr.on('data', (d) => { bridgeLog += d; });

    const dev = async (name) => (await app('fc_home_overview()')).devices.find((d) => d.name === name && d.hubId === hubId) || (await app('fc_home_overview()')).devices.find((d) => d.name === name);
    const ov = await waitFor(async () => { const o = await app('fc_home_overview()'); return o.devices.filter((d) => d.kind === 'zone').length >= 8 && o; });
    ok(ov && ov.hubs.some((h) => h.id === hubId && h.online), 'hub online through the Envisalink driver');
    ok(ov && (await dev('Back door'))?.kind === 'zone', 'zones arrive with your names');
    ok((await dev('House alarm'))?.state.state === 'disarmed', 'alarm reads as disarmed');

    const alarm = (await dev('House alarm')).id;
    await app(`fc_home_command($1,'arm_away','{}'::jsonb,null)`, [alarm]);
    ok(await waitFor(async () => (await dev('House alarm')).state.state === 'arming'), 'arm away → "arming" (exit delay)');
    ok(await waitFor(async () => (await dev('House alarm')).state.state === 'armed_away'), 'then armed away');

    await app(`fc_home_set_pin(null,'384920')`).catch(() => app(`fc_home_set_pin('384920','384920')`));
    const cmd = await app(`fc_home_command($1,'disarm','{}'::jsonb,'384920')`, [alarm]);
    ok(await waitFor(async () => (await dev('House alarm')).state.state === 'disarmed'), 'disarm with PIN → panel disarmed (bridge sent the DSC code)');
    ok(await waitFor(async () => (await app(`fc_home_command_result($1)`, [cmd.id])).status === 'done'), 'command reported done to the app');

    await app(`fc_home_command($1,'arm_home','{}'::jsonb,null)`, [alarm]);
    ok(await waitFor(async () => (await dev('House alarm')).state.state === 'armed_home'), 'arm stay');
    const again = await app(`fc_home_command($1,'arm_away','{}'::jsonb,null)`, [alarm]);
    const res = await waitFor(async () => { const r = await app(`fc_home_command_result($1)`, [again.id]); return r.status === 'failed' && r; });
    ok(res && /already armed/.test(res.error || ''), 'a refused command comes back with the panel’s reason', res?.error);
    await app(`fc_home_command($1,'disarm','{}'::jsonb,'384920')`, [alarm]);
    ok(await waitFor(async () => (await dev('House alarm')).state.state === 'disarmed'), 'disarmed again');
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
