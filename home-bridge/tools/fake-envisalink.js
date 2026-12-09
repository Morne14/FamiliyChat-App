// A pretend Envisalink + DSC panel speaking the TPI protocol, for testing without hardware.
// node tools/fake-envisalink.js  [port 4025, password "user", user code 1234]
const net = require('net');
const { frame, parse } = require('../drivers/envisalink');

function create({ port = 4025, password = 'user', code = '1234', exitDelayMs = 1500, entryDelayMs = 1500, log = () => {} } = {}) {
  const panel = { alarm: 'disarmed', zones: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, false])), client: null, timers: [], bypassed: new Set(), keys: [] };
  const say = (cmd, data = '') => panel.client?.write(frame(cmd, data));
  const later = (ms, fn) => panel.timers.push(setTimeout(fn, ms));
  const anyOpen = () => Object.entries(panel.zones).some(([z, o]) => o && !panel.bypassed.has(Number(z)));
  const readyMsg = () => say(anyOpen() ? '651' : '650', '1');

  const server = net.createServer((c) => {
    if (panel.client) { c.destroy(); return; }               // EVL allows one connection
    panel.client = c; let buf = '', authed = false;
    c.setEncoding('ascii');
    say('505', '3');
    c.on('data', (d) => {
      buf += d; let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        const m = parse(line);
        if (!m) { say('501'); continue; }
        log(`<- ${m.cmd} ${m.cmd === '005' || m.cmd === '040' ? '(secret)' : m.data}`);
        if (m.cmd === '005') { authed = m.data === password; say('505', authed ? '1' : '0'); if (!authed) c.end(); continue; }
        if (!authed) continue;
        say('500', m.cmd);
        if (m.cmd === '001') {                                    // status report
          Object.entries(panel.zones).forEach(([z, o]) => say(o ? '609' : '610', String(z).padStart(3, '0')));
          if (panel.alarm === 'disarmed') readyMsg(); else if (panel.alarm.startsWith('armed')) say('652', panel.alarm === 'armed_home' ? '11' : '10');
        }
        if (m.cmd === '030' || m.cmd === '031') {
          if (panel.alarm !== 'disarmed') { say('502', '024'); continue; }
          if (anyOpen()) { say('502', '023'); continue; }
          panel.alarm = 'arming'; say('656', '1');
          const mode = m.cmd === '031' ? 'armed_home' : 'armed_away';
          later(exitDelayMs, () => { if (panel.alarm === 'arming') { panel.alarm = mode; say('652', mode === 'armed_home' ? '11' : '10'); } });
        }
        if (m.cmd === '071') {                                    // keypad keys: *1 zz zz … # bypasses zones (only while disarmed)
          panel.keys.push(m.data.slice(1));
          const k = /^\*1(\d*)#$/.exec(m.data.slice(1));
          if (k && panel.alarm === 'disarmed') { for (let i = 0; i + 1 < k[1].length; i += 2) panel.bypassed.add(Number(k[1].slice(i, i + 2))); readyMsg(); }
        }
        if (m.cmd === '040') {
          if (m.data.slice(1, 1 + code.length) !== code) { log('wrong code'); continue; }     // real panel: just beeps, no state change
          panel.alarm = 'disarmed'; panel.bypassed.clear(); say('655', '1'); readyMsg();
        }
      }
    });
    c.on('close', () => { panel.client = null; });
    c.on('error', () => {});
  });

  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({
    port: server.address().port, panel,
    open(z) {
      panel.zones[z] = true; say('609', String(z).padStart(3, '0'));
      if (panel.alarm === 'disarmed') readyMsg();
      if (!panel.bypassed.has(z) && (panel.alarm === 'armed_away' || (panel.alarm === 'armed_home' && z !== 2))) {   // zone 2 = interior motion, bypassed in stay
        panel.alarm = 'pending'; say('657', '1');
        later(entryDelayMs, () => { if (panel.alarm === 'pending') { panel.alarm = 'triggered'; say('654', '1'); say('601', `1${String(z).padStart(3, '0')}`); } });
      }
    },
    close(z) { panel.zones[z] = false; say('610', String(z).padStart(3, '0')); if (panel.alarm === 'disarmed') readyMsg(); },
    dropClient() { panel.client?.destroy(); },
    stop() { panel.timers.forEach(clearTimeout); panel.client?.destroy(); server.close(); },
  })));
}

module.exports = { create };

if (require.main === module) {
  create({ port: Number(process.argv[2] || 4025), exitDelayMs: 6000, entryDelayMs: 6000, log: console.log }).then((f) => console.log(`fake Envisalink on 127.0.0.1:${f.port} (password "user", code 1234)`));
}
