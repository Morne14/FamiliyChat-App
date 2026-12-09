// Live end-to-end: a scene and a schedule switch fake Smart Life devices through the real bridge and the real pg_cron runner.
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
    const hub = await as(OWNER, `fc_home_create_hub('Automation test house')`);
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
    ok(!!tree, 'test devices appear');
    const lamp = await dev('Bedroom lamp');
    const sc = await app(`fc_home_save_scene(null,'E2E Evening','moon',$1::jsonb)`, [JSON.stringify([{ deviceId: tree.id, action: 'turn_on' }, { deviceId: lamp.id, action: 'turn_on', params: { brightness: 40 } }])]);
    const r = await app(`fc_home_run_scene($1)`, [sc.id]);
    ok(r.queued === 2, 'scene "E2E Evening" sent 2 actions');
    ok(await waitFor(async () => fakeState().plug['1'] === true && fakeState().bulb['20'] === true && (await dev('Bedroom lamp')).state.brightness === 40), 'one tap: tree on and lamp on at 40% (real bridge, fake devices)');
    const at = (await c.query(`select to_char((now() + interval '1 minute') at time zone 'America/Toronto', 'HH24:MI') t`)).rows[0].t;
    await app(`fc_home_save_schedule(null,'E2E off',null,$1::jsonb,'time',$2,0,'{0,1,2,3,4,5,6}'::int[],true)`, [JSON.stringify([{ deviceId: tree.id, action: 'turn_off' }, { deviceId: lamp.id, action: 'turn_off' }]), at]);
    console.log(`  … schedule set for ${at} Toronto time; waiting for the every-minute runner`);
    ok(await waitFor(async () => !fakeState().plug['1'] && !fakeState().bulb['20'], 150000), `schedule fired by itself at ${at}: both off`);
    const ev = (await app('fc_home_overview()')).events.map((e) => e.message);
    ok(ev.includes('▶ E2E Evening') && ev.includes('⏰ E2E off'), 'activity log shows ▶ E2E Evening and ⏰ E2E off');
    await app(`fc_home_delete_scene($1)`, [sc.id]);
    const left = (await app('fc_home_automations()')).schedules.filter((x) => x.name === 'E2E off');
    for (const x of left) await app(`fc_home_delete_schedule($1)`, [x.id]);
    ok((await c.query(`select (select count(*) from familychat."HomeScene" where name like 'E2E%') + (select count(*) from familychat."HomeSchedule" where name like 'E2E%') n`)).rows[0].n == 0, 'test scene and schedule removed');
  } catch (e) { fail++; console.log('CRASH', e.message); }
  finally {
    // order matters: hub first (no offline alert), then processes, then test data
    if (hubId) await c.query('delete from familychat."HomeHub" where id=$1', [hubId]);
    bridge?.kill(); evl?.kill();
    await c.query(`delete from familychat."HomeSchedule" where name like 'E2E%'`); await c.query(`delete from familychat."HomeScene" where name like 'E2E%'`);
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
