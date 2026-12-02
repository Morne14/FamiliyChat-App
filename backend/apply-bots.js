const fs = require('fs');
const { Client } = require('pg');
const c = new Client({ connectionString: process.env.FC_DB_URL, ssl: { rejectUnauthorized: false } });
const patches = [];
const getDef = async (schema, name) => (await c.query("select pg_get_functiondef(p.oid) d from pg_proc p where p.pronamespace=$1::regnamespace and p.proname=$2", [schema, name])).rows[0].d;
const patch = async (schema, name, pairs) => {
  let d = await getDef(schema, name);
  if (d.includes('isBot') || d.includes('fc_strip_html') || d.includes('m.format')) { console.log('already patched:', name); return; }
  for (const [re, rep] of pairs) { if (!re.test(d)) throw new Error(name + ': pattern not found ' + re); d = d.replace(re, rep); }
  await c.query(d); patches.push(d + ';\n'); console.log('patched:', name);
};
(async () => {
  await c.connect();
  await c.query('begin');
  await c.query(fs.readFileSync('../bots.sql', 'utf8'));
  console.log('bots.sql applied');
  await patch('public', 'fc_search_users', [[/AND u\."isActive" = true/, 'AND u."isActive" = true AND u."isBot" = false']]);
  await patch('public', 'fc_admin_list_users', [[/FROM "User" u\s*\n(\s*)\), '\[\]'::jsonb\)/, 'FROM "User" u WHERE NOT u."isBot"\n$1), \'[]\'::jsonb)']]);
  await patch('public', 'fc_get_conversation', [[/'isActive', u\."isActive"/, `'isActive', u."isActive", 'isBot', u."isBot"`]]);
  await patch('public', 'fc_get_conversations', [[/'isActive', u\."isActive"/, `'isActive', u."isActive", 'isBot', u."isBot"`]]);
  await patch('public', 'fc_get_messages', [
    [/'isForwarded', m\."isForwarded",/, `'isForwarded', m."isForwarded", 'format', m.format,`],
    [/'sender', jsonb_build_object\('id', s\.id, 'name', s\.name,/, `'sender', jsonb_build_object('id', s.id, 'name', s.name, 'isBot', s."isBot",`],
  ]);
  await patch('familychat', 'send_push_notification', [[/WHEN 'TEXT'\s+THEN COALESCE\(LEFT\(NEW\.content, 120\), 'New message'\)/,
    `WHEN 'TEXT'  THEN COALESCE(LEFT(CASE WHEN NEW.format = 'html' THEN familychat.fc_strip_html(NEW.content) ELSE NEW.content END, 120), 'New message')`]]);
  fs.writeFileSync('../bots-patches.sql', '-- Patched versions of existing functions (generated when bots.sql was applied; for the record)\n' + patches.join('\n'));
  await c.query('commit');
  console.log('committed');
  await c.end();
})().catch(async (e) => { console.error('FAILED, rolled back:', e.message); try { await c.query('rollback'); await c.end(); } catch {} process.exit(1); });
