// node test/tapo.test.js : the Tapo driver with ffmpeg fed from generated video instead of a real camera.
// The RTSP connection itself can only be proven with the real camera; everything around it is tested here.
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { execFileSync } = require('child_process');
const ffmpegPath = require('ffmpeg-static');
const tapo = require('../drivers/tapo');

let pass = 0, failN = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log(`PASS ${n}`); } else { failN++; console.log(`FAIL ${n} ${x}`); } };
const rejects = async (p) => { try { await p; return null; } catch (e) { return e.message; } };
const isJpeg = (b) => Buffer.isBuffer(b) && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapo-test-'));
  const hd = path.join(dir, 'hd.mp4'), big = path.join(dir, 'noise4k.mp4');
  // a 1080p "camera" clip and a noisy 4K one (noise compresses badly → tests the size limit)
  execFileSync(ffmpegPath, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=10', '-t', '2', '-pix_fmt', 'yuv420p', hd]);
  execFileSync(ffmpegPath, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'nullsrc=size=3840x2160:rate=5,geq=random(1)*255:128:128', '-t', '1', '-pix_fmt', 'yuv420p', big]);

  ok('RTSP address escapes special characters in the password', tapo.rtspUrl('192.168.1.60', 'fam', 'p@ss:w/rd', 'stream1') === 'rtsp://fam:p%40ss%3Aw%2Frd@192.168.1.60:554/stream1');
  ok('needs a camera list', /TAPO_CAMERAS/.test((() => { try { tapo.create({ cameras: '' }); } catch (e) { return e.message; } })() || ''));
  ok('needs the camera account', /TAPO_USER/.test((() => { try { tapo.create({ cameras: '10.0.0.9=X', user: '', pass: '' }); } catch (e) { return e.message; } })() || ''));

  const d = tapo.create({ cameras: '192.168.1.60=Driveway,192.168.1.61=Back yard', inputFor: (c) => ['-i', c.ip.endsWith('60') ? hd : big] });
  const st = await d.states();
  ok('reports both cameras with names', st.length === 2 && st[0].name === 'Driveway' && st[0].kind === 'camera' && st[1].entityId === 'camera.tapo_192_168_1_61');

  let t = Date.now();
  const jpg = await d.snapshot('camera.tapo_192_168_1_60');
  const ms = Date.now() - t;
  ok('snapshot is a real JPEG', isJpeg(jpg), jpg && jpg.length);
  ok('scaled down to 1280 wide', jpg.readUInt16BE(jpg.indexOf(Buffer.from([0xff, 0xc0])) + 7) === 1280);
  ok(`fast enough (${ms} ms)`, ms < 5000);

  const noisy = await d.snapshot('camera.tapo_192_168_1_61');
  ok(`very detailed picture is shrunk under the 600 KB limit (${Math.round(noisy.length / 1024)} KB)`, isJpeg(noisy) && noisy.length <= 600000);

  t = Date.now();
  const [a, b] = await Promise.all([d.snapshot('camera.tapo_192_168_1_60'), d.snapshot('camera.tapo_192_168_1_60')]);
  ok('two requests at once share one grab', a === b);

  ok('unknown camera refused', /unknown camera/.test(await rejects(d.snapshot('camera.nope')) || ''));
  ok('cameras take no commands', /only send pictures/.test(await rejects(d.command({ action: 'turn_on' })) || ''));
  d.close();

  // a camera that isn't there: real RTSP path, closed port → clear message, and the error shows in its state
  const dead = await new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  const d2 = tapo.create({ cameras: '127.0.0.1=Gone', inputFor: () => ['-rtsp_transport', 'tcp', '-i', `rtsp://u:p@127.0.0.1:${dead}/stream1`] });
  const msg = await rejects(d2.snapshot('camera.tapo_127_0_0_1'));
  ok('unreachable camera gives a plain-English reason', /can’t reach|didn’t answer|couldn’t get/.test(msg || ''), msg);
  ok('the error is reported in the camera state', (await d2.states())[0].state.error === msg);
  d2.close();

  // a fake RTSP server that rejects the login like a Tapo with the wrong camera account
  const srv = net.createServer((c) => c.on('data', (buf) => {
    const cseq = (/CSeq:\s*(\d+)/i.exec(buf.toString()) || [])[1] || '1';
    c.write(`RTSP/1.0 401 Unauthorized\r\nCSeq: ${cseq}\r\nWWW-Authenticate: Digest realm="Tapo", nonce="abc"\r\n\r\n`);
  }));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const d3 = tapo.create({ cameras: '127.0.0.1=Front', inputFor: () => ['-rtsp_transport', 'tcp', '-i', `rtsp://wrong:creds@127.0.0.1:${srv.address().port}/stream1`] });
  const m3 = await rejects(d3.snapshot('camera.tapo_127_0_0_1'));
  ok('wrong camera account is explained (not your TP-Link login)', /refused the login/.test(m3 || ''), m3);
  d3.close(); srv.close();

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${failN} failed`);
  process.exit(failN ? 1 : 0);
})();
