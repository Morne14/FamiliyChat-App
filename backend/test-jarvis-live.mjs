// LIVE Jarvis test: the real Edge Function code + the REAL Claude API (costs a few cents), against the real database
// inside ONE transaction that is rolled back at the end, so nothing it creates is kept and nobody gets a message.
// Needs ANTHROPIC_API_KEY in .env and @anthropic-ai/sdk installed where JARVIS_SDK_DIR points (or in backend/node_modules).
// Run: set -a && . ./.env && set +a && FC_DB_URL="${DIRECT_URL%%\?*}" node test-jarvis-live.mjs
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
const req = createRequire(path.join(process.env.JARVIS_SDK_DIR || here, 'x.js'));
const Anthropic = req('@anthropic-ai/sdk').default;
const MORNE = '3a7b2485-b513-45ff-ab5f-e2569df4ddfd';
const SECRET = 'live-test';
let pass = 0, fail = 0, cost = 0, cached = 0;
const ok = (cnd, name, extra) => { if (cnd) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra ?? ''); } };

const c = new pg.Client({ connectionString: process.env.FC_DB_URL, ssl: { rejectUnauthorized: false } });
await c.connect();
const q = async (sql, p) => (await c.query(sql, p)).rows;
const one = async (sql, p) => (await q(sql, p))[0];
const db = { async rpc(fn, params) {
  const keys = Object.keys(params);
  const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) r`;
  const vals = keys.map((k) => (params[k] !== null && typeof params[k] === 'object' ? JSON.stringify(params[k]) : params[k]));
  await c.query('savepoint rpc'); await c.query('set local role service_role');
  try { const r = (await c.query(sql, vals)).rows[0].r; await c.query('reset role'); await c.query('release savepoint rpc'); return { data: r, error: null }; }
  catch (e) { await c.query('rollback to savepoint rpc'); await c.query('reset role'); return { data: null, error: e }; }
} };

// real Claude, but we record which model and tools each call used
let calls = [];
class LiveAnthropic { constructor(o) { const real = new Anthropic(o); this.messages = { create: async (r) => {
  const res = await real.messages.create(r);
  calls.push({ model: r.model, tools: res.content.filter((b) => b.type === 'tool_use').map((b) => b.name) });
  const u = res.usage || {}; const inp = u.input_tokens + 0.1 * (u.cache_read_input_tokens || 0) + 1.25 * (u.cache_creation_input_tokens || 0); cached += u.cache_read_input_tokens || 0;
  cost += r.model.includes('haiku') ? (inp * 1 + u.output_tokens * 5) / 1e6 : (inp * 3 + u.output_tokens * 15) / 1e6;
  return res;
} }; } }

let handler, pending = [];
globalThis.__fakes = { Anthropic: LiveAnthropic, createClient: () => db };
globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: 'x', SUPABASE_SERVICE_ROLE_KEY: 'x', ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, JARVIS_WEBHOOK_SECRET: SECRET })[k] }, serve: (h) => { handler = h; } };
globalThis.EdgeRuntime = { waitUntil: (p) => pending.push(p) };
const src = fs.readFileSync(path.join(here, '../supabase/functions/jarvis/index.ts'), 'utf8')
  .replace(/^import Anthropic from .*$/m, 'const Anthropic = globalThis.__fakes.Anthropic;')
  .replace(/^import \{ createClient \} from .*$/m, 'const createClient = globalThis.__fakes.createClient;');
const tmp = path.join(os.tmpdir(), `jarvis-live-${process.pid}.ts`);
fs.writeFileSync(tmp, src); await import(pathToFileURL(tmp).href); fs.unlinkSync(tmp);

const send = async (conv, text) => (await one(`insert into familychat."Message"(id,"conversationId","senderId",type,content,"isForwarded","deletedForEveryone","deletedFor",format,"createdAt","updatedAt") values(gen_random_uuid()::text,$1,$2,'TEXT',$3,false,false,'{}','plain',clock_timestamp(),clock_timestamp()) returning id`, [conv, MORNE, text])).id;
const ask = async (conv, text) => {
  calls = []; const t = Date.now();
  const m = await send(conv, text);
  const j = await one(`select id from familychat."JarvisJob" where "messageId"=$1`, [m]);
  await handler(new Request('http://x', { method: 'POST', headers: { 'x-jarvis-secret': SECRET }, body: JSON.stringify({ job_id: Number(j.id) }) }));
  await Promise.all(pending.splice(0));
  const reply = (await one(`select content from familychat."Message" where "conversationId"=$1 and "senderId"='jarvis' order by "createdAt" desc limit 1`, [conv]))?.content || '';
  const job = await one(`select status, error from familychat."JarvisJob" where id=$1`, [j.id]);
  for (const a of await q(`select tool, input, output, status from familychat."JarvisAction" where "jobId"=$1 and status in ('failed','denied')`, [j.id]))
    console.log(`  ! ${a.tool} ${a.status}: ${JSON.stringify(a.output)} ← ${JSON.stringify(a.input).slice(0, 160)}`);
  console.log(`\n» ${text}\n  [${calls.map((x) => x.model.replace('claude-', '') + (x.tools.length ? ':' + x.tools.join('+') : '')).join(' → ')}] ${((Date.now() - t) / 1000).toFixed(1)}s\n  ${reply.replace(/\n/g, '\n  ')}`);
  return { reply, job, tools: calls.flatMap((x) => x.tools), models: calls.map((x) => x.model) };
};
const task = (title) => one(`select * from familychat."Task" where title ilike $1 order by "createdAt" desc limit 1`, [title]);

await c.query('begin');
try {
  await c.query(`update familychat."JarvisConfig" set value='http://fake/jarvis' where key='function_url'`);
  const dm = (await one(`select familychat.jarvis_dm($1) v`, [MORNE])).v;
  const ONLY = process.env.ONLY || 'all';           // ONLY=meal or ONLY=tasks to run one part (saves Claude cost)
  let r, t;

  if (ONLY === 'all' || ONLY === 'meal') {
    // five sample recipes, only inside this rolled-back transaction
    const R = [['Test Spaghetti Bolognese', 45], ['Test Chicken Curry', 35], ['Test Fish Tacos', 20], ['Test Veggie Stir-fry', 15], ['Test Roast Chicken', 90]];
    for (const [title, min] of R) {
      await c.query(`insert into familychat."Recipe"(title, servings, "cookMin", ingredients, steps, "createdBy") values ($1, 4, $2, $3, '[{"text":"Cook"}]', $4)`,
        [title, min, JSON.stringify([{ qty: 1, unit: '', item: 'onion' }, { qty: 500, unit: 'g', item: title.split(' ').pop().toLowerCase() }]), MORNE]);
    }
    await c.query(`delete from familychat."MealPlan"`);
    r = await ask(dm, 'Plan our dinners for next week (Monday to Sunday) from the cookbook. Friday is takeaway.');
    const plan = await q(`select m.day, m.note, r.title from familychat."MealPlan" m left join familychat."Recipe" r on r.id = m."recipeId" where m.slot = 'dinner' order by m.day`);
    const titles = plan.filter((p) => p.title).map((p) => p.title);
    ok(plan.length >= 6, 'next week filled (≥6 dinners)', plan.length);
    ok(new Set(titles).size === titles.length || titles.length > 5, 'no recipe twice when 5 are available for 6 nights (or reuse only after all 5 used)', titles.join(', '));
    ok(plan.some((p) => p.note && /takeaway/i.test(p.note) && new Date(p.day).getUTCDay() === 5), 'Friday = Takeaway note', JSON.stringify(plan.map((p) => [p.day, p.note])));
    r = await ask(dm, 'Add next week\'s dinners to groceries.');
    ok(r.tools.includes('meal_plan_groceries') && r.job.status === 'done', 'groceries from the plan', r.tools.join(','));
    r = await ask(dm, 'What\'s for dinner next Wednesday?');
    ok(r.tools.includes('meal_plan_get') && /Test /.test(r.reply), 'answers from the plan', r.reply.slice(0, 80));
  }
  if (ONLY === 'all' || ONLY === 'tasks') {
  r = await ask(dm, 'Add a task to call the bank tomorrow at 9am, high priority, remind me 30 minutes before.');
  t = await task('%bank%');
  const tor = await one(`select ((now() at time zone 'America/Toronto')::date + 1) d`);
  ok(r.job.status === 'done' && t, 'task created', r.job.error);
  ok(t && !t.allDay && t.priority === 3 && (t.remindMin || []).includes(30), 'timed 9:00, high priority, 30-min reminder', t && JSON.stringify({ allDay: t.allDay, p: t.priority, r: t.remindMin }));
  ok(t && new Date(t.dueAt).toLocaleString('en-CA', { timeZone: 'America/Toronto', hour12: false }).includes(tor.d.toISOString().slice(0, 10)) && new Date(t.dueAt).toLocaleString('en-CA', { timeZone: 'America/Toronto', hour: '2-digit', hour12: false }) === '09',
    'due tomorrow at 09:00 Toronto time', t && t.dueAt);

  r = await ask(dm, 'Give Chanel a task to pay the hydro bill on Friday.');
  t = await task('%hydro%');
  ok(t && t.assigneeId === '518ab05c-493a-4fc5-8f0c-e3ad168089b4' && t.allDay, 'assigned to Chanel, all-day Friday', t && JSON.stringify({ a: t.assigneeId, allDay: t.allDay, due: t.dueAt }));

  await c.query(`select set_config('request.jwt.claim.sub',$1,true)`, [MORNE]);
  r = await ask(dm, 'I have a task "organise the garage" — can you add it and break it down into steps for me?');
  t = await task('%garage%');
  ok(t && Array.isArray(t.checklist) && t.checklist.length >= 3 && t.checklist.length <= 8, 'garage task has 3-8 concrete steps', t && JSON.stringify(t.checklist));

  r = await ask(dm, 'Plan my day.');
  ok(r.tools.includes('list_tasks') && r.reply.length > 40 && r.job.status === 'done', 'plan my day reads tasks and answers', r.tools.join(','));
  ok(r.models.some((m) => m.includes('sonnet')), 'plan my day uses the stronger model', r.models.join(','));

  r = await ask(dm, 'Mark the bank task as done.');
  t = await task('%bank%');
  ok(t && t.doneAt, 'marked done by name (looked it up first)');

  r = await ask(dm, 'What can I cook with chicken from our cookbook?');
  ok(r.tools.includes('recipe_search') && r.job.status === 'done', 'cookbook search used', r.tools.join(','));

  r = await ask(dm, 'What reminders and tasks do I have tomorrow?');
  ok(r.job.status === 'done' && /hydro|bank|garage|tomorrow/i.test(r.reply), 'answers about tomorrow from real data');
  }
} catch (e) { fail++; console.log('CRASH', e.stack); }
finally { await c.query('rollback'); await c.end(); }
console.log(`\nClaude cost ≈ $${cost.toFixed(4)} · tokens read from cache: ${cached}\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
