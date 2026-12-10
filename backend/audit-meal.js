// Meal planner. One transaction, rolled back: nothing is kept.
// Run: set -a && . ./.env && set +a && FC_DB_URL="${DIRECT_URL%%\?*}" node audit-meal.js
const { Client } = require('pg');
const MORNE = '3a7b2485-b513-45ff-ab5f-e2569df4ddfd', CHANEL = '518ab05c-493a-4fc5-8f0c-e3ad168089b4', KAYLEE = 'ffd181c6-c4be-442e-87bb-4cb3eb03d049';
let pass = 0, fail = 0;
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra ?? ''); } };
(async () => {
  const c = new Client({ connectionString: process.env.FC_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const q = async (sql, p) => (await c.query(sql, p)).rows;
  const one = async (sql, p) => (await q(sql, p))[0];
  let cur = null;
  const as = async (uid) => { cur = uid; await c.query('reset role'); await c.query('set local role authenticated'); await c.query(`select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)`, [uid, JSON.stringify({ sub: uid, role: 'authenticated' })]); };
  const anon = async () => { cur = null; await c.query('reset role'); await c.query('set local role anon'); };
  const tryErr = async (fn) => { await c.query('savepoint s'); try { const r = await fn(); await c.query('release savepoint s'); return { r }; } catch (e) { await c.query('rollback to savepoint s'); return { e: e.message }; } };
  const raw = async (sql, p) => { await c.query('reset role'); const r = await one(sql, p); if (cur) await as(cur); return r; };
  const rpc = async (fn, args) => (await one(`select public.${fn} r`, args)).r;
  const TZ = 'America/Toronto';
  const dayStr = async (d) => (await raw(`select to_char((now() at time zone $1)::date + $2::int, 'YYYY-MM-DD') d`, [TZ, d])).d;

  await c.query('begin');
  try {
    await c.query(`update familychat."User" set "timeZone"=$1 where id = any($2)`, [TZ, [MORNE, CHANEL, KAYLEE]]);
    await c.query(`delete from familychat."MealPlan"`);
    await as(MORNE);
    const save = (r) => rpc('fc_recipe_save($1,$2::jsonb)', [null, JSON.stringify(r)]);
    const lasagne = await save({ title: 'Test Lasagne', servings: 4, prepMin: 30, cookMin: 45,
      ingredients: [{ qty: 2, unit: '', item: 'onion' }, { qty: 500, unit: 'g', item: 'mince' }, { item: 'salt' }], steps: [{ text: 'Cook it' }] });
    const curry = await save({ title: 'Test Curry', servings: 2, cookMin: 20,
      ingredients: [{ qty: 1, unit: '', item: 'Onion' }, { qty: 400, unit: 'ml', item: 'coconut milk' }], steps: [{ text: 'Simmer' }] });
    const today = await dayStr(0), tomorrow = await dayStr(1);

    console.log('Planning');
    let w = await rpc('fc_meal_week($1,$2)', [null, 7]);
    const monday = new Date(w.from + 'T12:00:00Z');
    ok(w.days.length === 7 && monday.getUTCDay() === 1 && w.canPlan === true, 'week starts on Monday, 7 days, adult can plan', w.from);
    const m1 = await rpc('fc_meal_set($1,$2::jsonb)', [null, JSON.stringify({ day: today, recipeId: lasagne, servings: 8 })]);
    ok(m1.slot === 'dinner' && m1.title === 'Test Lasagne' && Number(m1.servings) === 8 && m1.totalMin === 75 && m1.by === 'Morne', 'dinner by default, servings, total time, who');
    const m2 = await rpc('fc_meal_set($1,$2::jsonb)', [null, JSON.stringify({ day: tomorrow, recipeId: curry })]);
    ok(Number(m2.servings) === 2, 'servings default to the recipe');
    const m3 = await rpc('fc_meal_set($1,$2::jsonb)', [null, JSON.stringify({ day: tomorrow, slot: 'lunch', note: ' Leftovers ' })]);
    ok(m3.title === 'Leftovers' && !m3.recipeId, 'plain note (trimmed) as a meal');
    w = await rpc('fc_meal_week($1,$2)', [today, 2]);
    ok(w.days[1].meals.map((m) => m.slot).join() === 'lunch,dinner', 'meals in a day ordered breakfast → lunch → dinner');
    const moved = await rpc('fc_meal_set($1,$2::jsonb)', [m2.id, JSON.stringify({ day: today, slot: 'lunch' })]);
    ok(moved.day === today && moved.slot === 'lunch' && moved.recipeId === curry, 'move a meal: only sent fields change');
    ok(/not in the cookbook/.test((await tryErr(() => rpc('fc_meal_set($1,$2::jsonb)', [null, JSON.stringify({ day: today, recipeId: 'nope' })]))).e || ''), 'unknown recipe refused');
    ok(/check/i.test((await tryErr(() => rpc('fc_meal_set($1,$2::jsonb)', [null, JSON.stringify({ day: today })]))).e || ''), 'empty meal (no recipe, no note) refused');

    console.log('Groceries');
    const g = await rpc('fc_meal_to_groceries($1,$2)', [today, tomorrow]);
    await c.query('reset role');
    const list = (await q(`select title from familychat."Task" where "listId"=$1 and "doneAt" is null`, [g.listId])).map((r) => r.title);
    await as(MORNE);
    ok(g.meals === 2, 'both planned recipes counted (note skipped)', JSON.stringify(g));
    ok(list.some((t) => /^onion — 5$/i.test(t)), 'onions merged across recipes and scaled (2×8/4 + 1 = 5)', list.join(' | '));
    ok(list.some((t) => /^mince — 1000 g$/i.test(t)) && !list.some((t) => /^salt/i.test(t)), 'mince doubled for 8, salt left out');
    const g2 = await rpc('fc_meal_to_groceries($1,$2)', [today, tomorrow]);
    ok(g2.added === 0 && g2.alreadyThere >= 3, 'second time: nothing added twice', JSON.stringify(g2));
    const d20 = await dayStr(20), d21 = await dayStr(21);
    ok(/No recipes planned/.test((await tryErr(() => rpc('fc_meal_to_groceries($1,$2)', [d20, d21]))).e || ''), 'empty range → clear message');

    console.log('Morning brief');
    const brief = (await raw('select familychat.jarvis_brief_text($1) b', [MORNE])).b;
    ok(/^🍽 Tonight · Test Lasagne \(1 h 15 min\)$/m.test(brief), 'brief shows tonight’s dinner with time', brief);

    console.log('Jarvis tools');
    await c.query('reset role'); await c.query(`select set_config('request.jwt.claim.sub',$1,true)`, [MORNE]);
    const jt = async (tool, input) => (await c.query('reset role'), await one('select familychat.jarvis_meal_tool($1,$2::jsonb) r', [tool, JSON.stringify(input)])).r;
    let jr = await jt('meal_plan_set', { day: await dayStr(3), recipe_id: curry, servings: 4 });
    ok(jr.meal.title === 'Test Curry' && Number(jr.meal.servings) === 4, 'set a dinner');
    jr = await jt('meal_plan_get', { from: today, days: 4 });
    ok(jr.days.length === 4 && jr.days[3].meals[0].title === 'Test Curry' && /^\w{3} \d{4}-/.test(jr.days[0].day), 'read the plan with weekday names', JSON.stringify(jr.days[0]));
    jr = await jt('meal_plan_set', { id: m3.id, remove: true });
    ok(jr.removed, 'remove a meal');
    const routed = await one(`select familychat.jarvis_tool_exec($1, familychat.jarvis_dm($1), 'meal_plan_get', '{}'::jsonb) r`, [MORNE]);
    ok(JSON.stringify(routed.r).includes('days'), 'routed through jarvis_tool_exec');

    console.log('Kids and access');
    await as(KAYLEE);
    w = await rpc('fc_meal_week($1,$2)', [today, 1]);
    ok(w.canPlan === false && w.days[0].meals.length >= 1, 'child can see the plan, canPlan false');
    ok(/Ask a parent/.test((await tryErr(() => rpc('fc_meal_set($1,$2::jsonb)', [null, JSON.stringify({ day: today, note: 'pizza!!' })]))).e || ''), 'child cannot add a meal');
    ok(/Ask a parent/.test((await tryErr(() => rpc('fc_meal_delete($1)', [m1.id]))).e || ''), 'child cannot delete a meal');
    ok(/Ask a parent/.test((await tryErr(() => rpc('fc_meal_to_groceries($1,$2)', [today, tomorrow]))).e || ''), 'child cannot fill Groceries');
    await as(CHANEL);
    await rpc('fc_meal_delete($1)', [m1.id]);
    ok(!(await raw(`select 1 x from familychat."MealPlan" where id=$1`, [m1.id])), 'another adult can delete');
    await c.query('reset role'); await c.query(`delete from familychat."Recipe" where id=$1`, [curry]);
    ok(!(await one(`select 1 x from familychat."MealPlan" where "recipeId"=$1`, [curry])), 'deleting a recipe takes it off the plan');
    await anon();
    ok(/permission/.test((await tryErr(() => rpc('fc_meal_week($1,$2)', [today, 1]))).e || ''), 'signed out → refused');
    ok(/permission/.test((await tryErr(() => q('select * from familychat."MealPlan" limit 1'))).e || ''), 'table not readable directly');
  } catch (e) { fail++; console.log('  ✗ crashed:', e.message); }
  finally { await c.query('rollback'); await c.end(); }
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
