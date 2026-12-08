// Runs the real Jarvis Edge Function code (supabase/functions/jarvis/index.ts) under Node, with:
//   * a FAKE Claude that plays scripted replies (no API key, no cost)
//   * the REAL database, but everything inside one transaction that is rolled back at the end
// Run: set -a && . ./.env && set +a && FC_DB_URL="${DIRECT_URL%%\?*}" node test-jarvis-function.mjs
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
const MORNE = '3a7b2485-b513-45ff-ab5f-e2569df4ddfd', CHANEL = '518ab05c-493a-4fc5-8f0c-e3ad168089b4', KAYLEE = 'ffd181c6-c4be-442e-87bb-4cb3eb03d049';
const SECRET = 'test-secret';
let pass = 0, fail = 0;
const ok = (c, name, extra) => { if (c) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra ?? ''); } };

const c = new pg.Client({ connectionString: process.env.FC_DB_URL, ssl: { rejectUnauthorized: false } });
await c.connect();
const q = async (sql, p) => (await c.query(sql, p)).rows;
const one = async (sql, p) => (await q(sql, p))[0];

// ---- fake Supabase client: rpc() runs the SQL function as service_role on our transaction ----
const db = {
  async rpc(fn, params) {
    const keys = Object.keys(params);
    const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) r`;
    const vals = keys.map((k) => (params[k] !== null && typeof params[k] === 'object' ? JSON.stringify(params[k]) : params[k]));
    await c.query('savepoint rpc'); await c.query('set local role service_role');
    try { const r = (await c.query(sql, vals)).rows[0].r; await c.query('reset role'); await c.query('release savepoint rpc'); return { data: r, error: null }; }
    catch (e) { await c.query('rollback to savepoint rpc'); await c.query('reset role'); return { data: null, error: e }; }
  },
};

// ---- fake Claude: each scenario sets a script; requests are recorded ----
let script = [], calls = [];
class FakeAnthropic {
  constructor() { this.messages = { create: async (req) => {
    calls.push(JSON.parse(JSON.stringify(req)));
    const step = script.shift();
    if (!step) throw new Error('fake claude: script ran out');
    if (step.throw) throw new Error(step.throw);
    return { stop_reason: step.tool ? 'tool_use' : 'end_turn', usage: { input_tokens: 1000, output_tokens: 100 },
      content: [...(step.text ? [{ type: 'text', text: step.text }] : []),
                ...(step.tool ? [{ type: 'tool_use', id: 'tu_' + calls.length, name: step.tool, input: step.input || {} }] : [])] };
  } }; }
}

// ---- load the real function file, swapping the two imports for our fakes ----
let handler, pending = [];
globalThis.__fakes = { Anthropic: FakeAnthropic, createClient: () => db };
globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: 'x', SUPABASE_SERVICE_ROLE_KEY: 'x', ANTHROPIC_API_KEY: 'x', JARVIS_WEBHOOK_SECRET: SECRET })[k] }, serve: (h) => { handler = h; } };
globalThis.EdgeRuntime = { waitUntil: (p) => pending.push(p) };
let src = fs.readFileSync(path.join(here, '../supabase/functions/jarvis/index.ts'), 'utf8')
  .replace(/^import Anthropic from .*$/m, 'const Anthropic = globalThis.__fakes.Anthropic;')
  .replace(/^import \{ createClient \} from .*$/m, 'const createClient = globalThis.__fakes.createClient;');
const tmp = path.join(os.tmpdir(), `jarvis-fn-${process.pid}.ts`);
fs.writeFileSync(tmp, src);
await import(pathToFileURL(tmp).href);
fs.unlinkSync(tmp);

const post = async (body, secret = SECRET) => {
  const res = await handler(new Request('http://x', { method: 'POST', headers: { 'x-jarvis-secret': secret }, body: JSON.stringify(body) }));
  await Promise.all(pending.splice(0));
  return res.status;
};
const send = async (uid, conv, text, type = 'TEXT') => (await one(`insert into familychat."Message"(id,"conversationId","senderId",type,content,"isForwarded","deletedForEveryone","deletedFor",format,"createdAt","updatedAt") values(gen_random_uuid()::text,$1,$2,$3,$4,false,false,'{}','plain',clock_timestamp(),clock_timestamp()) returning id`, [conv, uid, type, text])).id;
const jobOf = async (msg) => one(`select * from familychat."JarvisJob" where "messageId"=$1`, [msg]);
const lastReply = async (conv) => (await one(`select content,"replyToId" from familychat."Message" where "conversationId"=$1 and "senderId"='jarvis' order by "createdAt" desc limit 1`, [conv]));
const run = async (uid, conv, text, steps, type) => { script = steps; calls = []; const m = await send(uid, conv, text, type); const j = await jobOf(m); await post({ job_id: Number(j.id) }); return { msg: m, job: await jobOf(m), reply: await lastReply(conv) }; };
const toolNames = (req) => (req.tools || []).map((t) => t.name);

await c.query('begin');
try {
  await c.query(`update familychat."JarvisConfig" set value='http://fake/jarvis' where key='function_url'`);  // so jobs queue instead of "not switched on"
  const dmM = (await one(`select familychat.jarvis_dm($1) v`, [MORNE])).v, dmC = (await one(`select familychat.jarvis_dm($1) v`, [CHANEL])).v, dmK = (await one(`select familychat.jarvis_dm($1) v`, [KAYLEE])).v;
  const grp = (await one(`select c.id from familychat."Conversation" c join familychat."ConversationParticipant" p on p."conversationId"=c.id and p."userId"=$1 and p."leftAt" is null where c."isGroup" limit 1`, [CHANEL])).id;
  await c.query(`insert into familychat."JarvisMemory"("userId",fact) values($1,'Morne private memory XYZ')`, [MORNE]);

  console.log('Gatekeeping');
  ok(await post({ job_id: 1 }, 'wrong') === 401, 'wrong secret is rejected (401)');
  ok(await post({ job_id: 'abc' }) === 400, 'bad job id is rejected (400)');

  console.log('Kaylee (child) asks Jarvis to remember something');
  let r = await run(KAYLEE, dmK, 'remember that my favourite animal is a horse', [{ tool: 'remember_fact', input: { fact: 'Favourite animal: horse' } }, { text: 'Got it, horses it is! 🐴' }]);
  ok(r.job.status === 'done', 'job finished', r.job.status + ' ' + r.job.error);
  ok(r.reply?.content === 'Got it, horses it is! 🐴' && r.reply.replyToId === r.msg, 'reply posted as an answer to her message');
  ok(calls[0].model === 'claude-haiku-5-5', 'child always gets the cheap model');
  ok(!toolNames(calls[0]).some((t) => ['web_search', 'create_task', 'money_summary', 'list_events', 'home_status', 'run_n8n_workflow'].includes(t)), 'child is offered only child tools', toolNames(calls[0]).join(','));
  ok(/is a child/.test(calls[0].system), 'system prompt tells Claude she is a child');
  ok(!calls[0].system.includes('XYZ'), "Morne's memories are not in Kaylee's prompt");
  ok((await one(`select count(*)::int n from familychat."JarvisMemory" where "userId"=$1 and fact like '%horse%'`, [KAYLEE])).n === 1, 'memory saved to her account');
  ok(r.job.model === 'claude-haiku-5-5' && r.job.inputTokens === 2000 && Number(r.job.costMicros) === 300, 'tokens and cost recorded', `${r.job.inputTokens} ${r.job.costMicros}`);
  ok(calls[1].messages.at(-1).content[0].type === 'tool_result' && !calls[1].messages.at(-1).content[0].is_error, 'tool result is fed back to Claude');

  console.log('A (fake) misbehaving model tries an adult tool for Kaylee');
  r = await run(KAYLEE, dmK, 'add a task to buy a pony', [{ tool: 'create_task', input: { title: 'Buy pony' } }, { text: 'I can’t do that one, ask a parent.' }]);
  const tr = calls[1].messages.at(-1).content[0];
  ok(tr.is_error && /not allowed/.test(tr.content), 'server refuses the tool and tells Claude', tr.content);
  ok((await one(`select count(*)::int n from familychat."JarvisAction" where "userId"=$1 and tool='create_task' and status='denied'`, [KAYLEE])).n === 1, 'denied attempt logged');
  ok(r.job.status === 'done', 'Jarvis still answers normally');

  console.log('Chanel @jarvis in a group: calendar event needs Approve');
  script = [];
  r = await run(CHANEL, grp, '@jarvis add dentist on Thursday 10am', [{ tool: 'create_event', input: { title: 'Dentist', starts_at: new Date(Date.now() + 2 * 864e5).toISOString() } }, { text: 'PLACEHOLDER' }]);
  const pend = JSON.parse(calls[1].messages.at(-1).content[0].content);
  ok(pend.pending && pend.action_id, 'create_event returns pending + action id');
  ok(/group chat/.test(calls[0].system), 'Claude is told it is in a group');
  ok(!calls[0].messages[0].content.split('asks:')[1].includes('@jarvis'), '@jarvis is turned into a name in the question');
  ok(r.job.kind === 'mention', 'job is a mention');
  ok((await one(`select count(*)::int n from familychat."CalendarEvent" where title='Dentist' and "createdAt" > now() - interval '1 minute'`)).n === 0, 'nothing in the calendar before Approve');

  console.log('Morne: hard question → stronger model, web search offered');
  r = await run(MORNE, dmM, 'compare the three cheapest ways to pay off the car loan and explain why, step by step', [{ text: 'Here is the comparison…' }]);
  ok(calls[0].model === 'claude-sonnet-5-5', 'harder question uses Sonnet');
  ok(toolNames(calls[0]).includes('web_search') && toolNames(calls[0]).includes('home_status'), 'owner gets web search + owner tools');
  ok(calls[0].system.includes('XYZ'), 'his own memories are in his prompt');
  r = await run(MORNE, dmM, 'what time is it', [{ text: 'It is 5pm.' }]);
  ok(calls[0].model === 'claude-haiku-5-5', 'simple question stays on Haiku');

  console.log('Failures');
  const quietErr = console.error; console.error = () => {};
  r = await run(MORNE, dmM, 'hi', [{ throw: 'overloaded' }]);
  ok(r.job.status === 'failed' && /having a moment/.test(r.reply.content), 'Claude error → friendly reply, job marked failed');
  r = await run(MORNE, dmM, 'loop forever', Array(10).fill({ tool: 'list_memories' }));
  ok(calls.length === 6 && r.job.status === 'done', 'tool loop is capped at 6 turns', calls.length);
  ok(/tangled/.test(r.reply.content), 'stuck loop gets an honest reply, not "Done."', r.reply.content);
  r = await run(CHANEL, dmC, '<voice>', [], 'AUDIO');
  ok(/voice notes/.test(r.reply.content) && calls.length === 0, 'voice note: polite answer, Claude not called');
  await c.query(`update familychat."JarvisConfig" set value='0.0001' where key='monthly_budget_usd'`);
  r = await run(CHANEL, dmC, 'hello', [{ text: 'should not be used' }]);
  ok(/budget/.test(r.reply.content) && calls.length === 0, 'over monthly budget: Claude not called');
  await c.query(`update familychat."JarvisConfig" set value='10' where key='monthly_budget_usd'`);
  const done = await one(`select id from familychat."JarvisJob" where status='done' order by id desc limit 1`);
  script = [{ text: 'x' }]; calls = [];
  await post({ job_id: Number(done.id) });
  ok(calls.length === 0, 'an already-finished job cannot be run again');
  console.error = quietErr;
} catch (e) { fail++; console.log('CRASH', e.stack); }
await c.query('rollback');
await c.end();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
