// node test/tuya.test.js : the Smart Life driver against fake Tuya devices speaking local protocol 3.3.
const fake = require('../tools/fake-tuya');
const tuya = require('../drivers/tuya');

let pass = 0, failN = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log(`PASS ${n}`); } else { failN++; console.log(`FAIL ${n} ${x}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(100); } return false; };
const rejects = async (p) => { try { await p; return null; } catch (e) { return e.message; } };

(async () => {
  // what tinytuya's wizard writes (devices.json), trimmed
  const plugDef = { name: 'Christmas tree', id: 'bf11111111111111plug01', key: 'a1b2c3d4e5f6a7b8', category: 'cz', version: '3.3',
    mapping: { 1: { code: 'switch_1', type: 'Boolean' }, 9: { code: 'countdown_1', type: 'Integer' } } };
  const bulbDef = { name: 'Bedroom lamp', id: 'bf22222222222222bulb02', key: 'q9w8e7r6t5y4u3i2', category: 'dj', version: '3.3',
    mapping: { 20: { code: 'switch_led', type: 'Boolean' }, 22: { code: 'bright_value_v2', type: 'Integer', values: '{"min":10,"max":1000,"scale":0,"step":1}' } } };

  ok('plug is recognised as a switch on dp 1', JSON.stringify(tuya.describe(plugDef)) === JSON.stringify({ kind: 'switch', swDp: '1', brDp: null, range: null, known: true }));
  const bd = tuya.describe(bulbDef);
  ok('bulb is a light, switch dp 20, brightness dp 22 (10–1000)', bd.kind === 'light' && bd.swDp === '20' && bd.brDp === '22' && bd.range.max === 1000);
  ok('brightness converts both ways (50% ↔ 505)', tuya.raw(50, bd.range) === 505 && tuya.pct(505, bd.range) === 50);
  ok('a device with no mapping falls back to dp 1', tuya.describe({ id: 'x', key: 'y' }).swDp === '1');

  const plug = await fake.create({ id: plugDef.id, key: plugDef.key, dps: { 1: false, 9: 0 } });
  const bulb = await fake.create({ id: bulbDef.id, key: bulbDef.key, dps: { 20: true, 21: 'white', 22: 300 } });
  const devices = [{ ...plugDef, ip: '127.0.0.1', port: plug.port }, { ...bulbDef, ip: '127.0.0.1', port: bulb.port }];
  const d = tuya.create({ devices, rooms: { 'Christmas tree': 'Living room' } });

  ok('connects to both and reads their state', await until(async () => { const s = await d.states(); return s.every((x) => !x.state.unavailable) && s[1].state.on === true; }), JSON.stringify(await d.states()));
  let s = await d.states();
  ok('plug: off, named, in its room', s[0].kind === 'switch' && s[0].state.on === false && s[0].name === 'Christmas tree' && s[0].room === 'Living room');
  ok('bulb: on at 29% (raw 300 of 10–1000, as the Smart Life app shows it)', s[1].kind === 'light' && s[1].state.brightness === 29, JSON.stringify(s[1].state));

  await d.command({ entityId: s[0].entityId, action: 'turn_on' });
  ok('turn the plug on → the device is on', await until(() => plug.state.dps[1] === true));
  await d.command({ entityId: s[1].entityId, action: 'turn_on', params: { brightness: 80 } });
  ok('bulb to 80% → device gets 802', await until(() => bulb.state.dps[22] === 802), bulb.state.dps[22]);
  ok('and the app sees 80%', (await d.states())[1].state.brightness === 80);
  await d.command({ entityId: s[1].entityId, action: 'turn_off' });
  ok('bulb off', await until(() => bulb.state.dps[20] === false));

  plug.press(1, false);
  ok('someone switches the plug off at the wall → app sees it', await until(async () => (await d.states())[0].state.on === false));

  ok('unknown action refused', /can't/.test(await rejects(d.command({ entityId: s[0].entityId, action: 'set_mode' })) || ''));
  ok('unknown device refused', /unknown device/.test(await rejects(d.command({ entityId: 'switch.tuya_nope', action: 'turn_on' })) || ''));

  // Wi-Fi blip: connection drops, the driver reconnects by itself
  plug.dropClients();
  ok('after a drop the plug shows as unavailable', await until(async () => (await d.states())[0].state.unavailable, 3000));
  ok('…and reconnects by itself', await until(async () => !(await d.states())[0].state.unavailable, 8000));
  await d.command({ entityId: s[0].entityId, action: 'turn_on' });
  ok('commands work again after reconnecting', await until(() => plug.state.dps[1] === true));
  d.close();

  // wrong key (device re-paired in Smart Life): it must not show as working
  const wrong = tuya.create({ devices: [{ ...plugDef, key: 'zzzzzzzzzzzzzzzz', ip: '127.0.0.1', port: plug.port }] });
  await sleep(2500);
  const ws = (await wrong.states())[0];
  ok('wrong local key: shown as unavailable, not as working', ws.state.unavailable === true, JSON.stringify(ws.state));
  ok('…and says the key is probably wrong', /local key/.test(ws.state.error || ''), ws.state.error);
  ok('commands to it are refused with a reason', (await rejects(wrong.command({ entityId: ws.entityId, action: 'turn_on' }))) !== null);
  wrong.close();

  // device switched off at the mains
  await bulb.stop();
  const gone = tuya.create({ devices: [{ ...bulbDef, ip: '127.0.0.1', port: bulb.port }] });
  await sleep(1500);
  ok('unplugged device: unavailable with a reason', (await gone.states())[0].state.unavailable && !!(await gone.states())[0].state.error, JSON.stringify((await gone.states())[0].state));
  gone.close();

  ok('no device file: clear setup message', /tuya-devices.json/.test((() => { try { tuya.create({ devices: [] }); } catch (e) { return e.message; } })() || ''));
  await plug.stop();
  console.log(`\n${pass} passed, ${failN} failed`);
  process.exit(failN ? 1 : 0);
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
