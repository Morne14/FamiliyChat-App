// Live test of the board-photos Edge Function as the throwaway test account (zz.sender@example.com).
// Signs that account in with a one-time server-made login link, activates it for the test and deactivates it afterwards.
// Run: set -a && . ./.env && set +a && FC_DB_URL="${DIRECT_URL%%\?*}" node test-board-photos.mjs
import pg from 'pg';
const REF = 'pzbgpvihuqdhsoseiqko', URL_ = `https://${REF}.supabase.co`, ZZ = 'e17db99b-4fec-486f-9a26-36d0da22f08e', ZZ_EMAIL = 'zz.sender@example.com';
let pass = 0, fail = 0;
const ok = (c, n, x) => { if (c) { pass++; console.log('  ✓', n); } else { fail++; console.log('  ✗', n, x ?? ''); } };
const keys = await (await fetch(`https://api.supabase.com/v1/projects/${REF}/api-keys?reveal=true`, { headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}` } })).json();
const ANON = keys.find((k) => k.name === 'anon')?.api_key, SERVICE = keys.find((k) => k.name === 'service_role')?.api_key;
const db = new pg.Client({ connectionString: process.env.FC_DB_URL, ssl: { rejectUnauthorized: false } });
await db.connect();
const was = (await db.query(`select "isActive","isChild" from familychat."User" where id=$1`, [ZZ])).rows[0];
await db.query(`update familychat."User" set "isActive"=true where id=$1`, [ZZ]);
try {
  const link = await (await fetch(`${URL_}/auth/v1/admin/generate_link`, { method: 'POST', headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'magiclink', email: ZZ_EMAIL }) })).json();
  const sess = await (await fetch(`${URL_}/auth/v1/verify`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'magiclink', token_hash: link.hashed_token || link.properties?.hashed_token }) })).json();
  const call = async (body, token = sess.access_token) => { const r = await fetch(`${URL_}/functions/v1/board-photos`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); j._s = r.status; return j; };
  ok(!!sess.access_token, 'test account signed in');
  console.log('Links');
  let r = await call({ url: 'https://commons.wikimedia.org/wiki/File:Hopetoun_falls.jpg' });
  ok(r.images?.length >= 1 && r.images.every((i) => /^https:/.test(i.url)), 'a web page → its pictures', JSON.stringify(r).slice(0, 200));
  const first = (await call({ url: 'https://commons.wikimedia.org/wiki/File:Hopetoun_falls.jpg' })).images?.[0]?.url;
  r = await call({ url: first });
  ok(r.images?.length === 1, 'a direct picture link → that picture', JSON.stringify(r).slice(0, 200));
  for (const bad of ['http://localhost/x', 'http://169.254.169.254/latest/meta-data', 'file:///etc/passwd', 'http://192.168.1.5/', 'not a link']) {
    r = await call({ url: bad });
    ok(!!r.error && !r.images, `refuses ${bad}`, JSON.stringify(r).slice(0, 120));
  }
  console.log('Search (parents only)');
  r = await call({ search: 'white beach house' });
  if (was.isChild) ok(r._s === 403 && /parents/.test(r.error || ''), 'a child can’t search', JSON.stringify(r).slice(0, 150));
  else ok(r.images?.length >= 3 && r.images[0].credit, 'search → photos with credit', JSON.stringify(r).slice(0, 200));
  r = await call({ search: 'x' });
  ok(!!r.error, 'too-short search refused');
  console.log('Access');
  ok((await call({ search: 'beach' }, ANON))._s === 401, 'no sign-in → refused');
  await db.query(`update familychat."User" set "isActive"=false where id=$1`, [ZZ]);
  r = await call({ url: 'https://example.com' });
  ok(r._s === 403, 'an inactive account is refused', JSON.stringify(r).slice(0, 100));
  console.log(`(test account isChild=${was.isChild})`);
} finally {
  await db.query(`update familychat."User" set "isActive"=$2 where id=$1`, [ZZ, was.isActive]);
  await db.end();
}
console.log(`\n${pass} passed, ${fail} failed`);
