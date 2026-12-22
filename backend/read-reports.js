// Developer tool: list the latest "Report a problem" reports and save their screenshots as image files.
// Usage (from backend/):  set -a && . ./.env && set +a && node read-reports.js [count=5] [outDir=./report-shots]
// Reads with the service connection only (the app cannot read these tables). Screenshots are opened only when the owner asks.
const { Client } = require('pg');
const fs = require('fs');
const path = require('path');
(async () => {
  const n = Math.min(parseInt(process.argv[2] || '5', 10) || 5, 20);
  const out = process.argv[3] || path.join(__dirname, 'report-shots');
  const c = new Client({ connectionString: process.env.DIRECT_URL.split('?')[0], ssl: { rejectUnauthorized: false } });
  await c.connect();
  const rs = await c.query(`select r.id, to_char(r."createdAt",'YYYY-MM-DD HH24:MI') t, r.screen, r."appVersion", r."updateId", r.note, r.device, r.log, r.status,
      (select count(*) from familychat."ErrorShot" s where s."reportId" = r.id) shots
    from familychat."ErrorReport" r where r.kind = 'manual' and r.auto = false order by r.id desc limit $1`, [n]);
  fs.mkdirSync(out, { recursive: true });
  for (const r of rs.rows) {
    console.log(`#${r.id} ${r.t} screen=${r.screen} version=${r.appVersion} update=${(r.updateId || '').slice(0, 8)} status=${r.status} shots=${r.shots}`);
    console.log('  note:', r.note || '(none)');
    if (r.log && r.log.length) console.log('  last log lines:', r.log.slice(-5).join(' | ').slice(0, 600));
    const ss = await c.query(`select id, mime, data from familychat."ErrorShot" where "reportId" = $1 order by id`, [r.id]);
    for (const s of ss.rows) {
      const f = path.join(out, `report-${r.id}-shot-${s.id}.${s.mime === 'image/png' ? 'png' : 'jpg'}`);
      fs.writeFileSync(f, Buffer.from(s.data, 'base64'));
      console.log('  screenshot saved:', f);
    }
  }
  await c.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
