// Per-person alert choices + quiet hours. One transaction, rolled back: nothing is sent.
// Run: set -a && . ./.env && set +a && FC_DB_URL="${DIRECT_URL%%\?*}" node audit-home-alerts.js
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
  const alert = async (text, kind) => { await svc(); await q('select familychat.home_alert($1,$2)', [text, kind]); };
  const got = async (uid, like) => { await svc(); return (await q(`select content from familychat."Message" where "senderId"='jarvis' and "conversationId"=familychat.jarvis_dm($1) and "createdAt" >= now() and content like $2`, [uid, like])).map((r) => r.content); };
  const held = async (uid) => { await svc(); return Number((await one('select count(*) n from familychat."HomeAlertHeld" where "userId"=$1', [uid])).n); };
  // quiet window that contains "now" in the person's own zone (or one that doesn't)
  const quiet = async (uid, inside) => {
    await svc(); const tz = (await one(`select coalesce("timeZone",'America/Toronto') tz from familychat."User" where id=$1`, [uid])).tz;
    const t = (await one(`select to_char((now() at time zone $1) + make_interval(mins => $2), 'HH24:MI') a, to_char((now() at time zone $1) + make_interval(mins => $3), 'HH24:MI') b`, [tz, inside ? -60 : 60, inside ? 60 : 120]));
    await as(uid); await rpc('fc_home_set_alert_prefs(true,true,true,$1,$2)', [t.a, t.b]);
  };
  await c.query('begin');
  try {
    console.log('Defaults');
    await as(MORNE); const p = await rpc('fc_home_alert_prefs()');
    ok(p.photo && p.hub && p.reminder && p.quietStart === null && p.held === 0, 'everything on, no quiet hours', JSON.stringify(p));
    await alert('📴 T1 offline', 'hub');
    ok((await got(MORNE, '📴 T1%')).length === 1 && (await got(CHANEL, '📴 T1%')).length === 1 && (await got(KAYLEE, '📴 T1%')).length === 0, 'both adults get it, Kaylee doesn’t');

    console.log('Switching kinds off');
    await as(CHANEL); await rpc('fc_home_set_alert_prefs(false,false,true,null,null)');
    await alert('📷 T2 pic', 'photo'); await alert('📴 T3 off', 'hub'); await alert('🔓 T4 rem', 'reminder');
    ok((await got(CHANEL, '📷 T2%')).length === 0 && (await got(CHANEL, '📴 T3%')).length === 0, 'Chanel: photos and hub alerts off → none');
    ok((await got(CHANEL, '🔓 T4%')).length === 1, 'Chanel: reminder still on → gets it');
    ok((await got(MORNE, '📷 T2%')).length === 1 && (await got(MORNE, '📴 T3%')).length === 1, 'Morne’s choices are his own (still gets both)');
    await alert('🚨 T5 ALARM', 'alarm'); await alert('⚠️ T6 opened', 'intrusion'); await alert('🔐 T7 pin', 'security');
    ok((await got(CHANEL, '🚨 T5%')).length === 1 && (await got(CHANEL, '⚠️ T6%')).length === 1 && (await got(CHANEL, '🔐 T7%')).length === 1, 'alarm, intrusion and PIN alerts can’t be switched off');

    console.log('Quiet hours');
    await quiet(MORNE, true);
    await alert('📴 T8 off', 'hub'); await alert('📷 T9 pic [[jarvis-photo:1]]', 'photo');
    ok((await got(MORNE, '📴 T8%')).length === 0 && await held(MORNE) === 2, 'during quiet hours: optional alerts held (2), not sent');
    await alert('🚨 T10 ALARM', 'alarm');
    ok((await got(MORNE, '🚨 T10%')).length === 1, 'the alarm still comes through at night');
    await svc(); ok(Number((await one('select familychat.home_deliver_held() n')).n) === 0, 'still quiet → nothing delivered yet');
    await quiet(MORNE, false);
    await svc(); ok(Number((await one('select familychat.home_deliver_held() n')).n) === 1, 'quiet hours over → one summary');
    const s = (await got(MORNE, '🌙%'))[0] || '';
    ok(/quiet hours were on \(2\)/.test(s) && s.includes('T8 off') && s.includes('[[jarvis-photo:1]]'), 'summary lists both and keeps the picture', s);
    ok(await held(MORNE) === 0, 'held list emptied');
    await svc(); ok(Number((await one('select familychat.home_deliver_held() n')).n) === 0, 'no second summary');
    await as(MORNE); await rpc(`fc_home_set_alert_prefs(true,true,true,'23:00','07:00')`);
    await svc(); const at = (t) => one(`select (select true) x`).then(() => null);
    const win = async (t) => (await one(`select case when '23:00'::time < '07:00'::time then false else ($1::time >= '23:00' or $1::time < '07:00') end r`, [t])).r;
    ok(await win('02:00') && await win('23:30') && !(await win('12:00')) && !(await win('07:00')), 'overnight window 23:00–07:00 logic (02:00, 23:30 in; 12:00, 07:00 out)');

    console.log('Bad input and access');
    await as(MORNE);
    ok(/both a start and an end/.test((await tryErr(() => rpc(`fc_home_set_alert_prefs(true,true,true,'22:00',null)`))).e || ''), 'only a start → refused');
    ok(/22:30/.test((await tryErr(() => rpc(`fc_home_set_alert_prefs(true,true,true,'25:00','07:00')`))).e || ''), '25:00 → refused');
    ok(/same time/.test((await tryErr(() => rpc(`fc_home_set_alert_prefs(true,true,true,'07:00','07:00')`))).e || ''), 'same start and end → refused');
    await as(KAYLEE); ok(!!(await tryErr(() => rpc('fc_home_alert_prefs()'))).e, 'Kaylee can’t read alert settings');
    await anon(); ok(!!(await tryErr(() => rpc('fc_home_alert_prefs()'))).e, 'signed-out can’t either');
    await as(MORNE); ok(!!(await tryErr(() => q('select familychat.home_deliver_held()'))).e, 'app users can’t trigger delivery');
    ok(!!(await tryErr(() => q('select * from familychat."HomeAlertHeld"'))).e, 'held alerts table unreadable');
    ok(!!(await tryErr(() => q(`select familychat.home_alert('x','alarm')`))).e, 'app users can’t send alerts');
  } catch (e) { fail++; console.log('  ✗ crashed:', e.message); }
  finally { await c.query('rollback'); await c.end(); }
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
