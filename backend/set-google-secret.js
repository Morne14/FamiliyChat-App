// Puts the Google login keys into Supabase secrets (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET) without printing them.
// 1. In Google Cloud, on the "OAuth client created" dialog, click "Download JSON" (it lands in Downloads as client_secret_….json).
// 2. Run from the family-chat folder:  node backend/set-google-secret.js
//    (No file? It asks for the Client ID and secret instead; the secret is hidden while you paste it.)
// The JSON file is deleted afterwards (the secret then lives only in Supabase).
const fs = require('fs'), path = require('path'), os = require('os'), { spawnSync } = require('child_process');

(async () => {
const dl = path.join(os.homedir(), 'Downloads');
const files = fs.readdirSync(dl).filter((f) => /^client_secret_.*\.json$/.test(f))
  .map((f) => ({ f: path.join(dl, f), t: fs.statSync(path.join(dl, f)).mtimeMs })).sort((a, b) => b.t - a.t);
// no file: ask for the two values instead (typing is hidden)
const ask = (q, hide) => new Promise((res) => { const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout }); if (hide) rl._writeToOutput = (t) => { if (/\n|\r/.test(t)) process.stdout.write('\n'); else if (!t.startsWith(q)) process.stdout.write('*'); else process.stdout.write(q); }; rl.question(q, (a) => { rl.close(); res(a.trim()); }); });
const j = files.length ? JSON.parse(fs.readFileSync(files[0].f, 'utf8')).web
  : { client_id: await ask('Client ID: '), client_secret: await ask('Client secret (hidden): ', true), redirect_uris: ['/functions/v1/google/callback'] };
if (!/\.apps\.googleusercontent\.com$/.test(j?.client_id || '')) { console.error('That Client ID does not look right (it ends in .apps.googleusercontent.com).'); process.exit(1); }
if (!j?.client_id || !j?.client_secret) { console.error('That file has no web client id/secret.'); process.exit(1); }
if (!(j.redirect_uris || []).some((u) => u.endsWith('/functions/v1/google/callback'))) console.warn('Warning: the FamilyChat callback address is not in this client.');

// the Supabase access token from backend/.env
const env = Object.fromEntries(fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)
  .map((l) => l.match(/^\s*([A-Z_]+)\s*=\s*"?([^"]*)"?\s*$/)).filter(Boolean).map((m) => [m[1], m[2]]));
const r = spawnSync('npx', ['supabase', 'secrets', 'set', `GOOGLE_CLIENT_ID=${j.client_id}`, `GOOGLE_CLIENT_SECRET=${j.client_secret}`, '--project-ref', 'pzbgpvihuqdhsoseiqko', '--yes'],
  { cwd: path.join(__dirname, '..'), env: { ...process.env, SUPABASE_ACCESS_TOKEN: env.SUPABASE_ACCESS_TOKEN || process.env.SUPABASE_ACCESS_TOKEN }, shell: true, encoding: 'utf8' });
if (r.status !== 0) { console.error('Supabase refused:', (r.stderr || r.stdout || '').replace(j.client_secret, '***').slice(0, 500)); process.exit(1); }
if (files.length) fs.unlinkSync(files[0].f);
console.log('✅ Google keys saved in Supabase. The downloaded file was deleted. You can close the Google dialog now.');
})();
