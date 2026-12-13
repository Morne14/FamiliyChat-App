// Jarvis security + behaviour checks. Everything runs in one transaction that is rolled back.
// Run: set -a && . ./.env && set +a && FC_DB_URL="${DIRECT_URL%%\?*}" node audit-jarvis.js
const { Client } = require('pg');
const MORNE = '3a7b2485-b513-45ff-ab5f-e2569df4ddfd', CHANEL = '518ab05c-493a-4fc5-8f0c-e3ad168089b4', KAYLEE = 'ffd181c6-c4be-442e-87bb-4cb3eb03d049';
let pass = 0, fail = 0;
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra ?? ''); } };

(async () => {
  const c = new Client({ connectionString: process.env.FC_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const q = async (sql, p) => (await c.query(sql, p)).rows;
  const one = async (sql, p) => (await q(sql, p))[0];
  const as = async (uid) => { await c.query('reset role'); await c.query(`set local role authenticated`); await c.query(`select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)`, [uid, JSON.stringify({ sub: uid, role: 'authenticated' })]); };
  const svc = async () => { await c.query('reset role'); };
  const tryErr = async (fn) => { await c.query('savepoint s'); try { const r = await fn(); await c.query('release savepoint s'); return { r }; } catch (e) { await c.query('rollback to savepoint s'); return { e: e.message }; } };
  const job = async (uid, conv) => (await one(`insert into familychat."JarvisJob"("userId","conversationId",kind,status,"startedAt") values($1,$2,'dm','running',now()) returning id`, [uid, conv])).id;
  const run = async (j, tool, input) => (await one(`select public.jarvis_run_tool($1,$2,$3::jsonb) r`, [j, tool, JSON.stringify(input)])).r;
  const send = async (uid, conv, text) => (await one(`insert into familychat."Message"(id,"conversationId","senderId",type,content,"isForwarded","deletedForEveryone","deletedFor",format,"createdAt","updatedAt") values(gen_random_uuid()::text,$1,$2,'TEXT',$3,false,false,'{}','plain',now(),now()) returning id`, [conv, uid, text])).id;
  const jobsFor = async (msg) => q(`select kind,status from familychat."JarvisJob" where "messageId"=$1`, [msg]);

  await c.query('begin');
  // tests the 'not switched on' path, and never calls the real AI: brain off inside this rolled-back transaction
  await c.query("update familychat.\"JarvisConfig\" set value=null where key='function_url'");
  try {
    console.log('Levels');
    const lv = await one(`select familychat.jarvis_level($1) m, familychat.jarvis_level($2) c, familychat.jarvis_level($3) k, familychat.jarvis_level('jarvis') j`, [MORNE, CHANEL, KAYLEE]);
    ok(lv.m === 'owner' && lv.c === 'adult' && lv.k === 'child', 'Morne owner, Chanel adult, Kaylee child', JSON.stringify(lv));
    ok(lv.j === null, 'Jarvis itself has no level');

    const dmM = (await one(`select familychat.jarvis_dm($1) v`, [MORNE])).v, dmC = (await one(`select familychat.jarvis_dm($1) v`, [CHANEL])).v, dmK = (await one(`select familychat.jarvis_dm($1) v`, [KAYLEE])).v;
    ok(dmM && dmM !== dmC && dmC !== dmK, 'each person gets their own Jarvis DM');
    ok((await one(`select familychat.jarvis_dm($1) v`, [MORNE])).v === dmM, 'Jarvis DM is reused, not duplicated');

    console.log('Tool permissions (server-side, whatever the model asks for)');
    const jk = await job(KAYLEE, dmK);
    for (const t of ['create_task', 'web_search', 'money_summary', 'list_events', 'run_n8n_workflow', 'home_status', 'drop_tables'])
      ok((await run(jk, t, { title: 'x' })).ok === false, `child cannot use ${t}`);
    ok((await run(jk, 'remember_fact', { fact: 'Kaylee likes horses' })).ok === true, 'child can remember a fact');
    ok((await run(jk, 'set_reminder', { text: 'feed cat', at: new Date(Date.now() + 3600e3).toISOString() })).ok === true, 'child can set a reminder');
    const jc = await job(CHANEL, dmC);
    ok((await run(jc, 'run_n8n_workflow', { workflow: 'x' })).ok === false, 'adult cannot run n8n (owner only)');
    ok((await run(jk, 'home_status', {})).ok === false, 'child cannot see home status (adults can: see audit-home-jarvis.js)');
    ok((await run(jc, 'list_tasks', {})).ok === true, 'adult can list tasks');
    ok((await run(jc, 'money_summary', {})).ok === true, 'adult can get money summary');
    const jm = await job(MORNE, dmM);
    ok((await run(jm, 'home_status', {})).ok === true, 'owner can use home_status');
    const denied = await one(`select count(*)::int n from familychat."JarvisAction" where "userId"=$1 and status='denied'`, [KAYLEE]);
    ok(denied.n === 8, 'denied attempts are logged', denied.n);
    const finished = await job(CHANEL, dmC); await c.query(`update familychat."JarvisJob" set status='done' where id=$1`, [finished]);
    ok((await run(finished, 'list_tasks', {})).ok === false, 'tools refuse a job that is not running');

    console.log('Memory isolation');
    await run(jc, 'remember_fact', { fact: 'Chanel secret fact' });
    const kMem = await run(jk, 'list_memories', {});
    ok(JSON.stringify(kMem).includes('horses') && !JSON.stringify(kMem).includes('Chanel secret'), "Kaylee sees only her own memories");
    await run(jk, 'forget_fact', { match: 'secret' });
    ok((await one(`select count(*)::int n from familychat."JarvisMemory" where fact='Chanel secret fact'`)).n === 1, "forget_fact can't delete someone else's memory");
    await as(KAYLEE);
    const km = (await one(`select public.fc_jarvis_memories() r`)).r;
    ok(km.length === 1 && km[0].fact.includes('horses'), 'app RPC returns only my memories');
    const chanelMemId = (await (async () => { await svc(); return one(`select id from familychat."JarvisMemory" where fact='Chanel secret fact'`); })()).id;
    await as(KAYLEE); await q(`select public.fc_jarvis_delete_memory($1)`, [chanelMemId]); await svc();
    ok((await one(`select count(*)::int n from familychat."JarvisMemory" where id=$1`, [chanelMemId])).n === 1, "can't delete another person's memory by id");

    console.log('Approvals');
    const pend = await run(jc, 'create_event', { title: 'Jarvis test event', starts_at: new Date(Date.now() + 86400e3).toISOString() });
    ok(pend.pending === true && pend.action_id, 'create_event waits for Approve');
    await as(MORNE); const other = await tryErr(() => q(`select public.fc_jarvis_decide($1,true)`, [pend.action_id]));
    ok(other.e && /not found/i.test(other.e), 'someone else cannot approve my action', other.e);
    await as(CHANEL); const dec = (await one(`select public.fc_jarvis_decide($1,true) r`, [pend.action_id])).r;
    ok(dec.status === 'done', 'asker can approve, event created', JSON.stringify(dec));
    const again = (await one(`select public.fc_jarvis_decide($1,true) r`, [pend.action_id])).r;
    ok(again.status === 'done' && !again.output, 'approving twice does nothing');
    await svc();
    const pend2 = await run(jc, 'create_event', { title: 'late', starts_at: new Date(Date.now() + 86400e3).toISOString() });
    await c.query(`update familychat."JarvisAction" set "createdAt"=now()-interval '11 minutes' where id=$1`, [pend2.action_id]);
    await as(CHANEL); ok((await one(`select public.fc_jarvis_decide($1,true) r`, [pend2.action_id])).r.status === 'expired', 'approval expires after 10 minutes');
    await svc();

    console.log('Routing (when does Jarvis answer?)');
    const grp = (await one(`select c.id from familychat."Conversation" c join familychat."ConversationParticipant" p on p."conversationId"=c.id and p."userId"=$1 and p."leftAt" is null where c."isGroup" limit 1`, [MORNE]))?.id;
    ok(!!grp, 'found a group to test in');
    ok((await jobsFor(await send(MORNE, grp, 'just chatting'))).length === 0, 'ordinary group message: ignored');
    ok((await jobsFor(await send(MORNE, grp, 'email me at bob@jarvis.com'))).length === 0, 'email address with @jarvis: ignored');
    ok((await jobsFor(await send(MORNE, grp, '@jarvisbot hi'))).length === 0, '@jarvisbot: ignored');
    const men = await jobsFor(await send(MORNE, grp, 'hey @Jarvis what time is it'));
    ok(men.length === 1 && men[0].kind === 'mention', '@Jarvis mention: answered');
    await svc(); await one(`update familychat."JarvisSettings" set enabled=true where "userId"=$1`, [KAYLEE]); // test must not depend on her real setting (rolled back)
    const dm = await jobsFor(await send(KAYLEE, dmK, 'hi'));
    ok(dm.length === 1 && dm[0].kind === 'dm', 'DM to Jarvis: answered');
    ok(dm[0].status === 'off', 'with no AI key yet the job is marked off (not left hanging)');
    const offMsg = await one(`select content from familychat."Message" where "conversationId"=$1 and "senderId"='jarvis' order by "createdAt" desc limit 1`, [dmK]);
    ok(/switched on yet/.test(offMsg?.content || ''), 'Jarvis explains it is not switched on yet');
    const jarvisMsgs = await one(`select count(*)::int n from familychat."JarvisJob" j join familychat."Message" m on m.id=j."messageId" where m."senderId"='jarvis'`);
    ok(jarvisMsgs.n === 0, "Jarvis's own messages never trigger Jarvis (no loops)");
    await c.query(`insert into familychat."JarvisSettings"("userId",enabled) values($1,false) on conflict ("userId") do update set enabled=false`, [CHANEL]);
    ok((await jobsFor(await send(CHANEL, grp, '@jarvis hi'))).length === 0, 'switched off: no job');

    console.log('Ask Jarvis');
    const someMsg = await send(MORNE, grp, 'The moon is made of cheese');
    const priv = await one(`select m.id from familychat."Message" m where m."conversationId"=$1 limit 1`, [dmM]) || { id: await send(MORNE, dmM, 'private to Morne') };
    await as(KAYLEE); const askOther = await tryErr(() => q(`select public.fc_jarvis_ask($1,null)`, [priv.id]));
    ok(askOther.e && /not found/i.test(askOther.e), "can't Ask Jarvis about a message in someone else's chat", askOther.e);
    await as(MORNE); const ask = await tryErr(() => one(`select public.fc_jarvis_ask($1,'is this true?') r`, [someMsg]));
    ok(ask.r?.r?.job, 'can Ask Jarvis about a message in my chat', ask.e);
    await svc();

    console.log('Reminders + brief + alert');
    await c.query(`insert into familychat."JarvisReminder"("userId",text,"dueAt") values($1,'take out bins',now()-interval '1 minute'), ($1,'ancient',now()-interval '1 day')`, [MORNE]);
    await q(`select familychat.jarvis_send_due_reminders()`);
    const rem = await q(`select content from familychat."Message" where "conversationId"=$1 and "senderId"='jarvis' and content like '⏰%'`, [dmM]);
    ok(rem.some(r => r.content.includes('take out bins')), 'due reminder posted to Jarvis DM');
    ok(!rem.some(r => r.content.includes('ancient')), 'very stale reminder not fired');
    const brief = (await one(`select familychat.jarvis_brief_text($1) t`, [MORNE])).t;
    ok(/^☀️ Good morning Morne/.test(brief), 'morning brief builds', brief.slice(0, 60));
    await as(MORNE); const al = await tryErr(() => q(`select public.fc_jarvis_alert('wrong','x')`));
    ok(al.e && /not allowed/i.test(al.e), 'alert endpoint rejects wrong secret');
    await svc(); await c.query(`update familychat."JarvisConfig" set value=encode(digest('s3cret','sha256'),'hex') where key='alert_secret_hash'`);
    await c.query('set local role anon'); const al2 = await tryErr(() => one(`select public.fc_jarvis_alert('s3cret','Front door opened') r`));
    await svc(); ok(al2.r?.r?.message_id, 'alert with right secret posts to owner', al2.e);

    console.log('Lockdown');
    for (const role of ['anon', 'authenticated']) {
      await c.query(`set local role ${role}`);
      for (const t of ['JarvisMemory', 'JarvisConfig', 'JarvisAction', 'JarvisJob'])
        ok(!!(await tryErr(() => q(`select * from familychat."${t}" limit 1`))).e, `${role} cannot read ${t}`);
      for (const f of ['public.jarvis_claim_job(1)', `public.jarvis_run_tool(1,'x','{}')`, `familychat.jarvis_tool_exec('${MORNE}','x','list_memories','{}')`, `familychat.jarvis_post('x','y',null)`])
        ok(!!(await tryErr(() => q(`select ${f}`))).e, `${role} cannot call ${f.split('(')[0]}`);
      await svc();
    }
    await as(KAYLEE); const us = await tryErr(() => q(`select public.fc_jarvis_usage()`));
    ok(us.e && /owner only/i.test(us.e), 'only owner sees usage/cost'); await svc();
    await as(KAYLEE); const st = (await one(`select public.fc_jarvis_get_settings() r`)).r;
    ok(st.level === 'child' && !st.tools.some(t => t.tool === 'web_search'), 'child settings show child tool list'); await svc();
  } catch (e) { fail++; console.log('CRASH', e.message); }
  await c.query('rollback');
  await c.end();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
