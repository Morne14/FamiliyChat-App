// Jarvis phase 2 (google.sql): connecting Google, privacy, the mail check and Approve for Google Calendar.
// One transaction, rolled back: nothing is kept, no message is sent and no call leaves the database (pg_net queues inside the transaction).
// Run: set -a && . ./.env && set +a && FC_DB_URL="${DIRECT_URL%%\?*}" node audit-google.js
const { Client } = require('pg');
const MORNE = '3a7b2485-b513-45ff-ab5f-e2569df4ddfd', CHANEL = '518ab05c-493a-4fc5-8f0c-e3ad168089b4', KAYLEE = 'ffd181c6-c4be-442e-87bb-4cb3eb03d049';
const GM = 'https://www.googleapis.com/auth/gmail.readonly', CAL = 'https://www.googleapis.com/auth/calendar.events';
let pass = 0, fail = 0;
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra ?? ''); } };
(async () => {
  const c = new Client({ connectionString: process.env.FC_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const q = async (sql, p) => (await c.query(sql, p)).rows;
  const one = async (sql, p) => (await q(sql, p))[0];
  const as = async (uid) => { await c.query('reset role'); await c.query('set local role authenticated'); await c.query(`select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)`, [uid, JSON.stringify({ sub: uid, role: 'authenticated' })]); };
  const asRole = async (r) => { await c.query('reset role'); await c.query(`set local role ${r}`); };
  const sys = async () => { await c.query('reset role'); };
  const tryErr = async (fn) => { await c.query('savepoint s'); try { const r = await fn(); await c.query('release savepoint s'); return { r }; } catch (e) { await c.query('rollback to savepoint s'); return { e: e.message }; } };
  const rpc = async (fn, args) => (await one(`select public.${fn} r`, args)).r;
  const dm = async (u = MORNE) => { await sys(); return (await one(`select familychat.jarvis_dm($1) v`, [u])).v; };
  const since = async (t0, u = MORNE) => { const conv = await dm(u); return (await q(`select content from familychat."Message" where "conversationId"=$1 and "senderId"='jarvis' and "createdAt" >= to_timestamp($2) order by "createdAt"`, [conv, t0])).map((r) => r.content); };
  const said = async (id) => ((await one(`select content from familychat."Message" where content like $1 order by "createdAt" desc limit 1`, ['%[[jarvis-action:' + id + ']]%'])) || {}).content || '';   // the one message an action lives in
  const clock = async () => (await one('select extract(epoch from clock_timestamp())::float8 t')).t;   // a number: immune to session time-zone settings
  const queued = async (path) => { await sys(); return Number((await one(`select count(*) n from net.http_request_queue where url like $1`, ['%/functions/v1/google' + path])).n); };
  // a fixed time zone where it is HH:30 right now
  const tzAt = (h) => { let k = h - new Date().getUTCHours(); if (new Date().getUTCMinutes() >= 30) k -= 0; if (k > 14) k -= 24; if (k < -12) k += 24; return k === 0 ? 'Etc/UTC' : `Etc/GMT${k > 0 ? '-' : '+'}${Math.abs(k)}`; };

  await c.query('begin');
  try {
    await c.query(`delete from familychat."GoogleAccount"`);
    await c.query(`delete from familychat."JarvisAlertLog"`);
    await c.query(`update familychat."User" set "timeZone"='America/Toronto' where id = any($1)`, [[MORNE, CHANEL, KAYLEE]]);

    console.log('Connecting');
    await as(MORNE);
    let st = await rpc('fc_google_status()');
    ok(st.allowed === true && st.connected === false, 'adult: allowed, not connected yet');
    const url = await rpc('fc_google_connect_start()');
    const state = (url.match(/\/functions\/v1\/google\/start\?state=([0-9a-f]{48})$/) || [])[1];
    ok(!!state, 'connect link goes through our google function with a random state', url);
    await as(KAYLEE);
    ok((await rpc('fc_google_status()')).allowed === false, 'child: not allowed');
    ok(/grown-ups/.test((await tryErr(() => rpc('fc_google_connect_start()'))).e || ''), 'child cannot start connecting');

    console.log('Locked doors');
    await asRole('anon');
    ok(/permission denied/.test((await tryErr(() => rpc('fc_google_status()'))).e || ''), 'anon cannot read status');
    await as(CHANEL);
    for (const f of ['google_account($1)', 'google_oauth_check($1)', 'google_mark_expired($1)']) ok(/permission denied/.test((await tryErr(() => rpc(f, [MORNE]))).e || ''), `app users cannot call ${f.split('(')[0]}`);
    ok(/permission denied/.test((await tryErr(() => rpc('google_oauth_save($1,$2,$3,$4)', [state, 'x@y.z', 'v1.a.b', [GM]]))).e || ''), 'app users cannot save tokens');
    ok(/permission denied/.test((await tryErr(() => q(`select * from familychat."GoogleAccount"`))).e || ''), 'token table closed to the app');

    console.log('Google says yes');
    await asRole('service_role');
    ok(await rpc('google_oauth_check($1)', [state]) === MORNE, 'state belongs to Morne');
    ok(await rpc('google_oauth_check($1)', ['nope']) === null, 'unknown state refused');
    let t0 = await clock();
    await asRole('service_role');
    await rpc('google_oauth_save($1,$2,$3,$4)', [state, 'morne@example.com', 'v1.iv.ct', ['openid', 'email', GM, CAL]]);
    const msgs = await since(t0);
    ok(msgs.length === 1 && /^🔗 Google connected\n• morne@example.com\n• Gmail:.*\n• Calendar:/.test(msgs[0]), 'Jarvis confirms in the brief style', msgs[0]);
    await asRole('service_role');
    ok(/expired/.test((await tryErr(() => rpc('google_oauth_save($1,$2,$3,$4)', [state, 'evil@example.com', 'v1.x.y', [GM]]))).e || ''), 'a state works only once');
    await as(MORNE);
    st = await rpc('fc_google_status()');
    ok(st.connected && st.email === 'morne@example.com' && st.gmail && st.calendar && st.gmailScan && !st.needsReconnect, 'status: connected, both allowed, mail check on');
    await as(CHANEL);
    ok((await rpc('fc_google_status()')).connected === false, "Chanel doesn't see Morne's account");
    ok(/Connect your Google/.test((await tryErr(() => rpc('fc_google_set_scan($1)', [true]))).e || ''), 'Chanel cannot change a scan she has no account for');
    await as(MORNE);
    ok((await rpc('fc_google_set_scan($1)', [false])).gmailScan === false, 'mail check can be switched off');
    await rpc('fc_google_set_scan($1)', [true]);
    await asRole('service_role');
    const acct = await rpc('google_account($1)', [MORNE]);
    ok(acct.tokenEnc === 'v1.iv.ct' && acct.timeZone === 'America/Toronto' && acct.overBudget === false, 'Edge Function reads the encrypted token + time zone');
    // calendar-only consent: no mail check
    await sys();
    await c.query(`insert into familychat."GoogleOAuthState" values ('s2', $1, now() + interval '5 min')`, [CHANEL]);
    await asRole('service_role');
    await rpc('google_oauth_save($1,$2,$3,$4)', ['s2', 'chanel@example.com', 'v1.c.d', ['openid', CAL]]);
    await as(CHANEL);
    st = await rpc('fc_google_status()');
    ok(st.connected && !st.gmail && st.calendar && !st.gmailScan, 'without Gmail ticked: no mail check');

    console.log('When the mail check runs');
    const due = async () => { await asRole('service_role'); return await rpc('google_scan_due()'); };
    await sys(); await c.query(`update familychat."GoogleAccount" set "lastScanAt" = null`);
    await c.query(`update familychat."User" set "timeZone"=$1 where id=$2`, [tzAt(8), MORNE]);
    ok((await due()).includes(MORNE), 'due at 08:xx local');
    ok(!(await due()).includes(MORNE), 'claimed: not checked twice');
    ok(!(await due()).includes(CHANEL), 'calendar-only account never checked');
    await sys(); await c.query(`update familychat."GoogleAccount" set "lastScanAt" = null`);
    await c.query(`update familychat."User" set "timeZone"=$1 where id=$2`, [tzAt(10), MORNE]);
    ok(!(await due()).includes(MORNE), 'not due at 10:xx');
    await sys(); await c.query(`update familychat."User" set "timeZone"=$1 where id=$2`, [tzAt(17), MORNE]);
    await c.query(`insert into familychat."JarvisSettings" ("userId","quietFrom","quietTo") values ($1,'16:00','18:00') on conflict ("userId") do update set "quietFrom"='16:00', "quietTo"='18:00'`, [MORNE]);
    ok(!(await due()).includes(MORNE), 'quiet hours respected');
    await sys(); await c.query(`update familychat."JarvisSettings" set "quietFrom"='21:30', "quietTo"='07:00' where "userId"=$1`, [MORNE]);
    ok((await due()).includes(MORNE), 'due at 17:xx');
    await sys(); await c.query(`update familychat."User" set "timeZone"='America/Toronto' where id=$1`, [MORNE]);

    console.log('Mail suggestions');
    await asRole('service_role');
    await rpc('google_mail_suggest($1,$2,$3,$4,$5,$6,$7)', [MORNE, ['seen1'], '[]', null, 0, 0, 0]);
    ok(JSON.stringify(await rpc('google_mail_unseen($1,$2)', [MORNE, ['seen1', 'new1']])) === '["new1"]', 'already-read mail is skipped');
    // 5 alerts already today: mail suggestions have their own limit
    await sys();
    for (let i = 0; i < 5; i++) await c.query(`insert into familychat."JarvisAlertLog" ("userId",key,kind,sent) values ($1,$2,'overdue',true)`, [MORNE, 'fill' + i]);
    t0 = await clock();
    const items = [
      { id: 'm1', title: 'Pay Hydro One bill ($142)', due: '2026-12-20', priority: 'high', from: 'Hydro One', subject: 'Your bill is ready', thread: '18c0ffee' },
      { id: 'm2', title: 'Dentist for Kaylee', due: '2026-12-18T09:30:00-05:00', from: 'Smile Dental', subject: 'Appointment reminder' },
      { id: 'm3', title: '   ', from: 'x', subject: 'empty title' },
      { id: 'm4', title: 'Bad date', due: 'next tuesday', from: 'School', subject: 'Form' },
      { id: 'm5', title: 'Five', from: 'a', subject: 'b' }, { id: 'm6', title: 'Six', from: 'a', subject: 'b' },
    ];
    await asRole('service_role');
    const n = await rpc('google_mail_suggest($1,$2,$3,$4,$5,$6,$7)', [MORNE, ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'], JSON.stringify(items), 'claude-haiku-5-5', 1200, 90, 165]);
    ok(n === 3, 'at most 4 looked at, empty title dropped → 3 sent, even after 5 alerts today', n);
    const sent = await since(t0);
    const digest = sent[0] || '';
    ok(sent.length === 1 && digest.startsWith('📧 3 things from your email\n\n1. Pay Hydro One bill ($142) · Sun 20 Dec\n    Hydro One: Your bill is ready [[jarvis-action:'), 'one message for all of them, numbered, bill with its date', digest);
    ok((digest.match(/\[\[jarvis-action:[0-9a-f-]{36}\]\]/g) || []).length === 3, 'each suggestion has its own Approve button');
    ok(/\n\n2\. Dentist for Kaylee · Fri 18 Dec 09:30\n/.test(digest), 'appointment shows local time', digest);
    ok(/\n\n3\. Bad date\n/.test(digest), 'unreadable date → no date, no crash');
    ok(/Tap ✏️ to tell me anything else/.test(digest), 'says how to add a note');
    await sys();
    const acts = await q(`select id, tool, input, "expiresAt" > now() + interval '11 hours' long from familychat."JarvisAction" where "userId"=$1 and status='pending' and tool='create_task' order by "createdAt"`, [MORNE]);
    const hydro = acts.find((a) => a.input.title.startsWith('Pay Hydro'));
    ok(hydro && hydro.input.due_at === '2026-12-20' && hydro.input.priority === 'high' && /mail\.google\.com\/mail\/#all\/18c0ffee/.test(hydro.input.notes) && hydro.long, 'Approve button holds the task, with a link back to the email', JSON.stringify(hydro?.input));
    const dent = acts.find((a) => a.input.title.startsWith('Dentist'));
    ok(dent && dent.input.due_at === '2026-12-18T14:30:00+00' && JSON.stringify(dent.input.remind_min) === '[60]', 'timed suggestion gets a 1-hour reminder', JSON.stringify(dent?.input));
    const job = await one(`select kind, model, "costMicros" from familychat."JarvisJob" where "userId"=$1 and kind='mail' order by id desc limit 1`, [MORNE]);
    ok(job && job.model === 'claude-haiku-5-5' && Number(job.costMicros) === 165, 'AI cost counted in the monthly budget');
    ok(JSON.stringify(await (async () => { await asRole('service_role'); return rpc('google_mail_unseen($1,$2)', [MORNE, ['m1', 'm6', 'zz']]); })()) === '["zz"]', 'every looked-at email marked seen');
    await asRole('service_role');
    ok(await rpc('google_mail_suggest($1,$2,$3,$4,$5,$6,$7)', [MORNE, ['m1'], JSON.stringify(items.slice(0, 1)), null, 0, 0, 0]) === 0, 'the same email is never suggested twice');
    t0 = await clock();
    await as(MORNE);
    const d = await rpc('fc_jarvis_decide($1,$2)', [hydro.id, true]);
    const conf = await since(t0);
    await sys();
    const task = await one(`select title, "dueAt" from familychat."Task" where title = 'Pay Hydro One bill ($142)' and "createdBy" = $1`, [MORNE]);
    ok(d.status === 'done' && task && (await said(hydro.id)).includes('✅ Added to your tasks\n• Pay Hydro One bill ($142)') && conf.length === 0, 'Approve → task added, written into the same message (no new message)', JSON.stringify(d) + ' ' + conf[0]);

    console.log('✏️ notes');
    const dentA = acts.find((x) => x.input.title.startsWith('Dentist'));
    ok(dentA.input.email && dentA.input.email.id === 'm2' && dentA.input.email.from === 'Smile Dental', 'suggestion remembers which email it came from');
    t0 = await clock();
    await as(MORNE);
    const nr = await rpc('fc_jarvis_note($1,$2)', [dentA.id, 'reply saying 9:30 works']);
    await sys();
    const nm = await one(`select "senderId", content from familychat."Message" where id=$1`, [nr.message]);
    ok(nm && nm.senderId === MORNE && nm.content === '✏️ Dentist for Kaylee\nreply saying 9:30 works', 'the note appears in the chat as their own message', JSON.stringify(nm));
    const nj = await one(`select kind, prompt from familychat."JarvisJob" where id=$1`, [nr.job]);
    ok(nj && nj.kind === 'dm' && /gmail id m2/.test(nj.prompt) && /Smile Dental/.test(nj.prompt), 'Jarvis is told which email it is about', JSON.stringify(nj));
    ok((await one(`select status from familychat."JarvisAction" where id=$1`, [dentA.id])).status === 'pending', 'the task suggestion still waits for Approve');
    await as(CHANEL);
    ok(/not found/.test((await tryErr(() => rpc('fc_jarvis_note($1,$2)', [dentA.id, 'hi']))).e || ''), "Chanel can't add notes to Morne's suggestions");
    await as(MORNE);
    ok(/Write a note/.test((await tryErr(() => rpc('fc_jarvis_note($1,$2)', [dentA.id, '  ']))).e || ''), 'empty note refused');
    await sys();
    const ev0 = (await one(`insert into familychat."JarvisAction" ("userId","conversationId",tool,input,status) values ($1,$2,'create_event',$3,'pending') returning id`,
      [MORNE, await dm(), JSON.stringify({ title: 'Swim', starts_at: '2026-12-14T10:00:00-05:00' })])).id;
    await as(MORNE);
    const nr2 = await rpc('fc_jarvis_note($1,$2)', [ev0, 'make it 11']);
    await sys();
    ok((await one(`select status from familychat."JarvisAction" where id=$1`, [ev0])).status === 'cancelled' && /make a new one/.test((await one(`select prompt from familychat."JarvisJob" where id=$1`, [nr2.job])).prompt), 'a note on any other request replaces it');

    console.log('Gmail: send, bin, drafts');
    await sys();
    const MOD = 'https://www.googleapis.com/auth/gmail.modify';
    const conv2 = await dm();
    const mkSend = async () => (await one(`insert into familychat."JarvisAction" ("userId","conversationId",tool,input,status) values ($1,$2,'gmail_send',$3,'pending') returning id`,
      [MORNE, conv2, JSON.stringify({ to: 'school@example.com', subject: 'Re: Trip', body: 'Kaylee will be there.' })])).id;
    let s1 = await mkSend();
    await as(MORNE);
    let rs = await rpc('fc_jarvis_decide($1,$2)', [s1, true]);
    ok(rs.status === 'failed', 'read-only Gmail: sending refused even after Approve', JSON.stringify(rs));
    await as(MORNE);
    ok((await rpc('fc_google_status()')).canAct === false, 'status: replies not allowed yet');
    await sys(); await c.query(`update familychat."GoogleAccount" set scopes = scopes || $2::text[] where "userId"=$1`, [MORNE, [MOD]]);
    await as(MORNE);
    ok((await rpc('fc_google_status()')).canAct === true, 'status: replies allowed after reconnecting with gmail.modify');
    await sys();
    await c.query(`update familychat."JarvisAction" set status='cancelled' where "userId"=$1 and tool='gmail_send' and status='pending'`, [MORNE]);   // ignore real drafts (rolled back)
    s1 = await mkSend(); const s2 = await mkSend();
    await asRole('service_role');
    ok(await rpc('google_supersede($1)', [s2]) === 1, 'a newer draft replaces the older one');
    await as(MORNE);
    ok((await rpc('fc_jarvis_decide($1,$2)', [s1, true])).status === 'cancelled', 'the replaced draft can no longer be sent');
    let qb = await queued('/exec'); t0 = await clock();
    await as(MORNE);
    rs = await rpc('fc_jarvis_decide($1,$2)', [s2, true]);
    ok(rs.status === 'done' && (await since(t0)).length === 0 && (await queued('/exec')) === qb + 1, 'Approve hands the email to the google function', JSON.stringify(rs));
    await sys();
    const tr = (await one(`insert into familychat."JarvisAction" ("userId","conversationId",tool,input,status) values ($1,$2,'gmail_trash',$3,'pending') returning id`,
      [MORNE, conv2, JSON.stringify({ ids: ['aaaaaa1', 'bbbbbb2'] })])).id;
    qb = await queued('/exec'); t0 = await clock();
    await as(MORNE);
    rs = await rpc('fc_jarvis_decide($1,$2)', [tr, true]);
    ok(rs.status === 'done' && (await since(t0)).length === 0 && (await queued('/exec')) === qb + 1, 'binning also waits for Approve, then goes to the function');
    await as(CHANEL);
    ok(/permission denied/.test((await tryErr(() => rpc('google_supersede($1)', [s2]))).e || ''), 'app users cannot call google_supersede');
    await sys();
    const perms = await q(`select tool, "requiresConfirm" c from familychat."JarvisPermission" where tool like 'gmail_%' order by tool`);
    ok(JSON.stringify(perms) === JSON.stringify([{ tool: 'gmail_draft', c: false }, { tool: 'gmail_read', c: false }, { tool: 'gmail_search', c: false }, { tool: 'gmail_send', c: true }, { tool: 'gmail_tidy', c: false }, { tool: 'gmail_trash', c: true }, { tool: 'gmail_voice', c: false }]), 'send and bin need Approve; drafts and tidying do not', JSON.stringify(perms));
    await sys(); await c.query(`update familychat."GoogleAccount" set scopes = array_remove(scopes, $2) where "userId"=$1`, [MORNE, MOD]);

    console.log('Google Calendar through Approve');
    await sys();
    const conv = await dm();
    let a = (await one(`insert into familychat."JarvisAction" ("userId","conversationId",tool,input,status) values ($1,$2,'google_create_event',$3,'pending') returning id`,
      [MORNE, conv, JSON.stringify({ title: 'Garage', starts_at: '2026-12-13T10:00:00-05:00' })])).id;
    const before = await queued('/exec');
    t0 = await clock();
    await as(MORNE);
    let r = await rpc('fc_jarvis_decide($1,$2)', [a, true]);
    ok(r.status === 'done' && (await since(t0)).length === 0 && (await queued('/exec')) === before + 1, 'Approve hands the event to the google function');
    await asRole('service_role');
    t0 = await clock();
    await asRole('service_role');
    await rpc('google_action_done($1,$2,$3)', [MORNE, conv, '✅ In your Google Calendar\n• Garage · Sun 13 Dec 10:00']);
    ok((await since(t0))[0] === '✅ In your Google Calendar\n• Garage · Sun 13 Dec 10:00', 'result posted in the chat');
    await as(CHANEL);
    a = await (async () => { await sys(); return (await one(`insert into familychat."JarvisAction" ("userId","conversationId",tool,input,status) values ($1,$2,'google_create_event',$3,'pending') returning id`,
      [KAYLEE, await dm(KAYLEE), JSON.stringify({ title: 'x', starts_at: '2026-12-13' })])).id; })();
    await as(KAYLEE);
    ok((await rpc('fc_jarvis_decide($1,$2)', [a, true])).status === 'denied', 'a child can never approve a Google event');
    await sys();
    ok(!(await q(`select tool from jsonb_to_recordset(familychat.jarvis_allowed_tools($1)) x(tool text)`, [KAYLEE])).some((x) => /gmail|google|free_time/.test(x.tool)), 'kids never get Google tools');

    console.log('When Google says no');
    t0 = await clock();
    await asRole('service_role');
    await rpc('google_mark_expired($1)', [MORNE]);
    await asRole('service_role');
    await rpc('google_mark_expired($1)', [MORNE]);
    const exp = await since(t0);
    ok(exp.length === 1 && /^🔌 Google needs reconnecting\n/.test(exp[0]), 'told once to reconnect');
    await as(MORNE);
    ok((await rpc('fc_google_status()')).needsReconnect === true, 'status shows Reconnect');
    await sys(); await c.query(`update familychat."GoogleAccount" set "lastScanAt" = null`); await c.query(`update familychat."User" set "timeZone"=$1 where id=$2`, [tzAt(8), MORNE]);
    ok(!(await due()).includes(MORNE), 'no mail check while disconnected');
    await sys();
    a = (await one(`insert into familychat."JarvisAction" ("userId","conversationId",tool,input,status) values ($1,$2,'google_create_event',$3,'pending') returning id`, [MORNE, conv, JSON.stringify({ title: 'Y', starts_at: '2026-12-13' })])).id;
    t0 = await clock();
    await as(MORNE);
    r = await rpc('fc_jarvis_decide($1,$2)', [a, true]);
    ok(r.status === 'failed' && /isn't connected/.test((await since(t0))[0] || ''), 'Approve with a broken connection explains why');
    // reconnecting turns the mail check back on
    await sys(); await c.query(`insert into familychat."GoogleOAuthState" values ('s3', $1, now() + interval '5 min')`, [MORNE]);
    await c.query(`update familychat."GoogleAccount" set "gmailScan" = false where "userId" = $1`, [MORNE]);
    await asRole('service_role');
    await rpc('google_oauth_save($1,$2,$3,$4)', ['s3', 'morne@example.com', 'v1.new.tok', [GM, CAL]]);
    await as(MORNE);
    st = await rpc('fc_google_status()');
    ok(st.connected && !st.needsReconnect && st.gmailScan, 'reconnect fixes it');

    console.log('Disconnecting');
    const rv = await queued('/revoke');
    await as(MORNE);
    st = await rpc('fc_google_disconnect()');
    await sys();
    ok(!st.connected && Number((await one(`select count(*) n from familychat."GoogleAccount" where "userId"=$1`, [MORNE])).n) === 0, 'account removed');
    ok(Number((await one(`select count(*) n from familychat."MailSeen" where "userId"=$1`, [MORNE])).n) === 0, 'mail memory removed');
    ok((await queued('/revoke')) === rv + 1, 'Google asked to cancel the access too');
    await as(CHANEL);
    ok((await rpc('fc_google_status()')).connected === true, "Chanel's account untouched");
  } catch (e) { fail++; console.log('  ✗ crashed:', e.message); }
  finally { await c.query('rollback'); await c.end(); }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
