const fs = require('fs'); const { Client } = require('pg');
const c = new Client({ connectionString: process.env.FC_DB_URL, ssl: { rejectUnauthorized: false } });
(async () => { await c.connect(); await c.query('set search_path to familychat, public');await c.query(fs.readFileSync('../finance2.sql', 'utf8')); console.log('finance2.sql applied'); await c.end(); })().catch((e) => { console.error(e.message); process.exit(1); });
