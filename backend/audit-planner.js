// Checks the planner (calendar + tasks) rules against the real database. Everything runs inside one transaction that is rolled back.
// Needs FC_DB_URL. Uses the real family accounts only as identities for the permission checks (no data is kept).
const { Client } = require('pg');
const c = new Client({ connectionString: process.env.FC_DB_URL, ssl: { rejectUnauthorized: false } });
const R = []; let failed = 0;
const ok = (n) => R.push('PASS  ' + n); const bad = (n, e) => { failed++; R.push('FAIL  ' + n + ' -> ' + (e && e.message || e)); };
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
let sp = 0;
const as = async (uid, sql, args = []) => { await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: uid, role: 'authenticated' })]); return (await c.query(sql, args)).rows[0].r; };
// a check that must fail: run it in a savepoint so the transaction survives
const refuses = async (name, uid, sql, args, fragment) => {
  const s = 'sp' + (++sp); await c.query('savepoint ' + s);
  try { await as(uid, sql, args); await c.query('rollback to savepoint ' + s); bad(name, 'was allowed'); }
  catch (e) { await c.query('rollback to savepoint ' + s); if (fragment && !e.message.includes(fragment)) bad(name, 'wrong error: ' + e.message); else ok(name); }
};
const check = async (n, f) => { try { await f(); ok(n); } catch (e) { bad(n, e); } };
const day = (d, h = 9) => { const x = new Date(Date.UTC(2031, 0, d, h)); return x.toISOString(); };   // far-future dates: can't collide with real data

(async () => {
  await c.connect();
  const users = (await c.query(`select id, role from familychat."User" where "isActive" and not "isBot" and email not like '%example.com' order by role desc, "createdAt"`)).rows;
  const admin = users.find((u) => u.role === 'ADMIN').id; const member = users.find((u) => u.role !== 'ADMIN').id; const member2 = users.filter((u) => u.role !== 'ADMIN')[1].id;
  await c.query('begin'); await c.query('set local role authenticated');

  let famEv, privEv, repEv;
  await check('create family event', async () => { famEv = await as(admin, "select public.fc_cal_save(null,'Family dinner','at home',$1,$2,false,'FAMILY','NONE',null,30) r", [day(5, 18), day(5, 20)]); eq(famEv.scope, 'FAMILY', 'scope'); });
  await check('create private event', async () => { privEv = await as(member, "select public.fc_cal_save(null,'Dentist',null,$1,$2,false,'PRIVATE','NONE',null,null) r", [day(6, 10), day(6, 11)]); });
  await check('create weekly repeating event', async () => { repEv = await as(admin, "select public.fc_cal_save(null,'Bins out',null,$1,$2,false,'FAMILY','WEEKLY',null,null) r", [day(1, 7), day(1, 8)]); });
  const range = (a, b) => [day(a, 0), day(b, 0)];
  const titles = async (uid, a, b) => (await as(uid, 'select public.fc_cal_list($1,$2) r', range(a, b))).events.map((e) => e.title + '@' + e.startsAt.slice(8, 10));

  await check('everyone sees the family event', async () => { for (const u of [admin, member, member2]) eq((await titles(u, 5, 6)).includes('Family dinner@05'), true, 'visible'); });
  await check('private event is visible only to its owner', async () => {
    eq((await titles(member, 6, 7)).includes('Dentist@06'), true, 'owner');
    eq((await titles(admin, 6, 7)).includes('Dentist@06'), false, 'admin must not see it');
    eq((await titles(member2, 6, 7)).includes('Dentist@06'), false, 'other member must not see it');
  });
  await check('weekly event expands into occurrences', async () => { eq((await titles(admin, 1, 23)).filter((t) => t.startsWith('Bins out')), ['Bins out@01', 'Bins out@08', 'Bins out@15', 'Bins out@22'], 'weekly'); });
  await check('repeat stops at repeatUntil', async () => {
    await as(admin, "select public.fc_cal_save($1,'Bins out',null,$2,$3,false,'FAMILY','WEEKLY',$4,null) r", [repEv.id, day(1, 7), day(1, 8), day(9, 0)]);
    eq((await titles(admin, 1, 23)).filter((t) => t.startsWith('Bins out')), ['Bins out@01', 'Bins out@08'], 'until');
  });
  await check('an event that started earlier and is still running shows up', async () => {
    const e = await as(admin, "select public.fc_cal_save(null,'Holiday',null,$1,$2,true,'FAMILY','NONE',null,null) r", [day(10, 0), day(14, 0)]);
    eq((await titles(member, 12, 13)).includes('Holiday@10'), true, 'multi-day');
  });
  await check('range filter excludes other days', async () => { eq((await titles(admin, 20, 21)).filter((t) => !t.startsWith('Bins')), [], 'empty day'); });
  await refuses('range over 400 days is refused', admin, 'select public.fc_cal_list($1,$2) r', [day(1, 0), new Date(Date.UTC(2032, 6, 1)).toISOString()], 'too long');
  await refuses('end before start is refused', admin, "select public.fc_cal_save(null,'Bad',null,$1,$2,false,'FAMILY','NONE',null,null) r", [day(5, 10), day(5, 9)], 'end');
  await refuses('empty title is refused', admin, "select public.fc_cal_save(null,'   ',null,$1,$1,false,'FAMILY','NONE',null,null) r", [day(5, 10)]);

  await check('a member can edit their own event but not someone else\'s family event', async () => { await as(member, "select public.fc_cal_save($1,'Dentist (moved)',null,$2,$3,false,'PRIVATE','NONE',null,null) r", [privEv.id, day(6, 11), day(6, 12)]); });
  await refuses('a member cannot edit another person\'s family event', member, "select public.fc_cal_save($1,'Hacked',null,$2,$3,false,'FAMILY','NONE',null,null) r", [famEv.id, day(5, 18), day(5, 20)], 'not found');
  await refuses('a member cannot delete another person\'s family event', member, 'select public.fc_cal_delete($1) r', [famEv.id], 'not found');
  await refuses('an admin cannot touch someone\'s PRIVATE event', admin, 'select public.fc_cal_delete($1) r', [privEv.id], 'not found');
  await check('an admin can edit a family event made by someone else', async () => {
    const e = await as(member, "select public.fc_cal_save(null,'Movie night',null,$1,$2,false,'FAMILY','NONE',null,null) r", [day(7, 19), day(7, 21)]);
    await as(admin, "select public.fc_cal_save($1,'Movie night!',null,$2,$3,false,'FAMILY','NONE',null,null) r", [e.id, day(7, 19), day(7, 21)]);
    await as(admin, 'select public.fc_cal_delete($1) r', [e.id]);
  });
  await check('creator can delete their event', async () => { await as(member, 'select public.fc_cal_delete($1) r', [privEv.id]); eq((await titles(member, 6, 7)).includes('Dentist@06'), false, 'gone'); });

  // ---- tasks ----
  let fam, priv, t1;
  await check('create family list and private list', async () => {
    fam = await as(admin, "select public.fc_task_list_save(null,'Groceries','FAMILY') r"); priv = await as(member, "select public.fc_task_list_save(null,'My stuff','PRIVATE') r");
  });
  await check('list visibility', async () => {
    const names = async (u) => (await as(u, 'select public.fc_task_lists() r')).map((l) => l.name);
    eq((await names(member2)).includes('Groceries'), true, 'family list visible'); eq((await names(member2)).includes('My stuff'), false, 'private hidden');
    eq((await names(admin)).includes('My stuff'), false, 'admin cannot see private');
  });
  await check('any member can add and tick a task in a family list', async () => {
    t1 = await as(member2, "select public.fc_task_save(null,$1,'Milk',null,null,true,$2,'NONE') r", [fam.id, member]);
    eq(t1.assigneeId, member, 'assignee');
    await as(member, 'select public.fc_task_set_done($1,true) r', [t1.id]);
    eq((await as(admin, 'select public.fc_tasks($1,false) r', [fam.id])).length, 0, 'done task hidden by default');
    const all = await as(admin, 'select public.fc_tasks($1,true) r', [fam.id]); eq(all.length, 1, 'visible with include_done'); eq(all[0].doneByName != null, true, 'who did it');
    await as(member, 'select public.fc_task_set_done($1,false) r', [t1.id]); eq((await as(admin, 'select public.fc_tasks($1,false) r', [fam.id])).length, 1, 'un-tick');
  });
  await refuses('private list is closed to others', admin, 'select public.fc_tasks($1,false) r', [priv.id], 'not found');
  await refuses('cannot add a task to someone\'s private list', admin, "select public.fc_task_save(null,$1,'x',null,null,true,null,'NONE') r", [priv.id], 'not found');
  await refuses('cannot assign to an inactive/unknown person', admin, "select public.fc_task_save(null,$1,'x',null,null,true,'nobody','NONE') r", [fam.id], 'assigned');
  await check('repeating task spawns the next one when ticked', async () => {
    const r = await as(admin, "select public.fc_task_save(null,$1,'Take bins out',null,$2,true,null,'WEEKLY') r", [fam.id, day(3, 0)]);
    await as(admin, 'select public.fc_task_set_done($1,true) r', [r.id]);
    const open = (await as(admin, 'select public.fc_tasks($1,false) r', [fam.id])).filter((t) => t.title === 'Take bins out');
    eq(open.length, 1, 'one new open task'); eq(open[0].id === r.id, false, 'is a new task');
  });
  await check('tasks with a due date appear in the calendar range', async () => {
    const r = await as(admin, "select public.fc_task_save(null,$1,'Pay rent',null,$2,true,null,'NONE') r", [fam.id, day(15, 0)]);
    const cal = await as(member2, 'select public.fc_cal_list($1,$2) r', range(15, 16)); eq(cal.tasks.some((t) => t.title === 'Pay rent'), true, 'shown');
  });
  await check('my tasks lists what is assigned to me', async () => { eq((await as(member, 'select public.fc_my_tasks() r')).some((t) => t.title === 'Milk'), true, 'mine'); eq((await as(admin, 'select public.fc_my_tasks() r')).some((t) => t.title === 'Milk'), false, 'not admin\'s'); });
  await check('deleting a list deletes its tasks; only owner/admin may', async () => {
    await refuses('member cannot delete a family list they do not own', member2, 'select public.fc_task_list_delete($1) r', [fam.id], 'not found');
    await as(admin, 'select public.fc_task_list_delete($1) r', [fam.id]);
    await c.query('savepoint z'); await c.query('reset role');
    const left = (await c.query('select count(*)::int n from familychat."Task" where "listId"=$1', [fam.id])).rows[0].n;
    await c.query('rollback to savepoint z'); await c.query('set local role authenticated'); eq(left, 0, 'tasks gone');
  });
  await check('a signed-out caller can do nothing', async () => {
    await c.query('savepoint a'); await c.query('set local role anon');
    let blocked = false; try { await c.query('select public.fc_cal_list($1,$2)', range(1, 2)); } catch { blocked = true; }
    await c.query('rollback to savepoint a'); eq(blocked, true, 'anon blocked');
  });

  await c.query('rollback'); await c.end();
  console.log(R.join('\n')); console.log(`\n${R.length - failed}/${R.length} passed`); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
