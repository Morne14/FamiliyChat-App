// HomeKit thermostats (the ecobee Essential), controlled directly on the home network: no ecobee cloud,
// no Apple device, no Home Assistant. Pair once with  node tools/pair-homekit.js ; pairings are kept in
// homekit-pairings.json next to the bridge (private: it is the key to the thermostat).
// A HomeKit device pairs with ONE controller: if it is in Apple Home, remove it there first.
// The ecobee app keeps working (it uses ecobee's cloud, separately).
const fs = require('fs');
const path = require('path');
const { HttpClient, IPDiscovery } = require('hap-controller');

const short = (uuid) => parseInt(String(uuid).split('-')[0], 16);    // "0000004A-0000-…" → 0x4A
const T = { THERMOSTAT: 0x4a, CUR_STATE: 0x0f, TGT_STATE: 0x33, CUR_TEMP: 0x11, TGT_TEMP: 0x35, HUMIDITY: 0x10, HEAT_TH: 0x12, COOL_TH: 0x0d, NAME: 0x23 };
const MODE_TO_HK = { off: 0, heat: 1, cool: 2, auto: 3 };
const HK_TO_MODE = ['off', 'heat', 'cool', 'auto'];
const ACTION = ['idle', 'heating', 'cooling'];
const DEFAULT_FILE = path.join(__dirname, '..', 'homekit-pairings.json');

const loadPairings = (file = DEFAULT_FILE) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {});
const savePairings = (p, file = DEFAULT_FILE) => fs.writeFileSync(file, JSON.stringify(p, null, 2), { mode: 0o600 });

// find a paired device's current address (it can change when the router hands out a new IP)
function rediscover(id, ms = 8000) {
  return new Promise((resolve) => {
    const d = new IPDiscovery();
    const t = setTimeout(() => { d.stop(); resolve(null); }, ms);
    d.on('serviceUp', (s) => { if (s.id === id) { clearTimeout(t); d.stop(); resolve({ address: s.address, port: s.port }); } });
    d.start();
  });
}

function create(opts = {}) {
  const file = opts.file || DEFAULT_FILE;
  const pairings = opts.pairings || loadPairings(file);
  const log = opts.log || (() => {});
  const pollMs = opts.pollMs ?? 10000;
  const ids = Object.keys(pairings);
  if (!ids.length) throw new Error('No HomeKit devices paired yet: run  node tools/pair-homekit.js');

  const devs = ids.map((id) => ({ id, ...pairings[id], client: null, map: null, state: null, error: null, busy: false }));

  const clientFor = (d) => (d.client ||= new HttpClient(d.id, d.address, d.port, d.pairing, { usePersistentConnections: true }));
  async function reset(d) { try { await d.client?.close(); } catch { /* already gone */ } d.client = null; }

  async function learn(d) {                    // which characteristic is which (aid.iid)
    const { accessories } = await clientFor(d).getAccessories();
    for (const a of accessories) {
      const svc = a.services.find((s) => short(s.type) === T.THERMOSTAT);
      if (!svc) continue;
      const m = {};
      for (const ch of svc.characteristics) for (const [k, v] of Object.entries(T)) if (short(ch.type) === v) m[k] = `${a.aid}.${ch.iid}`;
      d.map = m;
      return;
    }
    throw new Error('no thermostat found on this HomeKit device');
  }

  async function read(d) {
    if (!d.map) await learn(d);
    const keys = ['CUR_STATE', 'TGT_STATE', 'CUR_TEMP', 'TGT_TEMP', 'HUMIDITY', 'HEAT_TH', 'COOL_TH'].filter((k) => d.map[k]);
    const r = await clientFor(d).getCharacteristics(keys.map((k) => d.map[k]));
    const v = {};
    for (const c of r.characteristics) { const k = keys.find((kk) => d.map[kk] === `${c.aid}.${c.iid}`); if (k) v[k] = c.value; }
    const mode = HK_TO_MODE[v.TGT_STATE] || 'off';
    d.state = {
      current: v.CUR_TEMP != null ? Math.round(v.CUR_TEMP * 10) / 10 : null,
      // in auto, show the middle of the heat/cool band as the "set to" number
      target: mode === 'auto' && v.HEAT_TH != null && v.COOL_TH != null ? Math.round(((v.HEAT_TH + v.COOL_TH) / 2) * 2) / 2 : v.TGT_TEMP ?? null,
      mode, humidity: v.HUMIDITY ?? null, action: mode === 'off' ? 'off' : ACTION[v.CUR_STATE] || 'idle',
      heatTo: v.HEAT_TH ?? null, coolTo: v.COOL_TH ?? null,
    };
    if (d.error) log(`${d.name}: back`);
    d.error = null;
  }

  // retry once after reconnecting, and once more after finding a new IP address
  async function withRetry(d, fn) {
    try { return await fn(); } catch (e1) {
      await reset(d);
      try { return await fn(); } catch (e2) {
        const found = await rediscover(d.id, opts.discoverMs ?? 8000);
        if (found && (found.address !== d.address || found.port !== d.port)) {
          log(`${d.name} moved to ${found.address}:${found.port}`);
          Object.assign(d, found); pairings[d.id] = { ...pairings[d.id], ...found };
          if (!opts.pairings) savePairings(pairings, file);
          await reset(d);
          return fn();
        }
        throw e2;
      }
    }
  }

  async function pollAll() {
    for (const d of devs) {
      if (d.busy) continue;
      d.busy = true;
      try { await withRetry(d, () => read(d)); } catch (e) {
        const msg = /pair|M4|authentic/i.test(e.message) ? 'the thermostat no longer accepts this pairing: pair again' : 'can’t reach the thermostat';
        if (d.error !== msg) log(`${d.name}: ${msg} (${e.message})`);
        d.error = msg;
      } finally { d.busy = false; }
    }
  }
  const ready = pollAll();
  const timer = pollMs ? setInterval(pollAll, pollMs) : null;

  const entity = (d) => `climate.homekit_${d.id.replace(/[^a-z0-9]/gi, '').toLowerCase()}`;
  return {
    ready,
    async states() {
      // a thermostat that never answered is still listed when there is a reason to show (e.g. "pair again")
      return devs.filter((d) => d.state || d.error).map((d) => ({
        entityId: entity(d), kind: 'climate', name: d.name || 'Thermostat', room: d.room || null, sortOrder: 50,
        state: { ...(d.state || {}), error: d.error }, attrs: { brand: 'ecobee (HomeKit)' },
      }));
    },
    async command({ entityId, action, params = {} }) {
      const d = devs.find((x) => entity(x) === entityId);
      if (!d) throw new Error('unknown thermostat');
      await withRetry(d, async () => {
        if (!d.map) await learn(d);
        const c = clientFor(d);
        if (action === 'set_mode') {
          if (!(params.mode in MODE_TO_HK)) throw new Error(`unknown mode ${params.mode}`);
          await c.setCharacteristics({ [d.map.TGT_STATE]: MODE_TO_HK[params.mode] });
        } else if (action === 'set_temperature') {
          const t = Number(params.target);
          if (!(t >= 10 && t <= 30)) throw new Error('temperature must be 10–30°');
          if (d.state?.mode === 'auto' && d.map.HEAT_TH && d.map.COOL_TH) {
            // auto keeps a band: heat below target−1, cool above target+1 (ecobee needs a gap between them)
            await c.setCharacteristics({ [d.map.HEAT_TH]: t - 1, [d.map.COOL_TH]: t + 1 });
          } else {
            await c.setCharacteristics({ [d.map.TGT_TEMP]: t });
          }
        } else throw new Error(`the thermostat can't ${action}`);
      });
      await read(d).catch(() => {});        // show the new setting straight away
    },
    async close() { if (timer) clearInterval(timer); for (const d of devs) await reset(d); },
  };
}

module.exports = { create, loadPairings, savePairings, DEFAULT_FILE, short };
