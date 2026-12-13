// Audit: developer error alerts. Rolled back; never leaves messages behind.
const {Client}=require('pg');let ok=0,bad=0;const t=(n,c)=>{c?ok++:(bad++,console.log('FAIL',n))};
const ME='3a7b2485-b513-45ff-ab5f-e2569df4ddfd',Z='e17db99b-4fec-486f-9a26-36d0da22f08e',K='ffd181c6-c4be-442e-87bb-4cb3eb03d049';
(async()=>{const c=new Client({connectionString:(process.env.FC_DB_URL||process.env.DIRECT_URL).split('?')[0],ssl:{rejectUnauthorized:false}});await c.connect();
await c.query('begin');
const one=async(q,p)=>(await c.query(q,p)).rows[0];
const last=async()=>(await one(`select m.content from familychat."Message" m join familychat."ConversationParticipant" a on a."conversationId"=m."conversationId" and a."userId"=$1 join familychat."ConversationParticipant" j on j."conversationId"=m."conversationId" and j."userId"='jarvis' where m."senderId"='jarvis' order by m."createdAt" desc limit 1`,[ME]))?.content;
const ins=(u,msg,auto=true,kind='error')=>c.query(`insert into familychat."ErrorReport"("userId",message,screen,fingerprint,auto,kind) values($1,$2,'Money',md5($2),$3,$4)`,[u,msg,auto,kind]);
t('nothing new -> no alert',(await one('select familychat.jarvis_error_alerts() n')).n===0);
await ins(K,'Alert test boom',true,'fatal');await ins(K,'Alert test boom',true,'fatal');await ins(Z,'zz noise');
t('one alert sent',(await one('select familychat.jarvis_error_alerts() n')).n===1);
const m=await last();
t('says 2 reports, 1 person (zz ignored)',/2 new error reports from 1 person/.test(m));
t('groups the repeat and flags fatal',/💥 Alert test boom · Money · ×2/.test(m));
t('second run is silent',(await one('select familychat.jarvis_error_alerts() n')).n===0);
let blocked=false;try{await c.query('savepoint s');await c.query('set local role authenticated');await c.query('select familychat.jarvis_error_alerts()')}catch(e){blocked=true}
t('clients cannot run it',blocked);
await c.query('rollback');await c.end();console.log(ok+' passed, '+bad+' failed')})()
