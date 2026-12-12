#!/usr/bin/env node
// FamilyChat home bridge. Runs on a small always-on computer at home (or alone with --simulate).
// Talks to each brand directly (drivers/); Home Assistant is optional.
// Every 2 s it sends device states to FamilyChat and runs any commands the family queued in the app.
// Only outbound HTTPS calls: nothing at home is opened to the internet.
//
// Settings (environment variables or a .env file next to this script):
//   FC_HUB_TOKEN   the token shown once when you add the hub in the app (Home tab → Add hub)   [required]
//   FC_URL, FC_ANON_KEY   FamilyChat's Supabase address + public key (defaults built in)
//   EVL_HOST       Envisalink IP for the DSC alarm, e.g. 192.168.1.50 (see drivers/envisalink.js for
//                  EVL_PASSWORD, EVL_ZONES like "1:Front door,2:Motion", EVL_PARTITION)
//   TAPO_CAMERAS   Tapo cameras, e.g. "192.168.1.60=Driveway" + TAPO_USER / TAPO_PASS (see drivers/tapo.js)
//   (ecobee)       pair once with  node tools/pair-homekit.js  (saved in homekit-pairings.json)
//   (Smart Life)   tuya-devices.json + tuya-snapshot.json from tinytuya's wizard (see drivers/tuya.js);
//                  TUYA_ROOMS optional JSON {"Device name":"Room"}
//   HA_URL         optional Home Assistant, e.g. http://homeassistant.local:8123
//   HA_TOKEN       a Home Assistant long-lived access token (Profile → Security)
//   ALARM_CODE     a DSC user code, used to disarm (stays at home, never sent to FamilyChat)
//   INCLUDE        optional comma list of HA entity ids to show; default: every supported device
//   ROOMS          optional JSON {"entity_id":"Room"} to group devices
//   SIM_PORT       simulator control port (default 8124, localhost only)
'use strict';
const fs = require('fs');
const path = require('path');

loadDotEnv(path.join(__dirname, '.env'));
const SIM = process.argv.includes('--simulate');
const ONCE = process.argv.includes('--once');
const FC_URL = process.env.FC_URL || 'https://pzbgpvihuqdhsoseiqko.supabase.co';
// FamilyChat's public (anon) key: the same one shipped inside the app, so not a secret. The hub token is.
const FC_ANON_KEY = process.env.FC_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB6YmdwdmlodXFkaHNvc2VpcWtvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY2MjYxODYsImV4cCI6MjA5MjIwMjE4Nn0.VuAQDj-dLnvTLGRtB-3gjLX2ZvTQVOaXGJe03rrHX7M';
const TOKEN = process.env.FC_HUB_TOKEN;
const INTERVAL_MS = 2000;

if (!TOKEN) { console.error('No hub token yet: run  familychat-bridge setup'); process.exit(3); }

// Each brand is a "driver" with states() / command() / snapshot(). The bridge merges them.
const drivers = [];
if (SIM) drivers.push(require('./simulator').create({ port: Number(process.env.SIM_PORT || 8124) }));
else {
  if (process.env.EVL_HOST) drivers.push(require('./drivers/envisalink').create({ log }));    // DSC alarm, direct
  if (process.env.TAPO_CAMERAS) drivers.push(require('./drivers/tapo').create({ log }));     // Tapo cameras, direct RTSP
  if (fs.existsSync(require('./drivers/homekit').DEFAULT_FILE)) drivers.push(require('./drivers/homekit').create({ log }));   // ecobee via HomeKit
  if (fs.existsSync(path.join(__dirname, 'tuya-devices.json'))) drivers.push(require('./drivers/tuya').create({ log }));   // Smart Life, local
  if (process.env.HA_URL) drivers.push(homeAssistant());                                        // optional, anything else
  if (!drivers.length) { console.error('Nothing to connect: set EVL_HOST (Envisalink), TAPO_CAMERAS, pair a thermostat (tools/pair-homekit.js), add tuya-devices.json and/or set HA_URL, or run with --simulate.'); process.exit(3); }   // 3 = nothing set up yet: the service waits instead of restarting
}
const owner = new Map();       // entityId -> driver that reported it
const source = {
  async states() {
    const out = [];
    for (const d of drivers) {
      try { for (const e of await d.states()) { owner.set(e.entityId, d); out.push(e); } }
      catch (e) { log(`a driver failed to report: ${e.message}`); }
    }
    return out;
  },
  command(cmd) { const d = owner.get(cmd.entityId); if (!d) throw new Error('that device isn’t connected right now'); return d.command(cmd); },
  snapshot(id) { const d = owner.get(id); if (!d?.snapshot) throw new Error('no camera driver for this device'); return d.snapshot(id); },
  close() { drivers.forEach((d) => d.close?.()); },
};

async function rpc(fn, args) {
  const res = await fetch(`${FC_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: FC_ANON_KEY, Authorization: `Bearer ${FC_ANON_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(10000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${fn}: ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

let failures = 0;
async function tick() {
  try {
    const states = await source.states();
    const { commands } = await rpc('fc_home_bridge_sync', { p_token: TOKEN, p_states: states });
    for (const cmd of commands) {
      try {
        if (cmd.action === 'snapshot') {
          const jpeg = await source.snapshot(cmd.entityId);
          await rpc('fc_home_bridge_snapshot', { p_token: TOKEN, p_entity: cmd.entityId, p_jpeg_base64: jpeg.toString('base64') });
        } else {
          await source.command(cmd);
          log(`ran ${cmd.action} on ${cmd.entityId}`);
        }
        await rpc('fc_home_bridge_result', { p_token: TOKEN, p_command: cmd.id, p_ok: true, p_result: null });
      } catch (e) {
        log(`command ${cmd.action} on ${cmd.entityId} failed: ${e.message}`);
        await rpc('fc_home_bridge_result', { p_token: TOKEN, p_command: cmd.id, p_ok: false, p_result: { error: e.message } }).catch(() => {});
      }
    }
    if (failures) log('connection restored');
    failures = 0;
  } catch (e) {
    failures++;
    if (failures === 1 || failures % 30 === 0) log(`sync failed (${failures}x): ${e.message}`);
    if (/Invalid hub token/.test(e.message)) { console.error('The hub token was rejected. Add the hub again in the app and update FC_HUB_TOKEN.'); fatal = 2; }
  }
}

let fatal = 0;   // set when the bridge must stop for good (e.g. 2 = hub token rejected)
async function loop() {
  log(`bridge started (${SIM ? 'SIMULATED house' : [process.env.EVL_HOST && `Envisalink ${process.env.EVL_HOST}`, process.env.TAPO_CAMERAS && `Tapo ${process.env.TAPO_CAMERAS.split(',').length} camera(s)`, fs.existsSync(require('./drivers/homekit').DEFAULT_FILE) && 'HomeKit thermostat', fs.existsSync(path.join(__dirname, 'tuya-devices.json')) && 'Smart Life', process.env.HA_URL && `Home Assistant ${process.env.HA_URL}`].filter(Boolean).join(' + ')})`);
  do {
    const t0 = Date.now();
    await tick();
    if (ONCE || fatal) break;
    await new Promise((r) => setTimeout(r, Math.max(200, INTERVAL_MS - (Date.now() - t0))));
  } while (true);
  source.close?.();
  // exit code 2 tells the service to wait for a fix. Leave a moment for sockets to close first: exiting in the middle
  // of a request crashes Node on Windows, and then the service would restart it every few seconds.
  if (fatal) { process.exitCode = fatal; setTimeout(() => process.exit(fatal), 1000).unref(); }
}

// ---------- Home Assistant (REST API on the local network) ----------
function homeAssistant() {
  const HA = (process.env.HA_URL || '').replace(/\/$/, '');
  const HA_TOKEN = process.env.HA_TOKEN;
  if (!HA || !HA_TOKEN) { console.error('Set HA_URL and HA_TOKEN, or run with --simulate.'); process.exit(1); }
  const include = (process.env.INCLUDE || '').split(',').map((s) => s.trim()).filter(Boolean);
  const rooms = JSON.parse(process.env.ROOMS || '{}');
  const ZONE_CLASSES = ['door', 'window', 'motion', 'opening', 'garage_door', 'occupancy', 'smoke', 'moisture'];
  const ha = async (p, body) => {
    const res = await fetch(HA + p, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${HA_TOKEN}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`Home Assistant ${p}: ${res.status}`);
    return p.startsWith('/api/camera_proxy') ? Buffer.from(await res.arrayBuffer()) : res.json();
  };
  const kindOf = (e) => {
    const [domain] = e.entity_id.split('.');
    if (domain === 'alarm_control_panel') return 'alarm';
    if (domain === 'binary_sensor' && ZONE_CLASSES.includes(e.attributes.device_class)) return 'zone';
    if (['camera', 'climate', 'light', 'switch', 'lock'].includes(domain)) return domain;
    return null;
  };
  const toState = (kind, e) => {
    const a = e.attributes;
    switch (kind) {
      case 'alarm': return { state: e.state };
      case 'zone': return { open: e.state === 'on', unavailable: e.state === 'unavailable' };
      case 'light': return { on: e.state === 'on', brightness: a.brightness != null ? Math.round(a.brightness / 2.55) : null };
      case 'switch': return { on: e.state === 'on' };
      case 'lock': return { locked: e.state === 'locked', jammed: e.state === 'jammed' };
      case 'climate': return { current: a.current_temperature, target: a.temperature ?? a.target_temp_low, mode: e.state === 'heat_cool' ? 'auto' : e.state,
                               humidity: a.current_humidity ?? null, action: a.hvac_action ?? null };
      default: return {};
    }
  };
  return {
    async states() {
      const all = await ha('/api/states');
      return all.filter((e) => (!include.length || include.includes(e.entity_id)) && kindOf(e)).map((e) => ({
        entityId: e.entity_id, kind: kindOf(e), name: e.attributes.friendly_name || e.entity_id, room: rooms[e.entity_id] || null,
        state: toState(kindOf(e), e), attrs: { deviceClass: e.attributes.device_class || null },
      }));
    },
    async command({ entityId, kind, action, params }) {
      const code = process.env.ALARM_CODE;
      const call = (domain, service, data = {}) => ha(`/api/services/${domain}/${service}`, { entity_id: entityId, ...data });
      if (kind === 'alarm') {
        if (params && Array.isArray(params.bypass) && params.bypass.length) throw new Error('bypassing zones isn’t possible through Home Assistant; connect the Envisalink directly (EVL_HOST)');
        const svc = { arm_home: 'alarm_arm_home', arm_away: 'alarm_arm_away', disarm: 'alarm_disarm' }[action];
        return call('alarm_control_panel', svc, code ? { code } : {});
      }
      if (kind === 'light') return call('light', action, action === 'turn_on' && params.brightness ? { brightness_pct: params.brightness } : {});
      if (kind === 'switch') return call('switch', action);
      if (kind === 'lock') return call('lock', action);
      if (kind === 'climate' && action === 'set_temperature') return call('climate', 'set_temperature', { temperature: params.target });
      if (kind === 'climate' && action === 'set_mode') return call('climate', 'set_hvac_mode', { hvac_mode: params.mode === 'auto' ? 'heat_cool' : params.mode });
      throw new Error(`unsupported ${kind}.${action}`);
    },
    snapshot: (entityId) => ha(`/api/camera_proxy/${entityId}`),
  };
}

function log(msg) { console.log(`${new Date().toISOString().slice(0, 19).replace('T', ' ')}  ${msg}`); }
function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

loop();
