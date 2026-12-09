// Makes a NEW Jarvis webhook secret and stores it in both places (database + Supabase server secrets),
// without ever printing it. Run it yourself:  node set-jarvis-secret.js
const { spawnSync } = require('child_process');
const crypto = require('crypto');
require('fs').readFileSync(__dirname + '/.env', 'utf8').split(/\r?\n/).forEach((l) => {
  const m = l.match(/^\s*(?:export\s+)?([A-Z_]+)\s*=\s*(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
});
const { Client } = require('pg');
const REF = 'pzbgpvihuqdhsoseiqko';
const s = crypto.randomBytes(24).toString('hex');
const hide = (t) => String(t || '').split(s).join('[hidden]');
const supa = (args) => {
  const r = spawnSync('npx', ['supabase', ...args, '--project-ref', REF], { shell: true, cwd: __dirname + '/..', encoding: 'utf8', env: process.env });
  if (r.status !== 0) throw new Error(hide((r.stderr || r.stdout || 'unknown error').trim().split('\n').slice(-3).join(' ')));
  return r.stdout;
};
(async () => {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/secrets`, {   // server first; then the database
    method: 'POST', headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify([{ name: 'JARVIS_WEBHOOK_SECRET', value: s }]),
  });
  if (!r.ok) throw new Error(`Supabase said ${r.status}: ${hide(await r.text()).slice(0, 200)}`);
  const c = new Client({ connectionString: process.env.DIRECT_URL.split('?')[0], ssl: { rejectUnauthorized: false } });
  await c.connect();
  await c.query(`update familychat."JarvisConfig" set value=$1 where key='webhook_secret'`, [s]);
  await c.end();
  const want = crypto.createHash('sha256').update(s).digest('hex').slice(0, 12);
  console.log(supa(['secrets', 'list']).includes(want) ? 'Done: new secret saved in both places and matches ✓' : 'Saved, but the fingerprint does not match. Tell Claude.');
})().catch((e) => { console.error('Failed:', hide(e.message)); process.exit(1); });
