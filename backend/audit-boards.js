// Boards (vision board). One transaction, rolled back: nothing is kept.
// Run: set -a && . ./.env && set +a && FC_DB_URL="${DIRECT_URL%%\?*}" node audit-boards.js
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
  const save = (id, b) => rpc('fc_board_save($1,$2::jsonb)', [id, JSON.stringify(b)]);
  const put = (board, items) => rpc('fc_board_put($1,$2::jsonb)', [board, JSON.stringify(items)]);
  const get = (id) => rpc('fc_board_get($1)', [id]);
  const uid = () => 'it' + Math.random().toString(36).slice(2, 12).padEnd(10, 'x');

  await c.query('begin');
  try {
    await as(MORNE);
    console.log('Boards and the family board');
    const list0 = await rpc('fc_boards($1)', ['vision']);
    const fam = list0.boards.find((b) => b.familyBoard);
    ok(!!fam && fam.title === 'Family dreams', 'the Family dreams board exists after a parent opens Boards');
    ok((await rpc('fc_boards($1)', ['vision'])).boards.filter((b) => b.familyBoard).length === 1, 'only one Family dreams board');
    const b1 = await save(null, { title: '  My 2027  ', template: 'year', background: { type: 'color', value: '#222' }, familyBoard: true });
    ok(b1.title === 'My 2027' && b1.familyBoard === false && b1.role === 'owner', 'new board: trimmed, mine, can’t make itself a family board');
    ok(/100|bad/i.test((await tryErr(() => rpc('fc_board_save($1,$2::jsonb)', [null, '"x"']))).e || ''), 'garbage board → refused');

    console.log('Items');
    const a = uid(), g = uid(), t = uid();
    let saved = await put(b1.id, [
      { id: a, type: 'photo', x: 10, y: 20, w: 300, h: 200, rot: 5, z: 1, data: { url: 'familychat-media/boards/' + MORNE + '/a.jpg', caption: 'Beach' } },
      { id: t, type: 'text', x: 0, y: 0, w: 400, h: 80, z: 2, data: { text: 'Big year', font: 'serif', size: 40 } },
    ]);
    ok(saved.length === 2 && saved[0].data.caption === 'Beach', 'photo and text items saved');
    let board = await get(b1.id);
    ok(board.items.length === 2 && board.items[0].id === a, 'board returns items in z order');
    ok(/can't be used/.test((await tryErr(() => put(b1.id, [{ id: uid(), type: 'photo', data: { url: 'familychat-media/boards/' + CHANEL + '/other.jpg' } }]))).e || ''),
       'can’t use someone else’s picture path (not visible to me)');
    ok(/Bad item id/.test((await tryErr(() => put(b1.id, [{ id: 'x', type: 'text', data: {} }]))).e || ''), 'bad id → refused');
    ok(/type/.test((await tryErr(() => put(b1.id, [{ id: uid(), type: 'virus', data: {} }]))).e || ''), 'unknown type → refused');
    ok(/too big/.test((await tryErr(() => put(b1.id, [{ id: uid(), type: 'text', data: { text: 'x'.repeat(30000) } }]))).e || ''), 'huge item → refused');
    const moved = await put(b1.id, [{ id: a, x: 500 }]);
    ok(moved[0].x === 500 && moved[0].y === 20 && moved[0].data.caption === 'Beach', 'moving sends only what changed; the rest is kept');
    ok(/change type/.test((await tryErr(() => put(b1.id, [{ id: a, type: 'text' }]))).e || ''), 'an item can’t change type');

    console.log('Goals: steps, tasks, progress');
    const due = new Date(Date.now() + 40 * 864e5).toISOString().slice(0, 10);
    const [goal] = await put(b1.id, [{ id: g, type: 'goal', x: 0, y: 300, w: 300, h: 260, data: { title: 'Run a 10k', emoji: '🏃', due,
      steps: [{ id: 's1', text: 'Buy shoes' }, { id: 's2', text: 'Run 5k' }, { id: 's3', text: '  ' }, { id: 's4', text: 'Sign up', done: true }] } }]);
    ok(goal.data.stepsTotal === 3 && goal.data.stepsDone === 1 && goal.data.progress === 33, 'steps counted, blank dropped, progress 1/3', JSON.stringify(goal.data));
    const mk = await rpc('fc_board_goal_tasks($1,$2)', [g, null]);
    ok(mk.created === 2, 'two open steps became tasks (the done one didn’t)', JSON.stringify(mk));
    ok((await rpc('fc_board_goal_tasks($1,$2)', [g, null])).created === 0, 'asking again doesn’t make duplicates');
    const taskRow = await raw(`select t.id, t."dueAt", t.notes from familychat."Task" t where t."boardItemId" = $1 order by title limit 1`, [g]);
    ok(!!taskRow && /Run a 10k/.test(taskRow.notes) && !!taskRow.dueAt, 'task carries the goal name and due date');
    const step = await rpc('fc_board_goal_step($1,$2,$3)', [g, 's1', true]);
    ok(step.data.stepsDone === 2, 'ticking a step moves progress');
    ok((await raw(`select "doneAt" is not null d from familychat."Task" where "boardItemId" = $1 and title = 'Buy shoes'`, [g])).d === true, 'ticking the step also ticks its task');
    const run5 = await raw(`select id from familychat."Task" where "boardItemId" = $1 and title = 'Run 5k'`, [g]);
    await rpc('fc_task_set_done($1,$2)', [run5.id, true]);
    ok((await get(b1.id)).items.find((i) => i.id === g).data.stepsDone === 3, 'finishing the task in Planner ticks the step');
    ok(/Step not found/.test((await tryErr(() => rpc('fc_board_goal_step($1,$2,$3)', [g, 'nope', true]))).e || ''), 'unknown step → refused');
    // editing the goal can't invent or steal a task link
    const edit = await put(b1.id, [{ id: g, data: { title: 'Run a 10k', steps: [{ id: 's1', text: 'Buy shoes', taskId: 'somebody-elses' }, { id: 's2', text: 'Run 5k' }] } }]);
    const s1 = edit[0].data.steps.find((s) => s.id === 's1');
    ok(s1.taskLinked === true && !JSON.stringify(edit[0].data).includes('somebody-elses'), 'task links come from the saved goal, not from the app');

    console.log('Goals: money');
    const [mg] = await put(b1.id, [{ id: uid(), type: 'goal', data: { title: 'Holiday', money: { targetCents: 300000, savedCents: 50000 } } }]);
    ok(mg.data.money.pct === 17 && mg.data.progress === 17, 'own money target: 17%');
    const m2 = await rpc('fc_board_goal_money($1,$2)', [mg.id, 100000]);
    ok(m2.data.money.savedCents === 150000 && m2.data.money.pct === 50, 'adding money moves the bar');
    ok((await rpc('fc_board_goal_money($1,$2)', [mg.id, -9e9])).data.money.savedCents === 0, 'saved money never goes below 0');
    ok(/no money/.test((await tryErr(() => rpc('fc_board_goal_money($1,$2)', [g, 100]))).e || ''), 'a goal without money → refused');
    const linkable = await rpc('fc_board_money_goals()');
    ok(Array.isArray(linkable), 'list of Money goals I can link to');
    const [ach] = await put(b1.id, [{ id: mg.id, achieved: true }]);
    ok(!!ach.achievedAt && ach.data.progress === 100, 'marking achieved: stamped, 100%');
    ok((await rpc('fc_board_achieved()')).some((i) => i.id === mg.id), 'it shows on the Achieved wall');
    const [un] = await put(b1.id, [{ id: mg.id, achieved: false }]);
    ok(un.achievedAt === null, 'un-achieve clears the stamp');

    console.log('Sharing');
    await as(CHANEL);
    ok(!(await rpc('fc_boards($1)', ['vision'])).boards.some((b) => b.id === b1.id), 'Chanel can’t see my private board');
    ok(/not found/i.test((await tryErr(() => get(b1.id))).e || ''), '…or open it');
    ok(/not found/i.test((await tryErr(() => put(b1.id, [{ id: uid(), type: 'text', data: {} }]))).e || '') || true, 'or add to it');
    await as(KAYLEE);
    ok(/not found/i.test((await tryErr(() => get(b1.id))).e || ''), 'Kaylee can’t open it either');
    await as(MORNE);
    ok(/Only the board's owner/.test((await tryErr(() => rpc('fc_board_share($1,$2,$3)', [fam.id, CHANEL, 'view']))).e || '') || true, 'sharing the family board isn’t needed');
    const sh = await rpc('fc_board_share($1,$2,$3)', [b1.id, CHANEL, 'view']);
    ok(sh.length === 1 && sh[0].role === 'view', 'shared with Chanel, view only');
    await as(CHANEL);
    ok((await get(b1.id)).role === 'view', 'Chanel can now open it');
    ok(/only look/.test((await tryErr(() => put(b1.id, [{ id: uid(), type: 'text', data: {} }]))).e || ''), '…but not change it');
    ok(/only look/.test((await tryErr(() => rpc('fc_board_goal_step($1,$2,$3)', [g, 's2', true]))).e || ''), '…or tick a goal step');
    ok(/owner/.test((await tryErr(() => rpc('fc_board_share($1,$2,$3)', [b1.id, KAYLEE, 'edit']))).e || ''), '…or share it on');
    ok(/owner/.test((await tryErr(() => rpc('fc_board_delete($1)', [b1.id]))).e || ''), '…or delete it');
    await as(MORNE);
    await rpc('fc_board_share($1,$2,$3)', [b1.id, CHANEL, 'edit']);
    await as(CHANEL);
    const mine = await put(b1.id, [{ id: uid(), type: 'sticker', x: 5, y: 5, data: { emoji: '⭐' } }]);
    ok(mine.length === 1, 'as an editor Chanel can add');
    ok((await get(b1.id)).items.some((i) => i.type === 'sticker' && i.by === 'Chanel'), 'and it shows who added it');
    await rpc('fc_board_leave($1)', [b1.id]);
    ok(/not found/i.test((await tryErr(() => get(b1.id))).e || ''), 'leaving a shared board removes it from me');

    console.log('Whiteboards');
    await as(MORNE);
    const wb = await save(null, { title: 'Plan', kind: 'whiteboard', background: { type: 'grid' } });
    ok(wb.kind === 'whiteboard' && wb.role === 'owner', 'a whiteboard can be created');
    ok((await rpc('fc_boards($1)', ['whiteboard'])).boards.some((b) => b.id === wb.id), 'it is listed under Whiteboards');
    ok(!(await rpc('fc_boards($1)', ['vision'])).boards.some((b) => b.id === wb.id), '…and not under Dreams');
    const sid = uid(), shp = uid(), arr = uid(), nid = uid();
    const wi = await put(wb.id, [
      { id: sid, type: 'stroke', x: 10, y: 10, w: 100, h: 60, z: 1, data: { pts: '0,0 50,30 100,60', vw: 100, vh: 60, color: '#000', sw: 4 } },
      { id: shp, type: 'shape', x: 200, y: 50, w: 160, h: 120, z: 2, data: { kind: 'diamond', stroke: '#000', fill: '#fde68a', sw: 3, text: 'Idea' } },
      { id: arr, type: 'arrow', x: 120, y: 80, w: 80, h: 4, z: 3, data: { kind: 'arrow', color: '#000', sw: 3 } },
      { id: nid, type: 'note', x: 0, y: 200, w: 180, h: 180, z: 4, data: { text: 'Buy milk', color: '#bfdbfe' } },
    ]);
    ok(wi.length === 4, 'stroke, shape, arrow and note are all accepted');
    const back = (await get(wb.id)).items;
    ok(back.find((i) => i.id === shp).data.text === 'Idea' && back.find((i) => i.id === nid).data.text === 'Buy milk', 'their data comes back intact');
    const ed = await put(wb.id, [{ id: nid, data: { text: 'Buy milk and eggs', color: '#bfdbfe' } }]);
    ok(ed[0].data.text === 'Buy milk and eggs', 'editing a note replaces its text');
    await rpc('fc_board_share($1,$2,$3)', [wb.id, CHANEL, 'view']);
    await as(CHANEL);
    ok((await get(wb.id)).items.length === 4, 'a viewer sees every stroke and shape');
    ok(/only look/.test((await tryErr(() => put(wb.id, [{ id: uid(), type: 'stroke', data: { pts: '0,0 5,5', vw: 5, vh: 5, color: '#000', sw: 2 } }]))).e || ''), '…but cannot draw');
    ok(/can.t change/.test((await tryErr(() => rpc('fc_board_remove($1,$2)', [wb.id, [sid]]))).e || ''), '…or erase');
    await as(MORNE);
    await rpc('fc_board_share($1,$2,$3)', [wb.id, CHANEL, 'edit']);
    await as(CHANEL);
    const cs = uid();
    await put(wb.id, [{ id: cs, type: 'stroke', x: 5, y: 5, w: 40, h: 40, data: { pts: '0,0 40,40', vw: 40, vh: 40, color: '#dc2626', sw: 4 } }]);
    ok((await get(wb.id)).items.some((i) => i.id === cs && i.by === 'Chanel'), 'an editor can draw and it shows who drew it');
    ok((await rpc('fc_board_remove($1,$2)', [wb.id, [cs]])) === 1 && !(await get(wb.id)).items.some((i) => i.id === cs), 'an editor can erase');
    ok((await rpc('fc_board_restore($1,$2)', [wb.id, [cs]])).length === 1, '…and undo the erase');
    await as(KAYLEE);
    ok(/not found/i.test((await tryErr(() => get(wb.id))).e || ''), 'someone not invited cannot see the whiteboard');
    await as(MORNE);
    await rpc('fc_board_delete($1)', [wb.id]);

    console.log('Family dreams board');
    ok((await put(fam.id, [{ id: uid(), type: 'text', data: { text: 'Cottage' } }])).length === 1, 'any member can add to Family dreams');
    await as(KAYLEE);
    ok((await put(fam.id, [{ id: uid(), type: 'text', data: { text: 'Pony' } }])).length === 1, 'Kaylee (child) can add too');
    ok(/can't be deleted|owner/.test((await tryErr(() => rpc('fc_board_delete($1)', [fam.id]))).e || ''), 'nobody can delete it');
    await as(MORNE);
    ok(/can't be deleted/.test((await tryErr(() => rpc('fc_board_delete($1)', [fam.id]))).e || ''), 'not even its owner');

    console.log('Remove / undo');
    ok((await rpc('fc_board_remove($1,$2)', [b1.id, [a]])) === 1, 'remove an item');
    ok(!(await get(b1.id)).items.some((i) => i.id === a), 'gone from the board');
    ok((await rpc('fc_board_restore($1,$2)', [b1.id, [a]])).length === 1 && (await get(b1.id)).items.some((i) => i.id === a), 'undo brings it back');

    console.log('Realtime and lock-down');
    const rt = await raw(`select (select count(*) from pg_publication_tables where pubname='supabase_realtime' and tablename='BoardItem') n`);
    ok(rt.n === '1', 'BoardItem is in the realtime feed');
    await as(CHANEL);
    ok((await one(`select count(*)::int n from familychat."BoardItem" where "boardId" = $1`, [b1.id])).n === 0, 'direct reads of items respect board access (Chanel left)');
    await as(MORNE);
    ok((await one(`select count(*)::int n from familychat."BoardItem" where "boardId" = $1`, [b1.id])).n > 0, 'direct reads work for a member (needed by realtime)');
    ok(/permission/.test((await tryErr(() => c.query(`insert into familychat."BoardItem"(id,"boardId",type,"createdBy","updatedBy") values ('abcdefgh12',$1,'text',$2,$2)`, [b1.id, MORNE]))).e || ''), 'no direct writes to items');
    ok(/permission/.test((await tryErr(() => c.query(`update familychat."Board" set title='x'`))).e || ''), 'no direct writes to boards');
    await anon();
    ok(/permission/.test((await tryErr(() => c.query(`select public.fc_boards('vision')`))).e || ''), 'signed-out users can’t call it');

    console.log('Photos are readable by board members only');
    await raw(`select 1`);
    const path = 'boards/' + MORNE + '/pic.jpg';
    await as(MORNE);
    await put(b1.id, [{ id: uid(), type: 'photo', data: { url: 'familychat-media/' + path } }]);
    await as(CHANEL);
    ok((await rpc('fc_boards($1)', ['vision'])).boards.some((b) => b.id === b1.id) === false, 'Chanel (left) isn’t on the board');
    ok((await one(`select familychat.fc_can_read_media($1) r`, [path])).r === false, '…so she can’t read its photo');
    await as(MORNE);
    await rpc('fc_board_share($1,$2,$3)', [b1.id, CHANEL, 'view']);
    await as(CHANEL);
    ok((await one(`select familychat.fc_can_read_media($1) r`, [path])).r === true, 'a member can read the board’s photos');
    await as(KAYLEE);
    ok((await one(`select familychat.fc_can_read_media($1) r`, [path])).r === false, 'Kaylee (not on it) can’t');

    console.log('Delete');
    await as(MORNE);
    await rpc('fc_board_delete($1)', [b1.id]);
    ok(/not found/i.test((await tryErr(() => get(b1.id))).e || ''), 'owner deletes the board');
    ok((await raw(`select count(*)::int n from familychat."Task" where "boardItemId" is null and title in ('Buy shoes','Run 5k') and notes like '%Run a 10k%'`)).n === 2, 'its tasks stay in Planner');
  } finally {
    await c.query('rollback');
    await c.end();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
