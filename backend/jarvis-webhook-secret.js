// Prints Jarvis's webhook secret from the database (no newline), for:  npx supabase secrets set JARVIS_WEBHOOK_SECRET=<this>
// Needs DIRECT_URL from backend/.env. Never paste the output into chat.
require('fs').readFileSync(__dirname + '/.env', 'utf8').split(/\r?\n/).forEach((l) => {
  const m = l.match(/^([A-Z_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '');
});
const { Client } = require('pg');
(async () => {
  const c = new Client({ connectionString: process.env.DIRECT_URL.split('?')[0], ssl: { rejectUnauthorized: false } });
  await c.connect();
  process.stdout.write((await c.query(`select value from familychat."JarvisConfig" where key='webhook_secret'`)).rows[0].value);
  await c.end();
})();
