// Doctor: checks every configured connection and says in plain words what is wrong.
//   node tools/check.js
// It reads devices but never changes anything (no arming, no switching), and it does NOT report to
// FamilyChat: that would mark the hub online, and the watchdog would then alert everyone when the
// check ends. Run it with the bridge service stopped: the Envisalink allows only one connection.
const fs = require('fs');
const path = require('path');
const dns = require('dns').promises;

const ROOT = path.join(__dirname, '..');
const ENV = process.env.FC_ENV_FILE || path.join(ROOT, '.env');
if (fs.existsSync(ENV)) for (const line of fs.readFileSync(ENV, 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
}
const E = process.env;
const results = [];
const line = (status, what, detail) => { results.push(status); console.log(`${{ ok: '✅', warn: '⚠️ ', bad: '❌', skip: '➖' }[status]} ${what}${detail ? `: ${detail}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);

async function checkFamilyChat() {
  if (!E.FC_HUB_TOKEN) return line('bad', 'Hub token', 'missing: run  node tools/setup.js');
  if (!/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{20,}$/.test(E.FC_HUB_TOKEN)) return line('bad', 'Hub token', 'doesn’t look right (it is "id.secret"); copy it again from the app');
  line('ok', 'Hub token', 'present');
  const url = E.FC_URL || 'https://pzbgpvihuqdhsoseiqko.supabase.co';
  try {
    await dns.lookup(new URL(url).hostname);
    const r = await fetch(`${url}/rest/v1/`, { signal: AbortSignal.timeout(8000) });
    line(r.status < 500 ? 'ok' : 'warn', 'Internet → FamilyChat', r.status < 500 ? 'reachable' : `server answered ${r.status}`);
  } catch (e) { line('bad', 'Internet → FamilyChat', `can’t reach it (${e.message}). Check this computer’s internet connection.`); }
}

async function checkAlarm() {
  if (!E.EVL_HOST) return line('skip', 'DSC alarm', 'not set up (no Envisalink)');
  if (!E.ALARM_CODE) line('warn', 'DSC alarm', 'no ALARM_CODE: arming works, disarming from the app won’t');
  const evl = require('../drivers/envisalink').create({});
  try {
    const t = Date.now();
    while (Date.now() - t < 10000 && !(evl._state.loggedIn && evl._state.alarm !== 'unknown')) await sleep(200);
    const st = evl._state;
    if (st.authFailed) return line('bad', 'DSC alarm', 'the Envisalink refused the password (EVL_PASSWORD). Its default is "user"; if you changed it on the Envisalink web page, use that.');
    if (!st.connected) return line('bad', 'DSC alarm', `can’t reach the Envisalink at ${E.EVL_HOST}. Is it powered, on the network, and is the IP right? Is the bridge service still running (only one connection allowed)?`);
    if (!st.loggedIn) return line('bad', 'DSC alarm', 'the Envisalink refused the password (EVL_PASSWORD)');
    const open = Object.entries(st.zones).filter(([, z]) => z.open).map(([n]) => n);
    line('ok', 'DSC alarm', `connected, panel ${st.alarm}${open.length ? `, open zones: ${open.join(', ')}` : ', all zones closed'}${st.trouble ? `, ${st.trouble}` : ''}`);
  } finally { evl.close(); }
}

async function checkCameras() {
  if (!E.TAPO_CAMERAS) return line('skip', 'Tapo cameras', 'not set up');
  let tapo;
  try { tapo = require('../drivers/tapo').create({}); } catch (e) { return line('bad', 'Tapo cameras', e.message); }
  try {
    for (const cam of await tapo.states()) {
      try {
        const t = Date.now();
        const jpg = await tapo.snapshot(cam.entityId);
        line('ok', `Camera "${cam.name}"`, `picture ${Math.round(jpg.length / 1024)} KB in ${((Date.now() - t) / 1000).toFixed(1)} s`);
      } catch (e) { line('bad', `Camera "${cam.name}"`, e.message); }
    }
  } finally { tapo.close(); }
}

async function checkThermostat() {
  const hk = require('../drivers/homekit');
  if (!fs.existsSync(hk.DEFAULT_FILE)) return line('skip', 'Thermostat (HomeKit)', 'not paired: node tools/pair-homekit.js');
  const d = hk.create({ pollMs: 0, log: () => {} });
  try {
    await withTimeout(d.ready, 30000, 'timed out');
    for (const s of await d.states()) {
      if (s.state.error) line('bad', `Thermostat "${s.name}"`, s.state.error);
      else line('ok', `Thermostat "${s.name}"`, `${s.state.current}° now, set to ${s.state.target}°, ${s.state.mode}`);
    }
    if (!(await d.states()).length) line('bad', 'Thermostat (HomeKit)', 'paired but not answering');
  } catch (e) { line('bad', 'Thermostat (HomeKit)', e.message); } finally { await d.close(); }
}

async function checkSmartLife() {
  if (!fs.existsSync(path.join(ROOT, 'tuya-devices.json'))) return line('skip', 'Smart Life', 'no tuya-devices.json (HUB-SETUP.md step 7)');
  let t;
  try { t = require('../drivers/tuya').create({ log: () => {} }); } catch (e) { return line('bad', 'Smart Life', e.message); }
  try {
    await sleep(7000);                          // give each device time to answer (or to fail the key check)
    for (const s of await t.states()) {
      if (s.state.unavailable) line('bad', `Smart Life "${s.name}"`, s.state.error || 'not answering (switched off at the wall? wrong IP?)');
      else line('ok', `Smart Life "${s.name}"`, s.state.on ? `on${s.state.brightness ? ` at ${s.state.brightness}%` : ''}` : 'off');
    }
  } finally { t.close(); }
}

(async () => {
  console.log('\nChecking the home bridge connections (nothing is changed)…\n');
  for (const f of [checkFamilyChat, checkAlarm, checkCameras, checkThermostat, checkSmartLife]) {
    try { await f(); } catch (e) { line('bad', f.name.replace('check', ''), e.message); }
  }
  const bad = results.filter((r) => r === 'bad').length;
  const okN = results.filter((r) => r === 'ok').length;
  console.log(`\n${bad ? `${bad} problem${bad > 1 ? 's' : ''} to fix` : 'All set up connections work.'} (${okN} ok)`);
  if (!bad) console.log('Start (or restart) the bridge:  sudo systemctl restart familychat-bridge');
  process.exit(bad ? 1 : 0);
})();
