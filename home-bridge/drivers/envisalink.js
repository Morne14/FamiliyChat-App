// Envisalink EVL-3/EVL-4 on a DSC PowerSeries panel, spoken directly (no Home Assistant).
// Protocol: Envisalink "TPI" for DSC. TCP port 4025, one ASCII line per message:
//   3-digit command + data + 2-hex-digit checksum + CRLF
//   checksum = sum of the ASCII codes of command+data, last 2 hex digits, upper case.
// The EVL accepts ONE TPI connection at a time, so nothing else may connect to it.
//
// Settings (env):
//   EVL_HOST       IP of the Envisalink on the home network, e.g. 192.168.1.50
//   EVL_PASSWORD   the Envisalink's own password (default "user"; change it in its web page)
//   ALARM_CODE     a DSC user code, used to disarm (and to arm if the panel asks for a code)
//   EVL_ZONES      zone names, e.g. "1:Front / garage door,2:Motion,3:Washroom window"
//   EVL_PARTITION  partition number (default 1)
//   EVL_BYPASS_CODE 1 if your panel needs a code to bypass zones (DSC option "code required for bypass")
const net = require('net');

const checksum = (s) => ([...s].reduce((n, ch) => n + ch.charCodeAt(0), 0) & 0xff).toString(16).toUpperCase().padStart(2, '0');
const frame = (cmd, data = '') => `${cmd}${data}${checksum(cmd + data)}\r\n`;
function parse(line) {
  if (line.length < 5) return null;
  const body = line.slice(0, -2), sum = line.slice(-2);
  if (checksum(body) !== sum.toUpperCase()) return null;
  return { cmd: body.slice(0, 3), data: body.slice(3) };
}

// DSC TPI error codes (command 502), the ones people actually hit
const SYS_ERRORS = { '017': 'the keypad is busy', '021': 'the code was wrong', '023': 'the panel isn’t ready (a zone is open)', '024': 'the panel is already armed', '026': 'a zone must be bypassed first', '028': 'the panel is busy' };

function create(opts = {}) {
  const host = opts.host || process.env.EVL_HOST;
  const port = Number(opts.port || process.env.EVL_PORT || 4025);
  const password = opts.password || process.env.EVL_PASSWORD || 'user';
  const code = opts.code || process.env.ALARM_CODE || '';
  const part = String(opts.partition || process.env.EVL_PARTITION || 1);
  const bypassNeedsCode = (opts.bypassNeedsCode ?? process.env.EVL_BYPASS_CODE) === '1' || opts.bypassNeedsCode === true;   // panel option "code required for bypass"
  let bypassed = new Set();
  const log = opts.log || (() => {});
  const names = {};
  String(opts.zones || process.env.EVL_ZONES || '').split(',').forEach((p) => { const [n, ...r] = p.split(':'); if (n && r.length) names[Number(n)] = r.join(':').trim(); });
  const zoneCount = Math.max(8, ...Object.keys(names).map(Number));
  if (!host) throw new Error('Set EVL_HOST (the Envisalink’s IP address).');

  const st = {
    connected: false, loggedIn: false,
    alarm: 'unknown', ready: null, lastOpened: null,
    zones: Object.fromEntries(Array.from({ length: zoneCount }, (_, i) => [i + 1, { open: false, alarm: false }])),
    trouble: null,
  };
  let sock = null, buf = '', closed = false, retry = 0, pollT = null;
  let pending = null;                       // {resolve,reject,cmd,timer,expect}
  const waiters = [];                        // resolve when alarm state matches

  function setAlarm(s) {
    if (st.alarm === s) return;
    st.alarm = s; log(`alarm: ${s}`);
    for (let i = waiters.length - 1; i >= 0; i--) if (waiters[i].want(s)) { waiters[i].resolve(); waiters.splice(i, 1); }
  }

  function handle({ cmd, data }) {
    const p = data.slice(0, 1);
    switch (cmd) {
      case '505':                                   // login: 3 = asking for password, 1 = ok, 0 = wrong
        if (data === '3') sock.write(frame('005', password));
        else if (data === '1') { st.loggedIn = true; st.authFailed = false; retry = 0; log('logged in to Envisalink'); sock.write(frame('001')); }
        else if (data === '0') { log('Envisalink refused the password (EVL_PASSWORD)'); st.loggedIn = false; st.authFailed = true; sock.destroy(); }
        break;
      case '500':                                   // command acknowledged
        if (pending && !pending.acked && data.startsWith(pending.cmd)) { const p2 = pending; clearTimeout(p2.timer); p2.acked = true; if (!p2.expect) done(); else p2.waitState(); }
        break;
      case '501': if (pending) fail('the Envisalink rejected the command (bad checksum)'); break;
      case '502': if (pending) fail(SYS_ERRORS[data] || `panel error ${data}`); break;
      case '900': if (code) sock.write(frame('200', code.padEnd(6, '0'))); else fail('the panel wants a code: set ALARM_CODE'); break;
      case '609': case '610': {                     // zone open / restored
        const z = Number(data);
        if (!st.zones[z]) st.zones[z] = { open: false, alarm: false };
        st.zones[z].open = cmd === '609';
        if (cmd === '609') st.lastOpened = z;
        break;
      }
      case '601': { const z = Number(data.slice(1)); if (st.zones[z]) st.zones[z].alarm = true; break; }      // zone alarm
      case '602': { const z = Number(data.slice(1)); if (st.zones[z]) st.zones[z].alarm = false; break; }
      case '650': if (p === part) { st.ready = true; if (st.alarm === 'unknown') setAlarm('disarmed'); } break;
      case '651': if (p === part) { st.ready = false; if (st.alarm === 'unknown') setAlarm('disarmed'); } break;
      case '652': if (p === part) setAlarm(['1', '3'].includes(data.slice(1, 2)) ? 'armed_home' : 'armed_away'); break;
      case '654': if (p === part) setAlarm('triggered'); break;
      case '655': if (p === part) { Object.values(st.zones).forEach((z) => { z.alarm = false; }); setAlarm('disarmed'); } break;
      case '656': if (p === part) setAlarm('arming'); break;
      case '657': if (p === part) setAlarm('pending'); break;
      case '840': if (p === part) st.trouble = 'trouble on the panel'; break;
      case '841': if (p === part) st.trouble = null; break;
      case '673': break;                            // partition busy
      default: break;
    }
  }

  function done() { if (!pending) return; const p2 = pending; pending = null; clearTimeout(p2.timer); p2.cleanup?.(); p2.resolve(); }
  function fail(msg) { if (!pending) return; const p2 = pending; pending = null; clearTimeout(p2.timer); p2.cleanup?.(); p2.reject(new Error(msg)); }

  function connect() {
    if (closed) return;
    sock = net.createConnection({ host, port });
    sock.setEncoding('ascii');
    sock.setKeepAlive(true, 30000);
    sock.on('connect', () => { st.connected = true; log(`connected to Envisalink ${host}:${port}`); });
    sock.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 2); const m = parse(line); if (m) handle(m); }
    });
    const drop = () => {
      if (!st.connected && !sock) return;
      st.connected = false; st.loggedIn = false; sock = null;
      fail('lost the connection to the Envisalink');
      if (closed) return;
      const wait = Math.min(60000, 2000 * 2 ** retry++);
      log(`Envisalink connection lost, retrying in ${Math.round(wait / 1000)}s`);
      setTimeout(connect, wait);
    };
    sock.on('error', (e) => log(`Envisalink: ${e.message}`));
    sock.on('close', drop);
  }
  connect();
  pollT = setInterval(() => { if (st.loggedIn) sock.write(frame('000')); }, 60000);   // keep-alive poll

  function send(cmd, data, { expect, timeoutMs = 8000 } = {}) {
    if (!st.loggedIn) return Promise.reject(new Error('not connected to the Envisalink'));
    if (pending) return Promise.reject(new Error('another command is still running'));
    return new Promise((resolve, reject) => {
      const p2 = { cmd, resolve, reject, expect, timer: setTimeout(() => fail('the Envisalink didn’t answer'), timeoutMs) };
      // after the ack, some commands are only "done" once the panel changes state (wrong code shows as no change)
      p2.waitState = () => {
        const t = setTimeout(() => fail(expect.fail || 'the panel didn’t change'), expect.ms || 6000);
        const w = { want: expect.want, resolve: () => done() };
        p2.cleanup = () => { clearTimeout(t); const k = waiters.indexOf(w); if (k >= 0) waiters.splice(k, 1); };
        if (expect.want(st.alarm)) done(); else waiters.push(w);
      };
      pending = p2;
      sock.write(frame(cmd, data));
    });
  }

  const ALARM_ID = 'alarm_control_panel.dsc';
  return {
    _state: st,
    async states() {
      if (!st.loggedIn) return [];        // don't report stale "all closed" while disconnected
      return [
        { entityId: ALARM_ID, kind: 'alarm', name: 'House alarm', sortOrder: 0,
          state: { state: st.alarm, ready: st.ready, trouble: st.trouble, lastOpened: st.lastOpened ? (names[st.lastOpened] || `Zone ${st.lastOpened}`) : null } },
        ...Object.entries(st.zones).map(([n, z]) => ({
          entityId: `binary_sensor.dsc_zone_${n}`, kind: 'zone', name: names[n] || `Zone ${n}`, sortOrder: Number(n),
          state: { open: z.open, alarm: z.alarm, bypassed: st.alarm !== 'disarmed' && bypassed.has(Number(n)) }, attrs: { zone: Number(n) },
        })),
      ];
    },
    owns: (entityId) => entityId === ALARM_ID || entityId.startsWith('binary_sensor.dsc_zone_'),
    async command({ kind, action, params = {} }) {
      if (kind !== 'alarm') throw new Error(`the alarm can't ${action}`);
      if ((action === 'arm_away' || action === 'arm_home') && Array.isArray(params.bypass) && params.bypass.length) {
        // DSC keypad: *1 [code if the panel needs one] zz zz … #   (the panel clears bypasses itself on the next disarm)
        const zz = params.bypass.map((n) => String(n).padStart(2, '0')).join('');
        await send('071', part + '*1' + (bypassNeedsCode ? code : '') + zz + '#');
        bypassed = new Set(params.bypass.map(Number));
        await new Promise((r) => setTimeout(r, 1500));          // let the panel finish the keypad sequence
      } else if (action !== 'disarm') bypassed = new Set();
      if (action === 'arm_away') return send('030', part, { expect: { want: (s) => ['arming', 'armed_away'].includes(s), fail: 'the panel didn’t start arming (is a zone open?)' } });
      if (action === 'arm_home') return send('031', part, { expect: { want: (s) => ['arming', 'armed_home'].includes(s), fail: 'the panel didn’t start arming (is a zone open?)' } });
      if (action === 'disarm') {
        if (!code) throw new Error('set ALARM_CODE on the hub to disarm from the app');
        return send('040', part + code.padEnd(6, '0'), { expect: { want: (s) => s === 'disarmed', fail: 'the panel stayed armed (check ALARM_CODE)' } });
      }
      throw new Error(`the alarm can't ${action}`);
    },
    close() { closed = true; clearInterval(pollT); sock?.destroy(); },
  };
}

module.exports = { create, frame, parse, checksum };
