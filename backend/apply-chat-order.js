const fs = require('fs'); const { Client } = require('pg');
const c = new Client({ connectionString: process.env.FC_DB_URL, ssl: { rejectUnauthorized: false } });
(async () => { await c.connect(); await c.query(fs.readFileSync('../chat-order.sql', 'utf8')); console.log('chat-order.sql applied'); await c.end(); })().catch((e) => { console.error(e.message); process.exit(1); });
