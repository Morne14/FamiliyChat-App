// Read error reports from the app: node errors.js [days=7] [full <id>]
// Grouped by fingerprint so one bug is one line. Uses the service connection (clients cannot read this table).
const {Client}=require('pg');
(async()=>{const c=new Client({connectionString:(process.env.FC_DB_URL||process.env.DIRECT_URL).split('?')[0],ssl:{rejectUnauthorized:false}});await c.connect();
if(process.argv[2]==='full'){const r=await c.query('select * from familychat."ErrorReport" where id=$1',[process.argv[3]]);console.log(JSON.stringify(r.rows[0],null,1));}
else{const d=parseInt(process.argv[2]||'7',10);
const r=await c.query(`select fingerprint,count(*) n,count(distinct "userId") people,max("createdAt") last,max(id) id,(array_agg(left(message,110) order by id desc))[1] msg,(array_agg(screen order by id desc))[1] screen,bool_or(not auto) has_manual,min(status) status from familychat."ErrorReport" where "createdAt">now()-($1||' days')::interval and status<>'ignored' group by fingerprint order by max("createdAt") desc limit 40`,[d]);
console.log(r.rows.length?'':'No error reports in the last '+d+' days.');for(const x of r.rows)console.log(`#${x.id} x${x.n} (${x.people} people) ${x.last.toISOString().slice(0,16)} [${x.screen||'?'}]${x.has_manual?' (person added a note)':''} ${x.msg}`)}
await c.end()})()
