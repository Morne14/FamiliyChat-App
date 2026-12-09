// Pair the bridge with a HomeKit thermostat (the ecobee), once.
//   node tools/pair-homekit.js                      → looks for unpaired HomeKit devices on the network
//   node tools/pair-homekit.js <ip> <port> <id>     → pair a specific device (if the search finds nothing)
// The 8-digit HomeKit code looks like 123-45-678. On an ecobee it is shown on the thermostat screen when
// HomeKit pairing is available, and printed on the HomeKit label/card that came in the box.
// If the ecobee is already in Apple Home, remove it there first (a HomeKit device has one controller).
const readline = require('readline');
const { HttpClient, IPDiscovery } = require('hap-controller');
const { loadPairings, savePairings } = require('../drivers/homekit');

// one reader for the whole run (a new reader per question loses lines typed or pasted ahead)
const rl = readline.createInterface({ input: process.stdin });
const lines = [], waiting = [];
rl.on('line', (l) => (waiting.length ? waiting.shift()(l.trim()) : lines.push(l.trim())));
rl.on('close', () => { while (waiting.length) waiting.shift()(''); });
const ask = (q) => { process.stdout.write(q); return lines.length ? Promise.resolve(lines.shift()) : new Promise((r) => waiting.push(r)); };

function find(ms = 10000) {
  return new Promise((resolve) => {
    const seen = new Map();
    const d = new IPDiscovery();
    d.on('serviceUp', (s) => seen.set(s.id, s));
    d.start();
    setTimeout(() => { d.stop(); resolve([...seen.values()]); }, ms);
  });
}

(async () => {
  let target;
  if (process.argv[4]) {
    target = { address: process.argv[2], port: Number(process.argv[3]), id: process.argv[4], name: 'Thermostat', availableToPair: true };
  } else {
    console.log('Looking for HomeKit devices on this network (10 s)…');
    const all = await find();
    if (!all.length) { console.log('None found. Is this computer on the same Wi-Fi/network as the ecobee?'); process.exit(1); }
    all.forEach((s, i) => console.log(`${i + 1}. ${s.name}  ${s.address}:${s.port}  ${s.availableToPair ? 'ready to pair' : 'ALREADY PAIRED (remove it from Apple Home first)'}  ci=${s.ci}`));
    const n = Number(await ask('Which number is the thermostat? '));
    target = all[n - 1];
    if (!target) process.exit(1);
  }
  if (target.availableToPair === false) { console.log('That device is paired to something else already. Remove it from Apple Home (or reset its HomeKit pairing on the thermostat) and try again.'); process.exit(1); }
  let pin = await ask('HomeKit code from the thermostat (123-45-678): ');
  pin = pin.replace(/\D/g, '');
  if (pin.length !== 8) { console.log('The code has 8 digits.'); process.exit(1); }
  pin = `${pin.slice(0, 3)}-${pin.slice(3, 5)}-${pin.slice(5)}`;
  const name = (await ask('Name to show in FamilyChat [Thermostat]: ')) || 'Thermostat';
  const room = (await ask('Room (optional): ')) || null;

  const c = new HttpClient(target.id, target.address, target.port);
  try { await c.pairSetup(pin); } catch (e) { console.log(`Pairing failed: ${e.message}. Check the code; the thermostat may need a few seconds between tries.`); process.exit(1); }
  const pairs = loadPairings();
  pairs[target.id] = { name, room, address: target.address, port: target.port, pairing: c.getLongTermData() };
  savePairings(pairs);
  await c.close();
  console.log(`Paired "${name}". Restart the bridge and it appears in the Home tab.`);
  process.exit(0);
})();
