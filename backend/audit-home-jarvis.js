// Jarvis home control. One transaction, rolled back: nothing reaches the house or anyone's phone.
// Run: set -a && . ./.env && set +a && FC_DB_URL="${DIRECT_URL%%\?*}" node audit-home-jarvis.js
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
  const rpc = async (fn, args) => (await one(`select public.${fn} r`, args)).r;
  const job = async (uid, conv) => { await svc(); return (await one(`insert into familychat."JarvisJob"("userId","conversationId",kind,status,"startedAt") values($1,$2,'dm','running',now()) returning id`, [uid, conv])).id; };
  const run = async (j, tool, input = {}) => { await svc(); return (await one(`select public.jarvis_run_tool($1,$2,$3::jsonb) r`, [j, tool, JSON.stringify(input)])).r; };
  const queued = async (hub) => { await svc(); return q(`select d.name, c.action, c.params, c."userId" from familychat."HomeCommand" c join familychat."HomeDevice" d on d.id=c."deviceId" where d."hubId"=$1 and c.status='queued' order by c."createdAt"`, [hub]); };
  const clearQ = async () => { await svc(); await q(`update familychat."HomeCommand" set status='done' where status='queued'`); };

  await c.query('begin');
  try {
    await as(MORNE); const hub = await rpc(`fc_home_create_hub($1)`, ['Jarvis test house']);
    await anon(); await rpc(`fc_home_bridge_sync($1,$2::jsonb)`, [hub.token, JSON.stringify([
      { entityId: 'alarm', kind: 'alarm', name: 'DSC alarm', state: { state: 'disarmed' } },
      { entityId: 'back', kind: 'zone', name: 'Back door', state: { open: true }, attrs: { zone: 6 } },
      { entityId: 'porch', kind: 'light', name: 'Porch light', room: 'Outside', state: { on: false } },
      { entityId: 'kitchen', kind: 'light', name: 'Kitchen light', room: 'Kitchen', state: { on: true, brightness: 80 } },
      { entityId: 'kitchen2', kind: 'light', name: 'Kitchen island', room: 'Kitchen', state: { on: false } },
      { entityId: 'tree', kind: 'switch', name: 'Christmas tree', room: 'Living room', state: { on: false } },
      { entityId: 'ecobee', kind: 'climate', name: 'Thermostat', state: { current: 21, target: 21, mode: 'heat' } },
      { entityId: 'front', kind: 'lock', name: 'Front door', state: { locked: false } },
    ])]);
    await svc();
    const D = Object.fromEntries((await q(`select "entityId", id from familychat."HomeDevice" where "hubId"=$1`, [hub.id])).map((r) => [r.entityId, r.id]));
    const dmM = (await one(`select familychat.jarvis_dm($1) id`, [MORNE])).id, dmC = (await one(`select familychat.jarvis_dm($1) id`, [CHANEL])).id, dmK = (await one(`select familychat.jarvis_dm($1) id`, [KAYLEE])).id;
    const group = (await one(`select c.id from familychat."Conversation" c join familychat."ConversationParticipant" p on p."conversationId"=c.id where c."isGroup" and p."userId"=$1 limit 1`, [CHANEL]))?.id;

    console.log('Status');
    let j = await job(CHANEL, dmC); let r = await run(j, 'home_status');
    ok(r.ok && r.output.alarm === 'Disarmed' && r.output.openZones.includes('Back door'), 'Chanel asks: alarm disarmed, back door open', JSON.stringify(r).slice(0, 150));
    ok(r.output.devices.some((d) => d.name === 'Kitchen light' && d.state === 'on 80%') && r.output.lightsOn.includes('Kitchen light'), 'sees which lights are on (kitchen 80%)');
    j = await job(KAYLEE, dmK); r = await run(j, 'home_status');
    ok(!r.ok && /not allowed/.test(r.error), 'Kaylee (child) cannot ask about the house', r.error);
    if (group) { j = await job(CHANEL, group); r = await run(j, 'home_status'); ok(!r.ok && /private chat/.test(r.error), 'in a group chat Jarvis won’t say anything about the house', r.error); }
    else ok(true, '(no group chat to test with)');

    console.log('Lights, plugs, thermostat, locks (no Approve needed)');
    j = await job(CHANEL, dmC);
    r = await run(j, 'home_control', { device: 'porch', action: 'turn_on' });
    let qd = await queued(hub.id);
    ok(r.ok && r.output.device === 'Porch light' && qd.at(-1)?.name === 'Porch light' && qd.at(-1).action === 'turn_on' && qd.at(-1).userId === CHANEL, '"turn on the porch light" → porch light on, as Chanel');
    r = await run(j, 'home_control', { device: 'porch lights', action: 'turn_on' });
    ok(r.ok && r.output.device === 'Porch light', '"porch lights" (plural) finds the Porch light (bug found in the live test)', r.error);
    r = await run(j, 'home_control', { device: 'the Christmas tree', action: 'turn_on' });
    ok(r.ok && r.output.device === 'Christmas tree', '"the Christmas tree" is understood');
    r = await run(j, 'home_control', { device: 'kitchen', action: 'turn_off' });
    ok(!r.ok && /Which one\?.*Kitchen island.*Kitchen light/.test(r.error), '"kitchen" is ambiguous → asks which one', r.error);
    r = await run(j, 'home_control', { device: 'kitchen island', action: 'turn_on', brightness: 30 });
    qd = await queued(hub.id);
    ok(r.ok && qd.at(-1).name === 'Kitchen island' && qd.at(-1).params.brightness === 30, 'kitchen island on at 30%');
    r = await run(j, 'home_control', { device: 'garage', action: 'turn_on' });
    ok(!r.ok && /No device called "garage".*Porch light/.test(r.error), 'unknown device → lists what exists', r.error);
    r = await run(j, 'home_control', { action: 'set_temperature', target: 22.4 });
    qd = await queued(hub.id);
    ok(r.ok && qd.at(-1).name === 'Thermostat' && Number(qd.at(-1).params.target) === 22.5, 'heat to 22.4° → thermostat 22.5°');
    r = await run(j, 'home_control', { action: 'set_temperature', target: 35 });
    ok(!r.ok && /between 10 and 30/.test(r.error), 'silly temperature refused');
    r = await run(j, 'home_control', { device: 'front door', action: 'lock' });
    ok(r.ok && (await queued(hub.id)).at(-1).action === 'lock', 'lock the front door');

    console.log('Never disarm or unlock');
    const before = (await queued(hub.id)).length;
    r = await run(j, 'home_control', { device: 'front door', action: 'unlock' });
    ok(!r.ok && /PIN/.test(r.error), 'unlock refused: needs the PIN in the Home tab', r.error);
    r = await run(j, 'home_control', { device: 'alarm', action: 'disarm' });
    ok(!r.ok && /PIN/.test(r.error), 'disarm via home_control refused');
    r = await run(j, 'home_arm', { action: 'disarm' });
    const pendDisarm = r;
    await as(CHANEL); const dd = r.pending ? await rpc(`fc_jarvis_decide($1,true)`, [r.action_id]) : null;
    ok(dd && dd.status === 'failed' && (await queued(hub.id)).length === before, 'even if approved, "disarm" fails and nothing is sent', JSON.stringify(dd));
    await svc(); ok(/can't disarm|can''t disarm|PIN/.test((await one(`select output->>'error' e from familychat."JarvisAction" where id=$1`, [pendDisarm.action_id])).e), 'and the reason is "needs your PIN"');

    console.log('Arming needs Approve');
    await clearQ();
    j = await job(CHANEL, dmC); r = await run(j, 'home_arm', { action: 'arm_away' });
    ok(r.ok && r.pending && /jarvis-action/.test(r.note), 'arm away waits for Approve');
    ok((await queued(hub.id)).length === 0, 'nothing sent before Approve');
    await as(MORNE); let bad = null; await c.query('savepoint s'); try { await rpc(`fc_jarvis_decide($1,true)`, [r.action_id]); } catch (e) { bad = e.message; } await c.query('rollback to savepoint s');
    ok(/not found/.test(bad || ''), 'only the person who asked can approve');
    await as(CHANEL); const dec = await rpc(`fc_jarvis_decide($1,true)`, [r.action_id]);
    qd = await queued(hub.id);
    ok(dec.status === 'done' && qd.length === 1 && qd[0].action === 'arm_away' && qd[0].userId === CHANEL, 'after Approve: alarm arm-away sent as Chanel');
    await svc(); ok(/Sent: arming the alarm \(away\)/.test((await one(`select content from familychat."Message" where "conversationId"=$1 and "senderId"='jarvis' order by "createdAt" desc limit 1`, [dmC])).content), 'Jarvis confirms "Sent: arming the alarm (away)"');

    console.log('Arm with a bypass');
    await clearQ();
    j = await job(CHANEL, dmC); r = await run(j, 'home_arm', { action: 'arm_away', bypass: ['back door'] });
    ok(r.ok && r.pending, 'arm away bypassing "back door" waits for Approve');
    await as(CHANEL); await rpc(`fc_jarvis_decide($1,true)`, [r.action_id]);
    qd = await queued(hub.id);
    ok(qd.length === 1 && JSON.stringify(qd[0].params.bypass) === '[6]', 'after Approve: sent with panel zone 6 bypassed', JSON.stringify(qd[0]?.params));
    await svc(); ok(/arming the alarm \(away\), bypassing back door/.test((await one(`select content from familychat."Message" where "conversationId"=$1 and "senderId"='jarvis' order by "createdAt" desc limit 1`, [dmC])).content), 'Jarvis says "…(away), bypassing back door"', (await one(`select content from familychat."Message" where "conversationId"=$1 and "senderId"='jarvis' order by "createdAt" desc limit 1`, [dmC])).content);
    j = await job(CHANEL, dmC); r = await run(j, 'home_arm', { action: 'arm_away', bypass: ['porch light'] });
    await as(CHANEL); bad = null; let dz = null; await c.query('savepoint s'); try { dz = await rpc(`fc_jarvis_decide($1,true)`, [r.action_id]); } catch (e) { bad = e.message; } await c.query('rollback to savepoint s');
    const pr = r.ok ? (bad || JSON.stringify(dz)) : r.error;
    ok(/No device called|zone|"status":"failed"/i.test(pr || ''), 'bypassing a light → refused (Approve fails, nothing sent)', pr);

    console.log('History and alert settings');
    j = await job(CHANEL, dmC); r = await run(j, 'home_history', { search: 'arm away' });
    ok(r.ok && r.output.events.length >= 1 && r.output.events[0].by && /arm away/.test(r.output.events[0].what) && /[0-9]{2}:[0-9]{2}$/.test(r.output.events[0].at), 'history "arm away": who and when', JSON.stringify(r.output?.events?.[0]));
    j = await job(CHANEL, dmC); r = await run(j, 'home_history', { day: 'today' });
    ok(r.ok && r.output.events.length >= 1, 'history for "today"');
    j = await job(CHANEL, dmC); r = await run(j, 'home_alerts', { photo: false, quiet: '23:00-07:00' });
    ok(r.ok && r.output.photo === false && r.output.hub === true && r.output.quietStart === '23:00' && r.output.quietEnd === '07:00', 'alerts: pictures off + quiet 23:00–07:00, rest unchanged', JSON.stringify(r.output));
    j = await job(CHANEL, dmC); r = await run(j, 'home_alerts', { quiet: 'off' });
    ok(r.ok && r.output.quietStart === null && r.output.photo === false, 'quiet hours off, pictures stay off');
    j = await job(CHANEL, dmC); r = await run(j, 'home_alerts', { quiet: 'tonight' });
    ok(!r.ok && /23:00-07:00/.test(r.error || ''), 'unclear quiet hours → asks for 23:00-07:00', r.error);
    await as(MORNE); const mine = await rpc('fc_home_alert_prefs()');
    ok(mine.photo === true, 'Chanel’s change didn’t touch Morne’s settings');

    console.log('Scenes');
    await clearQ(); await as(CHANEL);
    await rpc(`fc_home_save_scene(null,'Goodnight','moon',$1::jsonb)`, [JSON.stringify([{ deviceId: D.alarm, action: 'arm_home' }, { deviceId: D.porch, action: 'turn_off' }])]);
    j = await job(CHANEL, dmC); r = await run(j, 'home_run_scene', { scene: 'goodnight' });
    ok(r.pending, '"run Goodnight" waits for Approve');
    await as(CHANEL); await rpc(`fc_jarvis_decide($1,true)`, [r.action_id]);
    ok((await queued(hub.id)).length === 2, 'after Approve the 2 scene actions are sent');
    await svc(); ok(/Sent: scene "Goodnight"/.test((await one(`select content from familychat."Message" where "conversationId"=$1 and "senderId"='jarvis' order by "createdAt" desc limit 1`, [dmC])).content), 'Jarvis confirms the scene');
    j = await job(CHANEL, dmC); r = await run(j, 'home_run_scene', { scene: 'party' });
    await as(CHANEL); const pd = await rpc(`fc_jarvis_decide($1,true)`, [r.action_id]);
    ok(pd.status === 'failed', 'unknown scene fails plainly after Approve');
    j = await job(CHANEL, dmC); r = await run(j, 'home_status');
    ok(r.output.scenes.includes('Goodnight'), 'status lists the scenes');

    console.log('Hub offline');
    await svc(); await q(`update familychat."HomeHub" set online=false where id=$1`, [hub.id]);
    j = await job(CHANEL, dmC); r = await run(j, 'home_control', { device: 'porch light', action: 'turn_on' });
    ok(!r.ok && /offline/.test(r.error), 'hub offline → Jarvis says so', r.error);

    console.log('Locked down');
    await as(CHANEL); let e1 = null; await c.query('savepoint s'); try { await q(`select familychat.jarvis_home_tool($1,'home_control','{}'::jsonb)`, [dmC]); } catch (e) { e1 = e.message; } await c.query('rollback to savepoint s');
    ok(/permission/.test(e1 || ''), 'app users cannot call the Jarvis home tool directly');
  } catch (e) { fail++; console.log('CRASH', e.message); } finally { await c.query('rollback'); await c.end(); }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
