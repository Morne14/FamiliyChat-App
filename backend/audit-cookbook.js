// Family cookbook. One transaction, rolled back: nothing is kept.
// Run: set -a && . ./.env && set +a && FC_DB_URL="${DIRECT_URL%%\?*}" node audit-cookbook.js
const { Client } = require('pg');
const MORNE = '3a7b2485-b513-45ff-ab5f-e2569df4ddfd', CHANEL = '518ab05c-493a-4fc5-8f0c-e3ad168089b4', KAYLEE = 'ffd181c6-c4be-442e-87bb-4cb3eb03d049';
let pass = 0, fail = 0;
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra ?? ''); } };
(async () => {
  const c = new Client({ connectionString: process.env.FC_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const q = async (sql, p) => (await c.query(sql, p)).rows;
  const one = async (sql, p) => (await q(sql, p))[0];
  const as = async (uid) => { await c.query('reset role'); await c.query('set local role authenticated'); await c.query(`select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)`, [uid, JSON.stringify({ sub: uid, role: 'authenticated' })]); };
  const anon = async () => { await c.query('reset role'); await c.query('set local role anon'); };
  const svc = async () => { await c.query('reset role'); };
  const tryErr = async (fn) => { await c.query('savepoint s'); try { const r = await fn(); await c.query('release savepoint s'); return { r }; } catch (e) { await c.query('rollback to savepoint s'); return { e: e.message }; } };
  const rpc = async (fn, args) => (await one(`select public.${fn} r`, args)).r;
  const save = (id, r) => rpc('fc_recipe_save($1,$2::jsonb)', [id, JSON.stringify(r)]);
  const list = (a = {}) => rpc('fc_recipe_list($1,$2,$3,$4,$5)', [a.search ?? null, a.tag ?? null, a.fav ?? false, a.before ?? null, a.limit ?? null]);
  const lasagna = {
    title: 'Ouma se Lasagna', sourceKind: 'photo', servings: 4, prepMin: 30, cookMin: 45, tags: ['Pasta', 'family', 'pasta'],
    story: 'From Ouma’s card, 1987.', originalPhotoUrl: 'https://example.com/card.jpg',
    ingredients: [{ qty: 500, unit: 'g', item: 'beef mince' }, { qty: 2, unit: null, item: 'eggs' }, { qty: 1, unit: 'cup', item: 'tomato sauce' },
                  { qty: 1, unit: 'tsp', item: 'salt' }, { item: 'lasagna sheets', qty: 12 }, { item: '' }, { qty: -3, item: 'bad qty' }],
    steps: [{ text: 'Brown the mince.', ingredientRefs: [0, 99, 'x'] }, { text: 'Bake.', timerSec: 2700, ingredientRefs: [4] }, { text: '' }],
  };
  await c.query('begin');
  try {
    console.log('Adding and reading');
    await as(KAYLEE); const kid = await save(null, { title: 'Kaylee’s pancakes', ingredients: [{ qty: 2, item: 'eggs' }, { qty: 1, unit: 'cup', item: 'flour' }, { qty: 1, unit: 'cup', item: 'milk' }], steps: [{ text: 'Mix and fry.' }] });
    ok(!!kid, 'Kaylee (child) can add a recipe');
    await as(CHANEL); const id = await save(null, lasagna);
    let r = await rpc('fc_recipe_get($1)', [id]);
    ok(r.title === 'Ouma se Lasagna' && r.by === 'Chanel' && r.family === true && r.story.includes('1987'), 'saved with story + original card; "by Chanel"');
    ok(r.ingredients.length === 6 && r.ingredients[5].qty === null, 'blank ingredient dropped; negative quantity cleared', JSON.stringify(r.ingredients.map((i) => i.qty)));
    ok(r.steps.length === 2 && JSON.stringify(r.steps[0].ingredientRefs) === '[0]' && r.steps[1].timerSec === 2700, 'steps: empty dropped, bad ingredient links removed, timer kept');
    ok(JSON.stringify(r.tags) === '["family","pasta"]', 'tags lower-cased and de-duplicated', JSON.stringify(r.tags));
    await as(KAYLEE); r = await rpc('fc_recipe_get($1)', [id]);
    ok(r.title && r.canEdit === false, 'Kaylee can read Chanel’s recipe but not edit it');

    console.log('Who can change what');
    ok(/Only the person/.test((await tryErr(() => save(id, { ...lasagna, title: 'Hacked' }))).e || ''), 'Kaylee can’t change someone else’s recipe');
    ok(/Only the person/.test((await tryErr(() => rpc('fc_recipe_delete($1)', [id]))).e || ''), 'Kaylee can’t delete it');
    ok(!!(await save(kid, { title: 'Kaylee’s best pancakes', ingredients: [{ item: 'eggs', qty: 2 }], steps: [] })), 'Kaylee can edit her own');
    await as(MORNE); ok(!!(await save(id, { ...lasagna, title: 'Ouma se Lasagna (Morne’s tweak)' })), 'an adult (Morne) can edit Chanel’s');
    ok(/name/.test((await tryErr(() => save(null, { title: ' ', ingredients: [{ item: 'x' }] }))).e || ''), 'no title → refused');
    ok(/at least one/.test((await tryErr(() => save(null, { title: 'Empty' }))).e || ''), 'nothing in it → refused');
    ok(/lists/.test((await tryErr(() => save(null, { title: 'x', ingredients: 'flour' }))).e || ''), 'ingredients not a list → refused');
    const js = await save(null, { title: 'Link test', sourceUrl: 'javascript:alert(1)', photoUrl: 'ftp://x', ingredients: [{ item: 'a' }] });
    r = await rpc('fc_recipe_get($1)', [js]); ok(r.sourceUrl === null && r.photoUrl === null, 'only http(s) links are kept (no javascript: links)');

    console.log('Finding');
    ok((await list({ search: 'lasag' })).recipes.some((x) => x.id === id), 'search "lasag" (start of word) finds it');
    ok((await list({ search: 'mince' })).recipes.some((x) => x.id === id), 'search by ingredient "mince"');
    ok((await list({ search: 'pasta' })).recipes.some((x) => x.id === id), 'search by tag "pasta"');
    ok((await list({ tag: 'Family' })).recipes.every((x) => x.tags.includes('family')), 'tag filter');
    ok((await list({ search: "o'brien & (x" })).recipes, 'odd characters in search don’t break it');
    await as(MORNE); await rpc('fc_recipe_favorite($1,true)', [id]);
    let fav = await list({ fav: true }); ok(fav.recipes.length === 1 && fav.recipes[0].favorite, 'favourites: only mine');
    await as(CHANEL); ok(!(await list({ fav: true })).recipes.some((x) => x.id === id), 'Morne’s favourite isn’t Chanel’s');

    console.log('I made it');
    await rpc(`fc_recipe_cooked($1,5,'Perfect',null)`, [id]); await as(MORNE); await rpc(`fc_recipe_cooked($1,3,'less salt next time',null)`, [id]);
    r = await rpc('fc_recipe_get($1)', [id]);
    ok(r.cooked === 2 && Number(r.rating) === 4 && r.log[0].note === 'less salt next time' && r.log[0].by === 'Morne', 'log: 2 entries, average 4★, newest first');
    ok(/1 to 5/.test((await tryErr(() => rpc(`fc_recipe_cooked($1,9,null,null)`, [id]))).e || ''), '9 stars → refused');
    await as(KAYLEE); ok(!!(await tryErr(() => rpc('fc_recipe_cooked_delete($1)', [r.log[0].id]))).e, 'Kaylee can’t delete Morne’s note');

    console.log('What can we make');
    await as(CHANEL); let m = await rpc(`fc_recipe_match($1,10)`, [['Eggs', 'flour', 'milk']]);
    ok(m[0].id === kid && m[0].score === 1, 'eggs + flour + milk → pancakes first (has everything)', JSON.stringify(m[0]));
    m = await rpc(`fc_recipe_match($1,10)`, [['beef mince', 'egg']]);
    const l = m.find((x) => x.id === id); ok(l && l.have === 2 && l.missing.includes('tomato sauce') && !l.missing.includes('salt'), 'lasagna: has 2, missing tomato sauce (salt doesn’t count)', JSON.stringify(l));
    ok(/Tell me/.test((await tryErr(() => rpc(`fc_recipe_match($1,10)`, [[]]))).e || ''), 'empty list → asks what you have');

    console.log('Groceries');
    const g = await rpc('fc_recipe_to_groceries($1::jsonb)', [JSON.stringify([{ id, servings: 8 }, { id: kid }])]);
    await svc(); const t = await q('select title, notes from familychat."Task" where "listId"=$1 order by title', [g.listId]);
    const eggs = t.find((x) => x.title.startsWith('eggs'));
    ok(eggs && eggs.title === 'eggs — 6', 'eggs merged across recipes, scaled: 2×2 (lasagna at 8) + 2 = 6', eggs?.title);
    ok(t.some((x) => x.title === 'beef mince — 1000 g') && !t.some((x) => x.title.startsWith('salt')), 'mince doubled to 1000 g; salt left off', t.map((x) => x.title).join(' | '));
    await as(CHANEL); const g2 = await rpc('fc_recipe_to_groceries($1::jsonb)', [JSON.stringify([{ id: kid }])]);
    ok(g2.added === 0 && g2.alreadyThere >= 1 && g2.listId === g.listId, 'second time: nothing duplicated on the list');

    console.log('Jarvis');
    const jt = async (uid, tool, input) => { await svc(); await c.query("select set_config('request.jwt.claim.sub',$1,true)", [uid]); return (await one('select familychat.jarvis_recipe_tool($1,$2::jsonb) r', [tool, JSON.stringify(input)])).r; };
    let jr = await jt(KAYLEE, 'recipe_save', { title: 'Jarvis pancakes', ingredients: [{ qty: 1, unit: 'cup', item: 'flour' }, { qty: 1, item: 'egg' }], steps: [{ text: 'Mix and fry 2 minutes a side.', timerSec: 120, ingredientRefs: [0, 1] }] });
    ok(jr.saved && jr.id, 'Jarvis saves a recipe for Kaylee');
    const jrec = await jt(KAYLEE, 'recipe_get', { id: jr.id });
    ok(jrec.sourceKind === 'jarvis' && jrec.tags.includes('jarvis') && jrec.by === 'Kaylee' && jrec.steps[0].timerSec === 120 && jrec.log === undefined, 'tagged jarvis, by Kaylee, timer kept, private bits left out');
    jr = await jt(CHANEL, 'recipe_search', { search: 'pancakes' });
    ok(jr.recipes.length >= 2 && jr.total_in_cookbook >= 2, '"search pancakes" finds both pancake recipes', JSON.stringify(jr.recipes.map((x) => x.title)));
    jr = await jt(CHANEL, 'recipe_search', { have: ['flour', 'eggs', 'milk'] });
    ok(jr.matches[0].score === 1, '"what can we make with flour, eggs, milk" → a full match first', JSON.stringify(jr.matches[0]));

    console.log('Access');
    await anon(); ok(!!(await tryErr(() => list())).e, 'signed-out can’t list');
    await as(MORNE); ok(!!(await tryErr(() => q('select * from familychat."Recipe"'))).e, 'tables can’t be read directly');
    await svc(); await q('update familychat."User" set "isActive"=false where id=$1', ['e17db99b-4fec-486f-9a26-36d0da22f08e']);
    await as('e17db99b-4fec-486f-9a26-36d0da22f08e'); ok(!!(await tryErr(() => list())).e, 'inactive account can’t');
    await as(CHANEL); await rpc('fc_recipe_delete($1)', [id]);
    ok(/not found/.test((await tryErr(() => rpc('fc_recipe_get($1)', [id]))).e || ''), 'creator deletes → gone (with favourites and log)');
  } catch (e) { fail++; console.log('  ✗ crashed:', e.message); }
  finally { await c.query('rollback'); await c.end(); }
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
