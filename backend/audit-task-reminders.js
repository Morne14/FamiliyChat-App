// Task due-date reminders against the real database, inside one transaction that is rolled back (nothing is really sent).
const { Client } = require('pg');
const c = new Client({ connectionString: process.env.FC_DB_URL, ssl: { rejectUnauthorized: false } });
const R = []; let failed = 0;
const check = async (n, f) => { try { await f(); R.push('PASS  ' + n); } catch (e) { failed++; R.push('FAIL  ' + n + ' -> ' + e.message); } };
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
(async () => {
  await c.connect();
  const users = (await c.query(`select id, role from familychat."User" where "isActive" and not "isBot" and email not like '%example.com' order by role desc, "createdAt"`)).rows;
  const me = users.find((u) => u.role !== 'ADMIN').id; const other = users.filter((u) => u.role !== 'ADMIN')[1].id;
  await c.query('begin');
  await c.query(`update familychat."User" set "pushToken" = null`);
  await c.query(`update familychat."User" set "pushToken"='ExponentPushToken[test]', "notifyMessages"=true, "timeZone"='America/Toronto', "taskRemindHour"=0 where id=$1`, [me]);
  const asMe = async (sql, args = []) => { await c.query('set local role authenticated'); await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: me, role: 'authenticated' })]); try { return (await c.query(sql, args)).rows[0].r; } finally { await c.query('reset role'); } };
  const pushes = async () => (await c.query('select familychat.fc_send_task_reminders() r')).rows[0].r.pushes;
  // the calendar day it is right now in Toronto, as UTC midnight (how the app stores all-day days)
  const day = (await c.query(`select ((now() at time zone 'America/Toronto')::date)::timestamp at time zone 'UTC' d`)).rows[0].d.toISOString();
  const tomorrow = new Date(new Date(day).getTime() + 86400e3).toISOString();
  const list = await asMe(`select public.fc_task_list_save(null,'zz reminders','PRIVATE') r`);
  let t1;
  await check('prefs: set time zone and hour, read back', async () => {
    const p = await asMe(`select public.fc_set_planner_prefs('America/Toronto', 0, false) r`); eq(p, { timeZone: 'America/Toronto', taskRemindHour: 0 }, 'prefs');
  });
  await check('prefs: bad time zone and bad hour are refused', async () => {
    for (const q of [`select public.fc_set_planner_prefs('Mars/Base', null, false) r`, `select public.fc_set_planner_prefs(null, 30, false) r`]) {
      await c.query('savepoint s'); let bad = false; try { await asMe(q); } catch { bad = true; } await c.query('rollback to savepoint s'); eq(bad, true, q);
    }
  });
  await check('task due today (my private list) is reminded once', async () => {
    await c.query(`update familychat."User" set "taskRemindHour" = extract(hour from now() at time zone 'America/Toronto')::int where id=$1`, [me]);   // "now" is inside the person's reminder window
    t1 = await asMe(`select public.fc_task_save(null,$1,'Pay bill',null,$2,true,null,'NONE') r`, [list.id, day]);
    eq(await pushes(), 1, 'first run'); eq(await pushes(), 0, 'second run must not repeat');
  });
  await check('task due tomorrow is not reminded', async () => { await asMe(`select public.fc_task_save(null,$1,'Later',null,$2,true,null,'NONE') r`, [list.id, tomorrow]); eq(await pushes(), 0, 'tomorrow'); });
  await check('done task is not reminded', async () => {
    const t = await asMe(`select public.fc_task_save(null,$1,'Already done',null,$2,true,null,'NONE') r`, [list.id, day]); await asMe(`select public.fc_task_set_done($1,true) r`, [t.id]); eq(await pushes(), 0, 'done');
  });
  await check('hour not reached yet: no reminder', async () => {
    await c.query(`delete from familychat."TaskReminderSent"`);
    await c.query(`update familychat."User" set "taskRemindHour" = ((extract(hour from now() at time zone 'America/Toronto')::int + 5) % 24) where id=$1`, [me]);
    const h = (await c.query(`select "taskRemindHour" h from familychat."User" where id=$1`, [me])).rows[0].h; const now = (await c.query(`select extract(hour from now() at time zone 'America/Toronto')::int n`)).rows[0].n;
    if (h >= now && h <= now + 3) throw new Error('test setup'); eq(await pushes(), 0, 'before hour');
  });
  await check('reminders off (hour cleared): nothing sent', async () => { await asMe(`select public.fc_set_planner_prefs(null, null, true) r`); eq(await pushes(), 0, 'off'); });
  await check('family task with nobody assigned reminds nobody', async () => {
    await c.query(`update familychat."User" set "taskRemindHour"=extract(hour from now() at time zone 'America/Toronto')::int where id=$1`, [me]); await c.query(`delete from familychat."TaskReminderSent"`);
    await c.query(`delete from familychat."Task" where "listId"=$1`, [list.id]);
    const fam = await asMe(`select public.fc_task_list_save(null,'zz fam','FAMILY') r`);
    await asMe(`select public.fc_task_save(null,$1,'Unassigned',null,$2,true,null,'NONE') r`, [fam.id, day]); eq(await pushes(), 0, 'unassigned family');
    await asMe(`select public.fc_task_save(null,$1,'Mine',null,$2,true,$3,'NONE') r`, [fam.id, day, me]); eq(await pushes(), 1, 'assigned to me');
  });
  await check('someone else is never reminded about my private task', async () => {
    await c.query(`update familychat."User" set "pushToken"='ExponentPushToken[other]', "notifyMessages"=true, "timeZone"='America/Toronto', "taskRemindHour"=extract(hour from now() at time zone 'America/Toronto')::int where id=$1`, [other]);
    await c.query(`delete from familychat."TaskReminderSent"`);
    const n = (await c.query(`select count(*) n from familychat."Task" t join familychat."TaskList" l on l.id=t."listId" where l.scope='PRIVATE' and l."ownerId"=$1 and t."dueAt" is not null`, [other])).rows[0].n; // other has no tasks of mine to receive
    await pushes(); const got = (await c.query(`select count(*) n from familychat."TaskReminderSent" s join familychat."Task" t on t.id=s."taskId" join familychat."TaskList" l on l.id=t."listId" where s."userId"=$1 and l."ownerId"<>$1 and l.scope='PRIVATE'`, [other])).rows[0].n;
    eq(Number(got), 0, 'leak');
  });
  await c.query('rollback'); await c.end();
  console.log(R.join('\n')); console.log(`\n${R.length - failed}/${R.length} passed`); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
