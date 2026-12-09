// Tapo cameras, directly over RTSP on the home network (no Tapo cloud, no Home Assistant).
// Pulls one frame with ffmpeg when the app asks for a picture.
//
// One-time setup in the Tapo app, per camera: Camera settings → Advanced settings → Camera account,
// and create a username + password. That is NOT your TP-Link login. (Battery models C410/C420/C425/D230
// have no RTSP and can't be used this way.)
//
// Settings (env):
//   TAPO_CAMERAS   comma list of  ip=Name  e.g. "192.168.1.60=Driveway,192.168.1.61=Back yard"
//   TAPO_USER      the camera account username
//   TAPO_PASS      the camera account password
//   TAPO_STREAM    stream1 (full quality, default) or stream2 (lower quality, faster)
const { execFile } = require('child_process');
const net = require('net');
const ffmpegPath = require('ffmpeg-static');

const MAX_BYTES = 600000;               // the server refuses bigger pictures

function rtspUrl(ip, user, pass, stream = 'stream1') {
  return `rtsp://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${ip}:554/${stream}`;
}

// run ffmpeg once and return the JPEG bytes. `input` is an argument list so tests can feed a file.
function grabFrame(input, { width = 1280, quality = 5, timeoutMs = 15000 } = {}) {
  const args = ['-hide_banner', '-loglevel', 'error', ...input,
    '-frames:v', '1', '-vf', `scale='min(${width},iw)':-2`, '-q:v', String(quality), '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1'];
  return new Promise((resolve, reject) => {
    execFile(ffmpegPath, args, { encoding: 'buffer', maxBuffer: 8 * 1024 * 1024, timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        const why = String(stderr || '').trim().split('\n').pop() || err.message;
        if (/401|Unauthorized/i.test(why)) return reject(new Error('the camera refused the login (check TAPO_USER / TAPO_PASS: the camera account, not your TP-Link login)'));
        if (err.killed || /timed out|Connection timed out/i.test(why)) return reject(new Error('the camera didn’t answer'));
        if (/refused|No route|unreachable/i.test(why)) return reject(new Error('can’t reach the camera on the network'));
        return reject(new Error(`couldn’t get a picture: ${why.slice(0, 160)}`));
      }
      if (stdout.length < 3 || stdout[0] !== 0xff || stdout[1] !== 0xd8) return reject(new Error('the camera sent something that isn’t a picture'));
      resolve(stdout);
    });
  });
}

// keep pictures under the size limit: try smaller/lower quality until it fits
async function grabFitting(input) {
  for (const [width, quality] of [[1280, 5], [960, 7], [640, 10]]) {
    const jpg = await grabFrame(input, { width, quality });
    if (jpg.length <= MAX_BYTES) return jpg;
  }
  throw new Error('the picture is too big even at low quality');
}

const reachable = (ip, port = 554, ms = 3000) => new Promise((resolve) => {
  const s = net.createConnection({ host: ip, port });
  const done = (v) => { s.destroy(); resolve(v); };
  s.setTimeout(ms, () => done(false));
  s.on('connect', () => done(true));
  s.on('error', () => done(false));
});

function create(opts = {}) {
  const list = String(opts.cameras ?? process.env.TAPO_CAMERAS ?? '').split(',').map((p) => p.trim()).filter(Boolean)
    .map((p) => { const [ip, ...name] = p.split('='); return { ip: ip.trim(), name: name.join('=').trim() || `Camera ${ip.trim()}` }; });
  const user = opts.user ?? process.env.TAPO_USER;
  const pass = opts.pass ?? process.env.TAPO_PASS;
  const stream = opts.stream ?? process.env.TAPO_STREAM ?? 'stream1';
  const inputFor = opts.inputFor || ((cam) => ['-rtsp_transport', 'tcp', '-i', rtspUrl(cam.ip, user, pass, stream)]);   // tests replace this
  const log = opts.log || (() => {});
  if (!list.length) throw new Error('Set TAPO_CAMERAS, e.g. "192.168.1.60=Driveway".');
  if (!opts.inputFor && (!user || !pass)) throw new Error('Set TAPO_USER and TAPO_PASS (the camera account from the Tapo app).');

  const cams = list.map((c) => ({ ...c, entityId: `camera.tapo_${c.ip.replace(/\./g, '_')}`, online: null, lastError: null, busy: null }));
  const probe = async () => { for (const c of cams) { const up = opts.inputFor ? true : await reachable(c.ip); if (up !== c.online) log(`${c.name}: ${up ? 'reachable' : 'not reachable'}`); c.online = up; } };
  probe();
  const t = setInterval(probe, 30000);

  return {
    async states() {
      return cams.map((c, i) => ({ entityId: c.entityId, kind: 'camera', name: c.name, room: 'Cameras', sortOrder: 100 + i,
        state: { online: c.online, error: c.lastError }, attrs: { brand: 'Tapo' } }));
    },
    async command() { throw new Error('cameras only send pictures'); },
    async snapshot(entityId) {
      const c = cams.find((x) => x.entityId === entityId);
      if (!c) throw new Error('unknown camera');
      if (!c.busy) {                       // two requests at once share one ffmpeg run
        c.busy = grabFitting(inputFor(c))
          // ffmpeg's own wording is vague: if the camera's video port is closed, say it plainly
          .catch(async (e) => { if (!opts.inputFor && !(await reachable(c.ip))) throw new Error('can’t reach the camera on the network (is it on, and is the IP right?)'); throw e; })
          .then((jpg) => { c.lastError = null; c.online = true; return jpg; })
          .catch((e) => { c.lastError = e.message; throw e; })
          .finally(() => { c.busy = null; });
      }
      return c.busy;
    },
    close() { clearInterval(t); },
  };
}

module.exports = { create, rtspUrl, grabFrame };
