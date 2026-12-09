// Hand-played Jarvis for a live test: a person (Claude in Claude Code) plays the "brain" instead of the Claude API.
// Uses exactly the same database steps as the Edge Function: jarvis_claim_job → jarvis_run_tool → jarvis_finish_job.
//   node hand-jarvis.js on               jobs queue for hand answers (function_url → a dead local address)
//   node hand-jarvis.js off              back to "not switched on" (function_url NULL)
//   node hand-jarvis.js wait [seconds]   wait for Morne's next question; others get "being tested" without being read
//   node hand-jarvis.js answer <job> '<steps json>' '<reply>'
//        steps: [{"tool":"home_control","input":{...}}, …]; tool results are printed; reply may use {results}
// Only Morne's (owner) jobs are ever read.
const { Client } = require('pg');
const OWNER = '3a7b2485-b513-45ff-ab5f-e2569df4ddfd';
const HAND_URL = 'http://127.0.0.1:9/hand-played-jarvis';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const c = new Client({ connectionString: process.env.DIRECT_URL.split('?')[0], ssl: { rejectUnauthorized: false } });
  await c.connect();
  const q = async (sql, p) => (await c.query(sql, p)).rows;
  const [cmd, a1, a2, a3] = process.argv.slice(2);
  try {
    if (cmd === 'on') {
      await q(`update familychat."JarvisConfig" set value=$1 where key='function_url'`, [HAND_URL]);
      console.log('hand mode ON: Jarvis messages now wait for a hand answer');
    } else if (cmd === 'off') {
      await q(`update familychat."JarvisConfig" set value=null where key='function_url' and value=$1`, [HAND_URL]);
      console.log('hand mode OFF:', (await q(`select value from familychat."JarvisConfig" where key='function_url'`))[0].value ?? 'function_url is NULL (not switched on)');
    } else if (cmd === 'wait') {
      const until = Date.now() + Number(a1 || 280) * 1000;
      while (Date.now() < until) {
        // anyone else: answer politely, never look at their message
        for (const j of await q(`select id from familychat."JarvisJob" where status='queued' and "userId"<>$1`, [OWNER])) {
          await q('select public.jarvis_claim_job($1)', [j.id]);
          await q(`select public.jarvis_finish_job($1, 'Jarvis is being tested right now. Please try again a bit later.', 'failed', 'hand test: not the owner')`, [j.id]);
          console.log(`(answered someone else's job ${j.id} with "being tested")`);
        }
        const [j] = await q(`select j.id, j.kind, j."conversationId", m.content, m.type from familychat."JarvisJob" j left join familychat."Message" m on m.id=j."messageId"
                             where j.status='queued' and j."userId"=$1 and j."createdAt" > now() - interval '10 minutes' order by j.id limit 1`, [OWNER]);
        if (j) {
          const tools = (await q(`select familychat.jarvis_allowed_tools($1) t`, [OWNER]))[0].t.map((t) => t.tool);
          console.log(JSON.stringify({ job: Number(j.id), kind: j.kind, type: j.type, text: j.content, tools }, null, 1));
          return;
        }
        await sleep(1500);
      }
      console.log('no question yet');
    } else if (cmd === 'answer') {
      const job = Number(a1); const steps = JSON.parse(a2 || '[]');
      const ctx = (await q('select public.jarvis_claim_job($1) r', [job]))[0].r;
      if (!ctx) { console.log('job is not waiting any more (answered, or older than 10 minutes)'); return; }
      const pending = []; const results = [];
      for (const s of steps) {
        const r = (await q('select public.jarvis_run_tool($1,$2,$3::jsonb) r', [job, s.tool, JSON.stringify(s.input || {})]))[0].r;
        if (r?.pending) pending.push(r.action_id);
        results.push({ tool: s.tool, result: r });
      }
      console.log(JSON.stringify(results, null, 1));
      let reply = (a3 || 'Done.').trim();
      for (const id of pending) reply += ` [[jarvis-action:${id}]]`;           // same rule as the Edge Function
      await q(`select public.jarvis_finish_job($1,$2,'done',null,'hand','hand-played',0,0,0,0)`, [job, reply]);
      console.log('replied:', reply);
    } else if (cmd === 'tools') {             // step 1: claim + run tools, print results (no reply yet)
      const job = Number(a1); const steps = JSON.parse(a2 || '[]');
      const st = (await q('select status from familychat."JarvisJob" where id=$1', [job]))[0]?.status;
      if (st === 'queued' && !(await q('select public.jarvis_claim_job($1) r', [job]))[0].r) { console.log('job expired'); return; }
      for (const s of steps) console.log(s.tool, JSON.stringify((await q('select public.jarvis_run_tool($1,$2,$3::jsonb) r', [job, s.tool, JSON.stringify(s.input || {})]))[0].r));
    } else if (cmd === 'reply') {             // step 2: reply after reading the results; Approve buttons added for this job's pending actions
      const job = Number(a1); let reply = (a2 || 'Done.').trim();
      const st = (await q('select status from familychat."JarvisJob" where id=$1', [job]))[0]?.status;
      if (st === 'queued') await q('select public.jarvis_claim_job($1)', [job]);
      for (const p of await q(`select id from familychat."JarvisAction" where "jobId"=$1 and status='pending'`, [job])) reply += ` [[jarvis-action:${p.id}]]`;
      await q(`select public.jarvis_finish_job($1,$2,'done',null,'hand','hand-played',0,0,0,0)`, [job, reply]);
      console.log('replied:', reply);
    } else console.log('usage: on | off | wait [s] | answer <job> <steps> <reply>');
  } finally { await c.end(); }
})();
