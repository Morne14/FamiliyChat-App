// Live test of the recipe-import Edge Function, as the throwaway test account (zz.sender@example.com).
// Signs that account in with a one-time server-made login link (no password), activates it for the test and
// deactivates it afterwards. Keys are fetched into memory only and never printed. Costs a few cents of Claude.
// Run: set -a && . ./.env && set +a && FC_DB_URL="${DIRECT_URL%%\?*}" node test-recipe-import.mjs [photoPath]
import pg from 'pg';
import fs from 'fs';

const REF = 'pzbgpvihuqdhsoseiqko', URL_ = `https://${REF}.supabase.co`, ZZ = 'e17db99b-4fec-486f-9a26-36d0da22f08e', ZZ_EMAIL = 'zz.sender@example.com';
let pass = 0, fail = 0;
const ok = (c, n, x) => { if (c) { pass++; console.log('  ✓', n); } else { fail++; console.log('  ✗', n, x ?? ''); } };

const keys = await (await fetch(`https://api.supabase.com/v1/projects/${REF}/api-keys?reveal=true`, { headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}` } })).json();
const ANON = keys.find((k) => k.name === 'anon')?.api_key, SERVICE = keys.find((k) => k.name === 'service_role')?.api_key;
if (!ANON || !SERVICE) { console.log('could not get project keys'); process.exit(1); }

const db = new pg.Client({ connectionString: process.env.FC_DB_URL, ssl: { rejectUnauthorized: false } });
await db.connect();
await db.query(`update familychat."User" set "isActive"=true where id=$1`, [ZZ]);
const jobsBefore = Number((await db.query(`select count(*) n from familychat."JarvisJob" where "userId"=$1 and kind='import'`, [ZZ])).rows[0].n);

try {
  const link = await (await fetch(`${URL_}/auth/v1/admin/generate_link`, { method: 'POST', headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'magiclink', email: ZZ_EMAIL }) })).json();
  const hashed = link.hashed_token || link.properties?.hashed_token;
  const sess = await (await fetch(`${URL_}/auth/v1/verify`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'magiclink', token_hash: hashed }) })).json();
  const TOKEN = sess.access_token;
  ok(!!TOKEN, 'test account signed in (one-time link)');
  const call = async (body, token = TOKEN) => {
    const t = Date.now();
    const r = await fetch(`${URL_}/functions/v1/recipe-import`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
    j._ms = Date.now() - t; j._status = r.status; return j;
  };
  const shape = (d) => d && typeof d.title === 'string' && Array.isArray(d.ingredients) && Array.isArray(d.steps) && d.ingredients.every((i) => i.item) && d.steps.every((s) => s.text && Array.isArray(s.ingredientRefs));
  const show = (r) => r.recipe ? `${r.recipe.title} · ${r.recipe.ingredients.length} ing · ${r.recipe.steps.length} steps · via ${r.via} · ${(r._ms / 1000).toFixed(1)}s` : `${r.error} (${r._status})`;

  console.log('Recipe websites (built-in recipe data, no AI)');
  for (const u of ['https://www.allrecipes.com/recipe/21014/good-old-fashioned-pancakes/', 'https://www.bbcgoodfood.com/recipes/easy-pancakes', 'https://www.budgetbytes.com/one-pot-chicken-and-rice/']) {
    const r = await call({ url: u });
    console.log('    ', show(r));
    ok(r.recipe && shape(r.recipe) && r.via === 'page-data' && r.recipe.ingredients.length >= 3 && r._ms < 20000, `${new URL(u).hostname}: clean recipe in under 20 s`, show(r));
    if (r.recipe) {
      const q = r.recipe.ingredients.filter((i) => i.qty !== null).length;
      ok(q >= r.recipe.ingredients.length / 2, `  quantities split out (${q}/${r.recipe.ingredients.length})`, JSON.stringify(r.recipe.ingredients.slice(0, 3)));
      ok(r.recipe.steps.some((s) => s.ingredientRefs.length), '  steps linked to their ingredients', JSON.stringify(r.recipe.steps[0]));
      ok(!r.recipe.photoUrl || r.recipe.photoUrl.includes('/familychat-media/recipes/'), '  picture copied into our own storage', r.recipe.photoUrl);
    }
  }

  console.log('Page without recipe data (Claude reads it)');
  let r = await call({ url: 'https://en.wikibooks.org/wiki/Cookbook:Banana_Bread_I' });
  console.log('    ', show(r));
  ok(r.recipe && shape(r.recipe) && r.via === 'claude' && r._ms < 20000, 'Wikibooks recipe page → recipe via Claude', show(r));

  console.log('Pasted Instagram caption');
  r = await call({ url: 'https://www.instagram.com/p/C0abcdefghi/', text: 'Easiest banana bread 🍌\n3 ripe bananas\n1/3 cup melted butter\n3/4 cup sugar\n1 egg\n1 tsp vanilla\n1 tsp baking soda\npinch of salt\n1 1/2 cups flour\nMash bananas, mix in butter. Add sugar, egg, vanilla. Stir in soda, salt, flour. Bake at 350F for 60 minutes. #baking #bananabread' });
  console.log('    ', show(r));
  ok(r.recipe && r.recipe.sourceKind === 'instagram' && r.recipe.ingredients.length >= 8 && r.recipe.ingredients.some((i) => i.qty === 1.5) && r.recipe.steps.some((s) => s.timerSec === 3600),
    'caption → 9 ingredients, 1 1/2 = 1.5, 60-minute timer, tagged Instagram', show(r));

  console.log('Instagram link on its own');
  r = await call({ url: 'https://www.instagram.com/p/C0abcdefghi/' });
  ok((r.recipe && shape(r.recipe)) || (r.needsText && /caption/i.test(r.error)), 'either reads it, or asks clearly for the caption', show(r));

  console.log('Not a recipe / bad input');
  r = await call({ text: 'Remember to pick up Kaylee at 3 and call the plumber.' });
  ok(r.error && /recipe/i.test(r.error), 'a to-do note → "couldn’t find a recipe"', show(r));
  r = await call({ url: 'http://127.0.0.1:8124/state' }); ok(/can't be imported/.test(r.error || ''), 'local network address refused (no peeking into the server)', show(r));
  r = await call({ url: 'file:///etc/passwd' }); ok(/http/.test(r.error || ''), 'file: link refused', show(r));
  r = await call({ imagePath: `recipes/${'3a7b2485-b513-45ff-ab5f-e2569df4ddfd'}/x.jpg` }); ok(/can't be used/.test(r.error || ''), 'someone else’s photo path refused', show(r));
  r = await call({ url: 'https://example.com' }, 'not-a-token'); ok(r._status === 401, 'no valid sign-in → refused', show(r));

  const photo = process.argv[2];
  if (photo) {
    console.log('Photo of a recipe card');
    const path = `recipes/${ZZ}/test-${Date.now()}.jpg`;
    const up = await fetch(`${URL_}/storage/v1/object/familychat-media/${path}`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, apikey: ANON, 'Content-Type': 'image/jpeg' }, body: fs.readFileSync(photo) });
    ok(up.ok, 'card photo uploaded by the test account', up.status);
    r = await call({ imagePath: path });
    console.log('    ', show(r), r.warnings?.length ? `(unclear: ${r.warnings.join('; ')})` : '');
    ok(r.recipe && shape(r.recipe) && r.recipe.originalPhotoUrl?.includes(path) && r.recipe.ingredients.length >= 3, 'card read; original photo kept', show(r));
    await fetch(`${URL_}/storage/v1/object/familychat-media/${path}`, { method: 'DELETE', headers: { Authorization: `Bearer ${TOKEN}`, apikey: ANON } });
  }

  const jobs = (await db.query(`select model, coalesce(sum("costMicros"),0) c, count(*) n from familychat."JarvisJob" where "userId"=$1 and kind='import' group by 1`, [ZZ])).rows;
  const usd = jobs.reduce((a, j) => a + Number(j.c), 0) / 1e6;
  console.log(`\n  imports logged against the AI budget: ${jobs.reduce((a, j) => a + Number(j.n), 0) - jobsBefore} · cost ≈ $${usd.toFixed(4)}`);
  ok(usd < 0.25, 'total cost under $0.25');
} catch (e) { fail++; console.log('  ✗ crashed:', e.message); }
finally {
  await db.query(`update familychat."User" set "isActive"=false where id=$1`, [ZZ]);
  // the test account's imported pictures
  await db.query(`delete from storage.objects where bucket_id='familychat-media' and name like $1`, [`recipes/${ZZ}/%`]).catch(() => {});
  await db.end();
}
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
