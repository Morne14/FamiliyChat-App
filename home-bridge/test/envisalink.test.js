// node test/envisalink.test.js  : the Envisalink driver against the fake panel. No hardware, no internet.
const evl = require('../drivers/envisalink');
const fake = require('../tools/fake-envisalink');

let pass = 0, failN = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`PASS ${name}`); } else { failN++; console.log(`FAIL ${name} ${extra}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(50); } return false; };
const rejects = async (p) => { try { await p; return null; } catch (e) { return e.message; } };

(async () => {
  // protocol basics
  ok('checksum matches the TPI spec example (login 005user -> 54)', evl.checksum('005user') === '54');
  ok('frame adds checksum + CRLF', evl.frame('001') === '00191\r\n');
  ok('parse rejects a bad checksum', evl.parse('609001FF') === null);
  ok('parse reads a good line', JSON.stringify(evl.parse(evl.frame('609', '003').trim())) === '{"cmd":"609","data":"003"}');

  const f = await fake.create({ port: 0 });
  const zones = '1:Front / garage door,2:Motion,3:Washroom window,4:Stairs,5:Kitchen window,6:Back door,7:Family room window,8:Basement';

  // wrong Envisalink password: never logs in, reports nothing
  const bad = evl.create({ host: '127.0.0.1', port: f.port, password: 'nope', code: '1234', zones });
  await sleep(500);
  ok('wrong EVL password: not logged in, no states sent', !bad._state.loggedIn && (await bad.states()).length === 0);
  bad.close(); await sleep(200);

  const d = evl.create({ host: '127.0.0.1', port: f.port, password: 'user', code: '1234', zones });
  ok('logs in and learns the panel is disarmed', await until(() => d._state.loggedIn && d._state.alarm === 'disarmed'));
  let s = await d.states();
  ok('reports alarm + 8 named zones', s.length === 9 && s[6].name === 'Back door' && s[0].state.state === 'disarmed');
  ok('only one connection allowed (fake mirrors EVL)', f.panel.client !== null);

  f.open(6);
  ok('zone opens in the app state', await until(() => d._state.zones[6].open));
  ok('arming with a zone open is refused with a clear reason', /isn’t ready/.test(await rejects(d.command({ kind: 'alarm', action: 'arm_away' })) || ''));
  f.close(6);
  await until(() => !d._state.zones[6].open);

  ok('arm away is accepted', (await rejects(d.command({ kind: 'alarm', action: 'arm_away' }))) === null);
  ok('shows "arming" during the exit delay', d._state.alarm === 'arming');
  ok('then armed away', await until(() => d._state.alarm === 'armed_away'));
  ok('arming again is refused (already armed)', /already armed/.test(await rejects(d.command({ kind: 'alarm', action: 'arm_home' })) || ''));

  const wrong = evl.create({ host: '127.0.0.1', port: f.port, code: '9999' });   // second connection is refused by the EVL
  await sleep(400);
  ok('a second connection is turned away', !wrong._state.loggedIn);
  wrong.close();

  // wrong user code: panel just ignores it, driver must say so (not pretend success)
  f.open(1);
  ok('opening a door while armed starts the entry delay', await until(() => d._state.alarm === 'pending'));
  ok('then the alarm goes off', await until(() => d._state.alarm === 'triggered'));
  ok('the opened zone is reported as last opened', (await d.states())[0].state.lastOpened === 'Front / garage door');
  ok('disarm with the code works and clears the alarm', (await rejects(d.command({ kind: 'alarm', action: 'disarm' }))) === null && d._state.alarm === 'disarmed');
  f.close(1);

  ok('arm stay', (await rejects(d.command({ kind: 'alarm', action: 'arm_home' }))) === null && await until(() => d._state.alarm === 'armed_home'));
  f.open(2); await sleep(300);
  ok('motion while armed stay does not trigger (interior bypassed)', d._state.alarm === 'armed_home');
  f.close(2);
  await d.command({ kind: 'alarm', action: 'disarm' });
  // zone bypass: arm with the garage left open on purpose
  if (d._state.alarm !== 'disarmed') { await d.command({ kind: 'alarm', action: 'disarm' }); await until(() => d._state.alarm === 'disarmed'); }
  f.open(1); await until(() => d._state.zones[1].open);
  ok('bypass: arming with zone 1 open and bypassed is accepted', (await rejects(d.command({ kind: 'alarm', action: 'arm_away', params: { bypass: [1] } }))) === null);
  ok('bypass: the panel got the keys *101#', f.panel.keys.includes('*101#'), f.panel.keys);
  ok('bypass: armed away', await until(() => d._state.alarm === 'armed_away'));
  s = await d.states();
  ok('bypass: the zone is reported as bypassed', s.find((x) => x.attrs?.zone === 1).state.bypassed === true && s.find((x) => x.attrs?.zone === 6).state.bypassed === false);
  f.close(1); f.open(1); await sleep(300);
  ok('bypass: opening the bypassed zone does not set the alarm off', d._state.alarm === 'armed_away');
  await d.command({ kind: 'alarm', action: 'disarm' }); await until(() => d._state.alarm === 'disarmed');
  ok('bypass: cleared on disarm', (await d.states()).find((x) => x.attrs?.zone === 1).state.bypassed === false && f.panel.bypassed.size === 0);
  ok('bypass: without a bypass, the open zone blocks arming again', /isn’t ready/.test(await rejects(d.command({ kind: 'alarm', action: 'arm_away' })) || ''));
  f.close(1); await until(() => !d._state.zones[1].open);
  d.close(); await sleep(300);

  // wrong DSC code: the panel silently ignores it
  const w = evl.create({ host: '127.0.0.1', port: f.port, code: '0000', zones });
  await until(() => w._state.loggedIn);
  await w.command({ kind: 'alarm', action: 'arm_away' });
  await until(() => w._state.alarm === 'armed_away');
  const msg = await rejects(w.command({ kind: 'alarm', action: 'disarm' }));
  ok('wrong DSC code: reported as a failure, alarm stays armed', /stayed armed/.test(msg || '') && w._state.alarm === 'armed_away', msg);

  // connection drop: states go empty (app shows last known + offline), then it reconnects
  f.dropClient();
  ok('after a drop, no stale states are sent', await until(() => !w._state.loggedIn) && (await w.states()).length === 0);
  ok('reconnects by itself and re-reads the panel', await until(() => w._state.loggedIn && w._state.alarm === 'armed_away', 8000));
  ok('commands while connected still work after reconnect', (await rejects(w.command({ kind: 'alarm', action: 'arm_home' }))) !== null);   // already armed -> refused, but answered

  const nc = evl.create({ host: '127.0.0.1', port: 1, code: '' });
  ok('no ALARM_CODE: disarm refused up front', /ALARM_CODE/.test(await rejects(nc.command({ kind: 'alarm', action: 'disarm' })) || ''));
  nc.close();
  w.close(); f.stop();
  console.log(`\n${pass} passed, ${failN} failed`);
  process.exit(failN ? 1 : 0);
})();
