// A pretend house for testing the app before any hardware exists.
// Mirrors the real DSC zone card, the Tapo camera, the ecobee and a few Smart Life / Cync devices.
// Control it from the PC while testing (localhost only):
//   http://127.0.0.1:8124/zone/6/open      open zone 6 (Back door)        .../close to close it
//   http://127.0.0.1:8124/state            see the whole simulated house
'use strict';
const http = require('http');
const jpeg = require('jpeg-js');

const EXIT_DELAY_MS = 10000, ENTRY_DELAY_MS = 10000;

function create({ port = 8124 } = {}) {
  const zones = ['Front / garage door', 'Motion', 'Washroom window', 'Stairs', 'Kitchen window', 'Back door', 'Family room window', 'Basement']
    .map((name, i) => ({ n: i + 1, name, open: false }));
  const house = {
    alarm: 'disarmed', timer: null, bypassed: new Set(),
    climate: { current: 20.5, target: 21, mode: 'heat', humidity: 41 },
    lights: { 'light.kitchen': { name: 'Kitchen lights', room: 'Kitchen', on: true, brightness: 80 },
              'light.living_room': { name: 'Living room lamp', room: 'Living room', on: false, brightness: 60 },
              'light.porch': { name: 'Porch light', room: 'Outside', on: false, brightness: 100 } },
    switches: { 'switch.christmas_tree': { name: 'Christmas tree', room: 'Living room', on: false } },
  };
  const setAlarm = (s) => { house.alarm = s; clearTimeout(house.timer); if (s === 'disarmed') house.bypassed.clear(); };
  const zoneChanged = (z) => {
    if (!z.open || house.bypassed.has(z.n)) return;
    const armed = house.alarm === 'armed_away' || (house.alarm === 'armed_home' && z.name !== 'Motion' && z.name !== 'Stairs');
    if (armed) { house.alarm = 'pending'; house.timer = setTimeout(() => { house.alarm = 'triggered'; }, ENTRY_DELAY_MS); }
  };

  const server = http.createServer((req, res) => {
    const m = /^\/zone\/(\d)\/(open|close)$/.exec(req.url);
    if (m) {
      const z = zones[Number(m[1]) - 1];
      if (!z) { res.writeHead(404).end('no such zone'); return; }
      z.open = m[2] === 'open'; zoneChanged(z);
      res.end(`${z.name} ${z.open ? 'opened' : 'closed'}; alarm ${house.alarm}\n`); return;
    }
    if (req.url === '/state') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ alarm: house.alarm, zones, ...house, timer: undefined }, null, 2)); return; }
    res.writeHead(404).end('try /zone/6/open or /state');
  }).listen(port, '127.0.0.1', () => console.log(`simulator control on http://127.0.0.1:${port}/state`));

  return {
    async states() {
      return [
        { entityId: 'alarm_control_panel.dsc', kind: 'alarm', name: 'House alarm', sortOrder: 0, state: { state: house.alarm } },
        ...zones.map((z) => ({ entityId: `binary_sensor.zone_${z.n}`, kind: 'zone', name: z.name, sortOrder: z.n, state: { open: z.open, bypassed: house.bypassed.has(z.n) }, attrs: { zone: z.n } })),
        { entityId: 'camera.tapo_driveway', kind: 'camera', name: 'Driveway (Tapo)', room: 'Outside', state: {} },
        { entityId: 'climate.ecobee', kind: 'climate', name: 'Thermostat', room: 'Hallway', state: { ...house.climate, action: house.climate.mode === 'off' ? 'idle' : house.climate.mode === 'cool' ? 'cooling' : 'heating' } },
        ...Object.entries(house.lights).map(([id, l]) => ({ entityId: id, kind: 'light', name: l.name, room: l.room, state: { on: l.on, brightness: l.on ? l.brightness : null } })),
        ...Object.entries(house.switches).map(([id, s]) => ({ entityId: id, kind: 'switch', name: s.name, room: s.room, state: { on: s.on } })),
      ];
    },
    async command({ entityId, kind, action, params }) {
      if (kind === 'alarm') {
        if (action === 'disarm') return setAlarm('disarmed');
        house.bypassed = new Set((params && params.bypass) || []);
        const open = zones.filter((z) => z.open && !house.bypassed.has(z.n) && !(action === 'arm_home' && (z.name === 'Motion' || z.name === 'Stairs')));
        if (open.length) { house.bypassed.clear(); throw new Error(`can't arm: ${open.map((z) => z.name).join(', ')} open`); }
        setAlarm('arming');
        house.timer = setTimeout(() => { house.alarm = action === 'arm_home' ? 'armed_home' : 'armed_away'; }, EXIT_DELAY_MS);
        return;
      }
      if (kind === 'light') { const l = house.lights[entityId]; l.on = action === 'turn_on'; if (params.brightness) l.brightness = params.brightness; return; }
      if (kind === 'switch') { house.switches[entityId].on = action === 'turn_on'; return; }
      if (kind === 'climate' && action === 'set_temperature') { house.climate.target = params.target; return; }
      if (kind === 'climate' && action === 'set_mode') { house.climate.mode = params.mode; return; }
      throw new Error(`simulator can't ${kind}.${action}`);
    },
    // a 320x180 test picture that changes every second, so a refreshing view is visible
    async snapshot() {
      const w = 320, h = 180, data = Buffer.alloc(w * h * 4), t = Date.now() / 1000;
      const bar = Math.floor((t % 8) / 8 * w);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, sky = y < h * 0.55;
        let r = sky ? 90 + y / 2 : 70, g = sky ? 130 + y / 3 : 85, b = sky ? 190 : 70;        // sky / driveway
        if (y > h * 0.55 && Math.abs(x - w / 2) < (y - h * 0.55) * 1.2) { r = 110; g = 110; b = 115; }   // road
        if (Math.abs(x - bar) < 3) { r = 255; g = 200; b = 60; }                                          // moving bar
        if (house.alarm === 'triggered' && (y < 6 || y > h - 6)) { r = 230; g = 30; b = 30; }             // red frame
        data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
      }
      return jpeg.encode({ data, width: w, height: h }, 70).data;
    },
    close() { server.close(); clearTimeout(house.timer); },
  };
}

module.exports = { create };
