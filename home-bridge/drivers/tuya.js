// Smart Life (Tuya) plugs, switches and bulbs, controlled locally on the home network with tuyapi.
// No Tuya cloud while running. The cloud is used ONCE to get each device's local key:
//
//   1. Make a free Tuya developer project and link your Smart Life app to it
//      (steps: https://github.com/jasonacox/tinytuya#setup-wizard---getting-local-keys).
//   2. On the hub computer:  pip install tinytuya   then   python -m tinytuya wizard
//      It writes devices.json (names, ids, local keys) and snapshot.json (IP addresses).
//   3. Copy both next to the bridge as  tuya-devices.json  and  tuya-snapshot.json.
//   Keep them private: the local key is what controls the device. If you re-pair a device in the
//   Smart Life app its key changes: run the wizard again.
//
// Devices on protocol 3.1–3.5 are supported (tuyapi). Battery sensors that sleep are not.
const fs = require('fs');
const path = require('path');
const TuyAPI = require('tuyapi');

const DIR = path.join(__dirname, '..');
const LIGHT_CATS = ['dj', 'dd', 'xdd', 'fwd', 'tgq', 'tgkg', 'dc'];       // bulbs, strips, dimmers
const SWITCH_CATS = ['cz', 'pc', 'kg', 'tdq', 'fs', 'ckmkzq', 'bh', 'qn'];  // plugs, power strips, switches…
const SWITCH_CODES = ['switch_led', 'switch_1', 'switch', 'led_switch', 'switch_on'];
const BRIGHT_CODES = ['bright_value_v2', 'bright_value', 'bright_value_1'];

function loadDevices(dir = DIR) {
  const file = path.join(dir, 'tuya-devices.json');
  if (!fs.existsSync(file)) return [];
  const list = JSON.parse(fs.readFileSync(file, 'utf8'));
  const snapFile = path.join(dir, 'tuya-snapshot.json');
  const snap = fs.existsSync(snapFile) ? JSON.parse(fs.readFileSync(snapFile, 'utf8')).devices || [] : [];
  return list.map((d) => ({ ...d, ip: d.ip || snap.find((s) => s.id === d.id)?.ip || null, version: String(d.version || snap.find((s) => s.id === d.id)?.ver || '3.3') }));
}

// what to control on this device: which data point (dp) switches it, which sets brightness
function describe(d) {
  const mapping = d.mapping || {};
  const byCode = (codes) => { for (const c of codes) for (const [dp, m] of Object.entries(mapping)) if (m.code === c) return { dp, ...m }; return null; };
  const sw = byCode(SWITCH_CODES) || { dp: '1' };
  const br = byCode(BRIGHT_CODES);
  let range = null;
  if (br) { let v = br.values; if (typeof v === 'string') { try { v = JSON.parse(v); } catch { v = null; } } range = { min: v?.min ?? 10, max: v?.max ?? 1000 }; }
  const cat = d.category || '';
  const kind = LIGHT_CATS.includes(cat) || br ? 'light' : 'switch';
  return { kind, swDp: String(sw.dp), brDp: br ? String(br.dp) : null, range, known: LIGHT_CATS.includes(cat) || SWITCH_CATS.includes(cat) || !!mapping[sw.dp] };
}

const pct = (v, r) => (v == null || !r ? null : Math.max(1, Math.round(((v - r.min) / (r.max - r.min)) * 100)));
const raw = (p, r) => Math.round(r.min + (Math.max(1, Math.min(100, p)) / 100) * (r.max - r.min));

function create(opts = {}) {
  const log = opts.log || (() => {});
  const list = (opts.devices || loadDevices(opts.dir)).filter((d) => d.id && d.key);
  if (!list.length) throw new Error('No Smart Life devices: copy tinytuya’s devices.json here as tuya-devices.json (see drivers/tuya.js).');
  const rooms = opts.rooms || JSON.parse(process.env.TUYA_ROOMS || '{}');     // {"Christmas tree":"Living room"}

  const devs = list.map((d) => {
    const info = describe(d);
    return { ...d, ...info, name: d.name || `Device ${d.id.slice(-4)}`, dps: {}, online: false, error: null, api: null, retry: 0, timer: null };
  });
  let closed = false;

  function connect(d) {
    if (closed) return;
    if (!d.ip && !opts.allowFind) { d.error = 'IP address unknown: run the tinytuya scan again'; return; }
    const api = new TuyAPI({ id: d.id, key: d.key, ip: d.ip || undefined, port: d.port || 6668, version: d.version, issueGetOnConnect: true, issueRefreshOnConnect: false });
    d.api = api;
    // "connected" only means the network socket opened. A device counts as working once it has answered
    // with real data: with a wrong local key the socket opens and the device then hangs up.
    const keyWrong = () => { d.online = false; d.error = 'the device didn’t answer properly: its local key is probably wrong (run the tinytuya wizard again)'; };
    api.on('connected', () => {
      d.answered = false;
      clearTimeout(d.answerT);
      d.answerT = setTimeout(() => { if (!d.answered && d.api === api) keyWrong(); }, 5000);
    });
    const alive = () => { if (!d.online) log(`${d.name}: working`); d.online = true; d.answered = true; d.error = null; d.retry = 0; d.silentDrops = 0; };
    // data that isn't an object means it couldn't be decrypted: wrong key
    api.on('data', (data) => { if (data && data.dps) { Object.assign(d.dps, data.dps); alive(); } else if (typeof data === 'string' && data.length && !d.answered) keyWrong(); });
    api.on('dp-refresh', (data) => { if (data && data.dps) { Object.assign(d.dps, data.dps); alive(); } });
    api.on('error', (e) => { d.error = /key|decrypt|parse/i.test(e.message || '') ? 'the device rejected its key: run the tinytuya wizard again' : 'can’t reach the device'; });
    api.on('disconnected', () => {
      if (d.api !== api) return;
      d.online = false;
      if (!d.answered) {
        d.silentDrops = (d.silentDrops || 0) + 1;
        if (d.silentDrops >= 2) keyWrong();
      }
      if (closed) return;
      const wait = Math.min(60000, 1000 * 2 ** d.retry++);
      d.timer = setTimeout(() => connect(d), wait);
    });
    (d.ip ? Promise.resolve() : api.find({ timeout: 10 }))
      .then(() => api.connect())
      .catch((e) => { d.error ||= 'can’t reach the device'; log(`${d.name}: ${e.message}`); api.emit('disconnected'); });
  }
  devs.forEach(connect);

  const entity = (d) => `${d.kind}.tuya_${d.id}`;
  return {
    _devs: devs,
    async states() {
      return devs.map((d, i) => {
        const on = d.dps[d.swDp];
        const brightness = d.brDp ? pct(d.dps[d.brDp], d.range) : null;
        return {
          entityId: entity(d), kind: d.kind, name: d.name, room: rooms[d.name] || null, sortOrder: 200 + i,
          state: d.kind === 'light' ? { on: !!on, brightness: on ? brightness : null, unavailable: !d.online, error: d.online ? null : d.error } : { on: !!on, unavailable: !d.online, error: d.online ? null : d.error },
          attrs: { brand: 'Smart Life' },
        };
      });
    },
    async command({ entityId, action, params = {} }) {
      const d = devs.find((x) => entity(x) === entityId);
      if (!d) throw new Error('unknown device');
      if (!d.online || !d.api) throw new Error(d.error || 'the device is offline');
      if (action !== 'turn_on' && action !== 'turn_off') throw new Error(`${d.name} can't ${action}`);
      const data = { [d.swDp]: action === 'turn_on' };
      if (action === 'turn_on' && params.brightness && d.brDp) data[d.brDp] = raw(params.brightness, d.range);
      await d.api.set({ multiple: true, data });
      Object.assign(d.dps, data);          // the device confirms with a status push; show it now
    },
    close() { closed = true; for (const d of devs) { clearTimeout(d.timer); clearTimeout(d.answerT); try { d.api?.disconnect(); } catch { /* gone */ } } },
  };
}

module.exports = { create, describe, loadDevices, pct, raw };
