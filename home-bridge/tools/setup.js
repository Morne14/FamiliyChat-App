// Interactive setup: asks a few questions and writes the bridge's .env (private settings).
// Run again any time to change something: current answers are offered as defaults (Enter keeps them).
//   node tools/setup.js
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const ENV = process.env.FC_ENV_FILE || path.join(__dirname, '..', '.env');

// ---- one reader for the whole run (works when answers are typed or piped) ----
const rl = readline.createInterface({ input: process.stdin });
const lines = [], waiting = [];
rl.on('line', (l) => (waiting.length ? waiting.shift()(l) : lines.push(l)));
rl.on('close', () => { while (waiting.length) waiting.shift()(null); });
const read = () => (lines.length ? Promise.resolve(lines.shift()) : new Promise((r) => waiting.push(r)));
async function ask(q, def = '', { secret = false } = {}) {
  const shown = def ? (secret ? ' [keep current]' : ` [${def}]`) : '';
  process.stdout.write(`${q}${shown}: `);
  const a = await read();
  if (a === null) return def;              // input ended: keep defaults
  return a.trim() === '' ? def : a.trim();
}
const yes = async (q, def) => /^y/i.test(await ask(`${q} (y/n)`, def ? 'y' : 'n'));

function readEnv() {
  if (!fs.existsSync(ENV)) return {};
  const o = {};
  for (const line of fs.readFileSync(ENV, 'utf8').split(/\r?\n/)) { const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line); if (m) o[m[1]] = m[2]; }
  return o;
}

(async () => {
  const cur = readEnv();
  const out = { ...cur };
  console.log('\nFamilyChat home bridge setup. Press Enter to keep the value in [brackets].\n');

  // 1. FamilyChat
  console.log('1) FamilyChat: in the app, Home tab → Add hub (owner only). It shows a token once.');
  out.FC_HUB_TOKEN = await ask('   Hub token', cur.FC_HUB_TOKEN, { secret: true });
  if (!/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{20,}$/.test(out.FC_HUB_TOKEN || '')) console.log('   ⚠ That does not look like a hub token (it is "id.secret"). You can fix it later by running setup again.');

  // 2. Alarm
  console.log('\n2) DSC alarm through the Envisalink');
  if (await yes('   Do you have an Envisalink connected?', !!cur.EVL_HOST)) {
    out.EVL_HOST = await ask('   Envisalink IP address (give it a fixed address in the router)', cur.EVL_HOST);
    out.EVL_PASSWORD = await ask('   Envisalink password (default "user"; change it on the Envisalink web page first)', cur.EVL_PASSWORD || 'user', { secret: !!cur.EVL_PASSWORD });
    out.ALARM_CODE = await ask('   A DSC user code for disarming from the app (stays on this computer)', cur.ALARM_CODE, { secret: true });
    out.EVL_ZONES = await ask('   Zone names, e.g. 1:Front door,2:Motion', cur.EVL_ZONES || '1:Front / garage door,2:Motion,3:Washroom window,4:Stairs,5:Kitchen window,6:Back door,7:Family room window,8:Basement');
  } else { delete out.EVL_HOST; }

  // 3. Cameras
  console.log('\n3) Tapo cameras (Tapo app → camera → Settings → Advanced settings → Camera account)');
  if (await yes('   Add Tapo cameras?', !!cur.TAPO_CAMERAS)) {
    out.TAPO_CAMERAS = await ask('   Cameras as ip=Name, comma separated', cur.TAPO_CAMERAS || '192.168.1.60=Driveway');
    out.TAPO_USER = await ask('   Camera account username', cur.TAPO_USER);
    out.TAPO_PASS = await ask('   Camera account password', cur.TAPO_PASS, { secret: true });
  } else { delete out.TAPO_CAMERAS; }

  // 4. Smart Life rooms (devices themselves come from tinytuya)
  console.log('\n4) Smart Life: devices come from tuya-devices.json (see HUB-SETUP.md, step 7).');
  out.TUYA_ROOMS = await ask('   Optional rooms as JSON, e.g. {"Christmas tree":"Living room"}', cur.TUYA_ROOMS || '');
  if (out.TUYA_ROOMS) { try { JSON.parse(out.TUYA_ROOMS); } catch { console.log('   ⚠ Not valid JSON, rooms ignored.'); out.TUYA_ROOMS = ''; } }

  // write: private file, one setting per line, no blanks
  const order = ['FC_HUB_TOKEN', 'FC_ANON_KEY', 'FC_URL', 'EVL_HOST', 'EVL_PORT', 'EVL_PASSWORD', 'ALARM_CODE', 'EVL_ZONES', 'EVL_PARTITION', 'TAPO_CAMERAS', 'TAPO_USER', 'TAPO_PASS', 'TAPO_STREAM', 'TUYA_ROOMS', 'HA_URL', 'HA_TOKEN'];
  const keys = [...order.filter((k) => out[k]), ...Object.keys(out).filter((k) => !order.includes(k) && out[k])];
  const body = `# FamilyChat home bridge settings. PRIVATE: holds the hub token and device passwords.\n# Written by tools/setup.js on ${new Date().toISOString().slice(0, 10)}. Run it again to change anything.\n${keys.map((k) => `${k}=${out[k]}`).join('\n')}\n`;
  fs.writeFileSync(ENV, body, { mode: 0o600 });
  try { fs.chmodSync(ENV, 0o600); } catch { /* Windows */ }
  console.log(`\nSaved ${keys.length} settings to ${ENV} (only readable by this user).`);
  console.log('Next: pair the ecobee (node tools/pair-homekit.js), add Smart Life (HUB-SETUP.md step 7), then  node tools/check.js');
  rl.close();
  process.exit(0);
})();
