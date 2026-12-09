// Camera picture with home alerts. One transaction, rolled back: no real alert or push leaves the database.
// Run: set -a && . ./.env && set +a && FC_DB_URL="${DIRECT_URL%%\?*}" node audit-home-photo.js
const { Client } = require('pg');
const jpegjs = require('../home-bridge/node_modules/jpeg-js');
const MORNE = '3a7b2485-b513-45ff-ab5f-e2569df4ddfd', CHANEL = '518ab05c-493a-4fc5-8f0c-e3ad168089b4', KAYLEE = 'ffd181c6-c4be-442e-87bb-4cb3eb03d049';
let pass = 0, fail = 0;
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra ?? ''); } };
const JPG = jpegjs.encode({ width: 16, height: 9, data: Buffer.alloc(16 * 9 * 4, 120) }, 80).data.toString('base64');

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
  const photoMsgs = async (uid) => q(`select content from familychat."Message" m where m."senderId"='jarvis' and m.content like '%[[jarvis-photo:%' and m."conversationId"=familychat.jarvis_dm($1)`, [uid]);
  const states = (o = {}) => [
    { entityId: 'alarm.dsc', kind: 'alarm', name: 'DSC alarm', state: { state: o.alarm || 'disarmed' } },
    { entityId: 'zone.back', kind: 'zone', name: 'Back door', state: { open: !!o.open } },
    { entityId: 'cam.drive', kind: 'camera', name: 'Driveway', state: {} },
    { entityId: 'cam.yard', kind: 'camera', name: 'Back yard', state: o.yardOff ? { unavailable: true } : {} },
  ];

  await c.query('begin');
  try {
    await as(MORNE); const T = (await rpc(`fc_home_create_hub($1)`, ['Photo test house'])).token;
    await anon(); await rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [T, JSON.stringify(states({ yardOff: true }))]);
    await svc(); const before = (await photoMsgs(MORNE)).length;

    console.log('No picture without an alert');
    await anon(); let s = await rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [T, JSON.stringify(states({ open: true, yardOff: true }))]);
    ok(s.commands.length === 0, 'door opening while disarmed asks no camera');
    await rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [T, JSON.stringify(states({ yardOff: true }))]);

    console.log('Door opens while armed');
    await rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [T, JSON.stringify(states({ alarm: 'armed_away', yardOff: true }))]);
    s = await rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [T, JSON.stringify(states({ alarm: 'armed_away', open: true, yardOff: true }))]);
    ok(s.commands.length === 1 && s.commands[0].action === 'snapshot' && s.commands[0].entityId === 'cam.drive', 'bridge is asked for a picture from the working camera only', JSON.stringify(s.commands));
    await rpc(`fc_home_bridge_snapshot($1,$2,$3)`, [T, 'cam.drive', JPG]);
    await rpc(`fc_home_bridge_result($1,$2,true,null)`, [T, s.commands[0].id]);
    await svc();
    const mm = await photoMsgs(MORNE), cm = await photoMsgs(CHANEL), km = await photoMsgs(KAYLEE);
    ok(mm.length === before + 1 && /📷 Driveway at \d\d:\d\d:\d\d, when Back door opened \[\[jarvis-photo:[0-9a-f-]{36}\]\]/.test(mm.at(-1)?.content), 'Morne gets "📷 Driveway at …, when Back door opened" with the picture', mm.at(-1)?.content);
    ok(cm.length >= 1, 'Chanel gets it too');
    ok(km.length === 0, 'Kaylee (child) does not');
    const pid = /jarvis-photo:([0-9a-f-]{36})/.exec(mm.at(-1).content)[1];
    const push = (await one(`select left(btrim(regexp_replace($1, '\\[\\[jarvis-[a-z]+:[^]]*\\]\\]', '', 'g')),120) x`, [mm.at(-1).content])).x;
    ok(!push.includes('[[') && push.startsWith('📷 Driveway'), 'push text hides the picture marker', push);

    console.log('Same picture once, no flood');
    await anon(); await rpc(`fc_home_bridge_snapshot($1,$2,$3)`, [T, 'cam.drive', JPG]);
    await svc(); ok((await photoMsgs(MORNE)).length === before + 1, 'a second upload (someone viewing the camera) sends no second alert');
    await anon();
    await rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [T, JSON.stringify(states({ alarm: 'armed_away', yardOff: true }))]);
    s = await rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [T, JSON.stringify(states({ alarm: 'triggered', open: true, yardOff: true }))]);
    ok(s.commands.filter((x) => x.action === 'snapshot').length === 0, 'door flapping within 30 s asks no new picture');

    console.log('Who can see the picture');
    await as(CHANEL); const p = await rpc(`fc_home_alert_photo($1)`, [pid]);
    ok(p && p.jpeg === JPG && p.camera === 'Driveway' && p.reason === 'Back door opened', 'adult loads the exact picture');
    await as(KAYLEE); ok(/adults/.test((await tryErr(() => rpc(`fc_home_alert_photo($1)`, [pid]))).e || ''), 'child is refused');
    await anon(); ok(/permission/.test((await tryErr(() => rpc(`fc_home_alert_photo($1)`, [pid]))).e || ''), 'not signed in: refused');
    ok(/permission/.test((await tryErr(() => q(`select * from familychat."HomeAlertPhoto"`))).e || ''), 'table not readable directly');
    await as(MORNE); ok((await rpc(`fc_home_alert_photo($1)`, ['00000000-0000-0000-0000-000000000000'])) === null, 'unknown picture → nothing');
    ok(/permission/.test((await tryErr(() => q(`select familychat.home_alert_cameras('x','y')`))).e || ''), 'app users cannot trigger camera alerts themselves');

    console.log('Old pictures are cleaned up');
    await svc(); await q(`update familychat."HomeAlertPhoto" set "takenAt" = now() - interval '31 days' where id=$1`, [pid]);
    await q(`select familychat.home_watchdog()`);
    ok((await one(`select count(*)::int n from familychat."HomeAlertPhoto" where id=$1`, [pid])).n === 0, 'picture removed after 30 days');
  } catch (e) { fail++; console.log('CRASH', e.message); } finally { await c.query('rollback'); await c.end(); }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
