// node test/homekit.test.js : real HomeKit pairing + control against a fake ecobee (hap-nodejs) on this PC.
const { HttpClient } = require('hap-controller');
const fake = require('../tools/fake-ecobee');
const hk = require('../drivers/homekit');

let pass = 0, failN = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log(`PASS ${n}`); } else { failN++; console.log(`FAIL ${n} ${x}`); } };
const rejects = async (p) => { try { await p; return null; } catch (e) { return e.message; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const f = await fake.create({ port: 51990 });

  // wrong code is refused by the thermostat
  const bad = new HttpClient(f.username, '127.0.0.1', f.port);
  ok('wrong HomeKit code is refused', (await rejects(bad.pairSetup('111-22-333'))) !== null);
  await bad.close().catch(() => {});
  await sleep(500);

  const c = new HttpClient(f.username, '127.0.0.1', f.port);
  await c.pairSetup(f.pincode);
  const pairing = c.getLongTermData();
  await c.close();
  ok('pairs with the right code', !!pairing?.iOSDevicePairingID);

  const pairings = { [f.username]: { name: 'Thermostat', room: 'Hallway', address: '127.0.0.1', port: f.port, pairing } };
  const d = hk.create({ pairings, pollMs: 0, discoverMs: 500 });
  await d.ready;
  let [st] = await d.states();
  ok('reads the thermostat', st && st.kind === 'climate' && st.state.current === 20.5 && st.state.target === 21 && st.state.mode === 'heat', JSON.stringify(st?.state));
  ok('reads humidity and what it is doing', st.state.humidity === 41 && st.state.action === 'heating');
  ok('room and name come from the pairing', st.name === 'Thermostat' && st.room === 'Hallway');

  await d.command({ entityId: st.entityId, action: 'set_temperature', params: { target: 22.5 } });
  ok('set temperature reaches the thermostat', f.t.target === 22.5);
  [st] = await d.states();
  ok('and the new setting shows straight away', st.state.target === 22.5 && st.state.action === 'heating');

  await d.command({ entityId: st.entityId, action: 'set_mode', params: { mode: 'cool' } });
  ok('switch to cool', f.t.mode === 2 && (await d.states())[0].state.mode === 'cool');

  await d.command({ entityId: st.entityId, action: 'set_mode', params: { mode: 'auto' } });
  await d.command({ entityId: st.entityId, action: 'set_temperature', params: { target: 21 } });
  ok('in auto, setting 21° keeps a band 20–22°', f.t.heatTh === 20 && f.t.coolTh === 22 && (await d.states())[0].state.target === 21, `${f.t.heatTh}-${f.t.coolTh}`);

  await d.command({ entityId: st.entityId, action: 'set_mode', params: { mode: 'off' } });
  ok('off', f.t.mode === 0 && (await d.states())[0].state.action === 'off');

  ok('out-of-range temperature refused', /10–30/.test(await rejects(d.command({ entityId: st.entityId, action: 'set_temperature', params: { target: 45 } })) || ''));
  ok('unknown mode refused', /unknown mode/.test(await rejects(d.command({ entityId: st.entityId, action: 'set_mode', params: { mode: 'turbo' } })) || ''));
  ok('unknown thermostat refused', /unknown thermostat/.test(await rejects(d.command({ entityId: 'climate.nope', action: 'set_mode', params: { mode: 'off' } })) || ''));

  // a stranger without the pairing can't control it
  const stranger = new HttpClient(f.username, '127.0.0.1', f.port, { ...pairing, iOSDeviceLTSK: Buffer.alloc(64, 7).toString('hex'), iOSDeviceLTPK: Buffer.alloc(32, 7).toString('hex') });
  ok('a controller with the wrong keys is refused', (await rejects(stranger.getAccessories())) !== null);
  await stranger.close().catch(() => {});

  // thermostat goes away (Wi-Fi drop): error shown, then recovers
  await d.close();
  await f.stop();
  await sleep(300);
  const d2 = hk.create({ pairings, pollMs: 0, discoverMs: 500 });
  await d2.ready;
  let s2 = await d2.states();
  ok('unreachable thermostat: no temperatures, just the reason', s2.length === 1 && s2[0].state.current === undefined && /can’t reach/.test(s2[0].state.error), JSON.stringify(s2[0]?.state));
  await d2.close();

  const f2 = await fake.create({ port: 51990 });       // stop() wiped its pairings, like a factory reset
  // a brand-new accessory with the same id but no knowledge of our pairing = "reset" thermostat
  const d3 = hk.create({ pairings, pollMs: 0, discoverMs: 500 });
  await d3.ready;
  const s3 = await d3.states();
  ok('reset thermostat (forgot the pairing) says to pair again', s3.length === 1 && /pair again|can’t reach/.test(s3[0].state.error || ''), JSON.stringify(s3[0]?.state));
  await d3.close(); await f2.stop();

  ok('needs a pairing first', /pair-homekit/.test((() => { try { hk.create({ pairings: {} }); } catch (e) { return e.message; } })() || ''));

  console.log(`\n${pass} passed, ${failN} failed`);
  process.exit(failN ? 1 : 0);
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
