// Tasks 2.0 (phase 1). One transaction, rolled back: nothing is kept.
// Run: set -a && . ./.env && set +a && FC_DB_URL="${DIRECT_URL%%\?*}" node audit-tasks.js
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
  const anon = async () => { await c.query('reset role'); await c.query('set local role anon'); };
  const tryErr = async (fn) => { await c.query('savepoint s'); try { const r = await fn(); await c.query('release savepoint s'); return { r }; } catch (e) { await c.query('rollback to savepoint s'); return { e: e.message }; } };
  const raw = async (sql, p) => { await c.query('reset role'); const r = await one(sql, p); if (cur) await as(cur); return r; };
  const rpc = async (fn, args) => (await one(`select public.${fn} r`, args)).r;
  const up = (id, t) => rpc('fc_task_upsert($1,$2::jsonb)', [id, JSON.stringify(t)]);
  const view = (v = 'mine', list = null, person = null) => rpc('fc_tasks_view($1,$2,$3)', [v, list, person]);
  const ids = (sec) => (sec || []).map((t) => t.id);
  const TZ = 'America/Toronto';
  // a moment in Toronto local time, d days from today at hh:mm
  // an all-day date as the app stores it: UTC midnight of the Toronto calendar day, d days from today
  const day = async (d) => (await raw(`select (((now() at time zone $1)::date + $2::int)::timestamp at time zone 'UTC') t`, [TZ, d])).t.toISOString();
  const at = async (d, hh, mm = 0) => (await one(`select ((((now() at time zone $1)::date + $2::int) + make_time($3,$4,0)) at time zone $1) t`, [TZ, d, hh, mm])).t.toISOString();

  await c.query('begin');
  try {
    await c.query(`update familychat."User" set "timeZone"=$1 where id = any($2)`, [TZ, [MORNE, CHANEL, KAYLEE]]);
    await as(MORNE);
    const fam = (await rpc('fc_task_list_save($1,$2,$3)', [null, 'Test family list', 'FAMILY'])).id;
    const priv = (await rpc('fc_task_list_save($1,$2,$3)', [null, 'Test private', 'PRIVATE'])).id;

    console.log('Saving');
    const t1 = await up(null, { listId: fam, title: ' Pay hydro ', dueAt: await at(0, 23, 59), allDay: false, priority: 3, remindMin: [60, 0, 60, -5, 99999],
      notes: ' account 123 ', checklist: [{ text: 'log in' }, { text: '' }, { text: 'pay', done: true }] });
    ok(t1.title === 'Pay hydro' && t1.priority === 3 && t1.allDay === false && t1.notes === 'account 123', 'title, time, priority, notes saved (trimmed)');
    ok(JSON.stringify(t1.remindMin) === '[0,60]', 'reminders: duplicates and out-of-range removed, sorted', JSON.stringify(t1.remindMin));
    ok(t1.checklist.length === 2 && t1.checklist[1].done === true && t1.checklist[0].done === false, 'checklist: blank item dropped, done kept');
    const t2 = await up(t1.id, { notes: null });
    ok(t2.notes === null && t2.priority === 3 && t2.title === 'Pay hydro', 'update changes only the keys sent');
    ok(/title/.test((await tryErr(() => up(null, { listId: fam, title: '  ' }))).e || ''), 'no title → refused');
    ok(/priority|check/.test((await tryErr(() => up(null, { listId: fam, title: 'x', priority: 7 }))).e || ''), 'priority 7 → refused');
    ok(/assigned/.test((await tryErr(() => up(null, { listId: fam, title: 'x', assigneeId: 'nobody' }))).e || ''), 'unknown person can’t be assigned');
    const noList = await up(null, { title: 'No list given' });
    ok(!!noList.listId, 'no list given → goes to a default list');
    const c1 = await rpc('fc_task_check($1,$2,$3)', [t1.id, 0, true]);
    ok(c1.checklist[0].done === true, 'tick a checklist item');
    ok(/not found/.test((await tryErr(() => rpc('fc_task_check($1,$2,$3)', [t1.id, 9, true]))).e || ''), 'checklist index out of range → refused');

    console.log('Today view (Toronto time)');
    const over = await up(null, { listId: fam, title: 'Overdue thing', dueAt: await day(-2), allDay: true });
    const todayAllDay = await up(null, { listId: fam, title: 'Today all day', dueAt: await day(0), allDay: true });
    const tom = await up(null, { listId: fam, title: 'Tomorrow', dueAt: await at(1, 10), allDay: false });
    const wk = await up(null, { listId: fam, title: 'In 5 days', dueAt: await at(5, 10), allDay: false });
    const later = await up(null, { listId: fam, title: 'In 30 days', dueAt: await at(30, 10), allDay: false });
    const someday = await up(null, { listId: fam, title: 'Someday' });
    const forChanel = await up(null, { listId: fam, title: 'Chanel’s job', assigneeId: CHANEL, dueAt: await at(0, 23, 58), allDay: false });
    const privMine = await up(null, { listId: priv, title: 'Private', dueAt: await at(0, 23, 58), allDay: false });
    let v = await view('mine');
    const S = v.sections;
    ok(ids(S.overdue).includes(over.id) && ids(S.today).includes(todayAllDay.id) && ids(S.tomorrow).includes(tom.id) && ids(S.week).includes(wk.id)
      && ids(S.later).includes(later.id) && ids(S.someday).includes(someday.id), 'each task lands in the right section', JSON.stringify(Object.fromEntries(Object.entries(S).map(([k, x]) => [k, x.map((t) => t.title)]))));
    ok(ids(S.today).includes(t1.id), 'a timed task later today is "today", not overdue');
    ok(!Object.values(S).flat().some((t) => t.id === forChanel.id), '"mine" hides a task I gave to Chanel');
    ok(ids(S.today).includes(privMine.id), 'my private task shows in "mine"');
    await as(CHANEL);
    v = await view('mine');
    ok(ids(v.sections.today).includes(forChanel.id), 'Chanel sees the task assigned to her');
    ok(!Object.values((await view('all')).sections).flat().some((t) => t.id === privMine.id), 'Chanel can’t see Morne’s private list');
    ok(/not found/.test((await tryErr(() => up(privMine.id, { title: 'peek' }))).e || ''), 'Chanel can’t edit Morne’s private task');

    console.log('Done and repeats');
    await as(MORNE);
    const daily = await up(null, { listId: fam, title: 'Vitamins', dueAt: await at(0, 8), allDay: false, repeat: 'DAILY', remindMin: [0], checklist: [{ text: 'a', done: true }] });
    let d = await rpc('fc_task_set_done($1,$2)', [daily.id, true]);
    const next = await raw(`select "dueAt" at time zone $2 local, checklist, "remindMin" from familychat."Task" where id=$1`, [d.nextId, TZ]);
    ok(!!d.nextId && next.local.getHours() === 8 && next.checklist[0].done === false && next.remindMin[0] === 0, 'daily: next one tomorrow 08:00, checklist reset, reminder kept', JSON.stringify(next));
    const wd = await up(null, { listId: fam, title: 'Weekday', dueAt: await at(0, 9), allDay: false, repeat: 'WEEKDAYS' });
    d = await rpc('fc_task_set_done($1,$2)', [wd.id, true]);
    const dow = (await raw(`select extract(isodow from "dueAt" at time zone $2)::int d from familychat."Task" where id=$1`, [d.nextId, TZ])).d;
    ok(dow >= 1 && dow <= 5, 'weekdays: next one is never Sat/Sun', dow);
    const two = await up(null, { listId: fam, title: 'Every 2 weeks', dueAt: await at(0, 9), allDay: false, repeat: 'WEEKLY', repeatEvery: 2 });
    d = await rpc('fc_task_set_done($1,$2)', [two.id, true]);
    const gap = (await raw(`select round(extract(epoch from (n."dueAt" - o."dueAt"))/86400) g from familychat."Task" n, familychat."Task" o where n.id=$1 and o.id=$2`, [d.nextId, two.id])).g;
    ok(Number(gap) === 14, 'every 2 weeks → 14 days later', gap);
    const fromDone = await up(null, { listId: fam, title: 'Haircut', dueAt: await at(-20, 10), allDay: false, repeat: 'MONTHLY', repeatFromDone: true });
    d = await rpc('fc_task_set_done($1,$2)', [fromDone.id, true]);
    const fd = await raw(`select ("dueAt" at time zone $2)::date - (now() at time zone $2)::date days from familychat."Task" where id=$1`, [d.nextId, TZ]);
    ok(fd.days >= 28 && fd.days <= 31, 'repeat from completion: a month from today, not from the old date', fd.days);
    ok(ids((await view('done')).done).includes(daily.id) && (await view('mine')).doneToday >= 4, 'done list + "done today" count');
    await rpc('fc_task_set_done($1,$2)', [over.id, true]); await rpc('fc_task_set_done($1,$2)', [over.id, false]);
    ok(ids((await view('mine')).sections.overdue).includes(over.id), 'undo puts it back');

    console.log('Reminders');
    await up(forChanel.id, { remindMin: [15] });
    let rem = await rpc('fc_task_reminders()', []);
    ok(rem.some((x) => x.id === t1.id) && rem.some((x) => x.id === forChanel.id && x.assigneeName === 'Chanel'), 'Morne is reminded of his own tasks AND ones he gave Chanel');
    ok(!rem.some((x) => x.id === someday.id || x.id === wk.id), 'no reminder without a date or without reminders set');
    await as(CHANEL); rem = await rpc('fc_task_reminders()', []);
    ok(rem.some((x) => x.id === forChanel.id) && !rem.some((x) => x.id === t1.id), 'Chanel: reminded of her task only');
    await as(MORNE); const kidTask = await up(null, { listId: fam, title: 'Tidy room', assigneeId: KAYLEE, dueAt: await at(1, 17), allDay: false, remindMin: [0] });
    await as(KAYLEE); rem = await rpc('fc_task_reminders()', []);
    ok(Array.isArray(rem) && rem.length === 0, 'children get no phone reminders (for now)');
    ok(ids((await view('mine')).sections.tomorrow).includes(kidTask.id), '…but Kaylee still sees her task');

    console.log('Access');
    await anon();
    ok(/permission/.test((await tryErr(() => view('mine'))).e || ''), 'signed out → refused');
    ok(/permission/.test((await tryErr(() => q('select * from familychat."Task" limit 1'))).e || ''), 'table not readable directly');
  } catch (e) { fail++; console.log('  ✗ crashed:', e.message); }
  finally { await c.query('rollback'); await c.end(); }
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
