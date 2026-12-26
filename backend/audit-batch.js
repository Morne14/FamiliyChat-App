// Batch buttons on a recipe (cookbook.sql, fc_recipe_to_groceries). One transaction, rolled back: nothing is kept.
// With --trial it first applies the new function inside that transaction, from the file given after it.
// Run: set -a && . ./.env && set +a && node audit-batch.js [--trial batch.sql]
const fs = require('fs');
const { Client } = require('pg');
const Z = 'e17db99b-4fec-486f-9a26-36d0da22f08e';
let pass = 0, fail = 0;
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra ?? ''); } };

(async () => {
  const c = new Client({ connectionString: (process.env.FC_DB_URL || process.env.DIRECT_URL).split('?')[0], ssl: { rejectUnauthorized: false } });
  await c.connect();
  const one = async (sql, p) => (await c.query(sql, p)).rows[0];
  await c.query('begin');
  try {
    const t = process.argv.indexOf('--trial');
    if (t > 0) await c.query(fs.readFileSync(process.argv[t + 1], 'utf8'));
    await c.query(`update familychat."User" set "isActive"=true where id=$1`, [Z]);
    const recipe = async (title, servings, item) => (await one(
      `insert into familychat."Recipe"("createdBy",title,servings,ingredients) values ($1,$2,$3,$4) returning id`,
      [Z, title, servings, JSON.stringify([{ qty: 2, unit: 'cups', item }, { item: `${item} to taste` }])])).id;
    const none = await recipe('ZZ no size', null, 'zzflour');
    const four = await recipe('ZZ serves 4', 4, 'zzsugar');
    await c.query('set local role authenticated');
    await c.query(`select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)`, [Z, JSON.stringify({ sub: Z, role: 'authenticated' })]);
    const buy = async (sel, item) => {
      await c.query('savepoint s');
      await c.query('select public.fc_recipe_to_groceries($1)', [JSON.stringify([sel])]);
      await c.query('reset role');
      const title = (await one(`select title from familychat."Task" where lower(split_part(title,' — ',1))=$1 and "createdBy"=$2`, [item, Z]))?.title;
      await c.query('rollback to savepoint s');
      return title;
    };
    const check = async (name, sel, item, want) => { const got = await buy(sel, item); ok(got === `${item} — ${want} cups`, name, got); };
    await check('no serving size, as written', { id: none }, 'zzflour', '2');
    await check('no serving size, 3×', { id: none, batch: 3 }, 'zzflour', '6');
    await check('no serving size, ½×', { id: none, batch: 0.5 }, 'zzflour', '1');
    await check('silly batch is capped at 10×', { id: none, batch: 1000 }, 'zzflour', '20');
    await check('negative batch cannot go below ¼×', { id: none, batch: -5 }, 'zzflour', '0.5');
    await check('serves 4, as written', { id: four }, 'zzsugar', '2');
    await check('serves 4, doubled to 8', { id: four, servings: 8 }, 'zzsugar', '4');
    await check('serves 4, halved to 2', { id: four, servings: 2 }, 'zzsugar', '1');
    await check('serving size wins over a stray batch', { id: four, servings: 8, batch: 3 }, 'zzsugar', '4');
  } finally {
    await c.query('rollback');
    await c.end();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e.message); process.exit(1); });
