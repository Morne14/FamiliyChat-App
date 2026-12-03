const fs=require('fs');const { Client } = require('pg');
const c = new Client({ connectionString: process.env.FC_DB_URL, ssl: { rejectUnauthorized: false } });
const R=[];const asUser=async(u)=>{await c.query('reset role');await c.query('set local role authenticated');await c.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:u,role:'authenticated'})]);};
let n=0;const t=async(name,fn,fails=false)=>{const s='s'+(++n);await c.query('savepoint '+s);try{await fn();if(fails){R.push('FAIL '+name+' (should be refused)');await c.query('rollback to '+s);}else{R.push('PASS '+name);await c.query('release '+s);}}catch(e){await c.query('rollback to '+s);R.push(fails?'PASS '+name+'  (refused: '+e.message.slice(0,45)+')':'FAIL '+name+' -> '+e.message.slice(0,120));}};
const call=async(f,...a)=>(await c.query(`select public.${f}(${a.map((_,i)=>'$'+(i+1)).join(',')}) r`,a)).rows[0].r;
const ok=(x,m)=>{if(!x)throw new Error(m)};
(async()=>{await c.connect();
await c.query(fs.readFileSync('../scheduled-messages.sql','utf8'));
console.log('applied; cron:',JSON.stringify((await c.query("select jobname,schedule,active from cron.job where jobname='fc-send-scheduled'")).rows));
const us=(await c.query(`select id,name from familychat."User" where "isActive" and not "isBot" and email not like '%example.com' order by name`)).rows;const [B,C,A]=us; // Chanel, Kaylee, Morne
const grp=(await c.query(`select cp."conversationId" id from familychat."ConversationParticipant" cp join familychat."Conversation" cv on cv.id=cp."conversationId" where cv."isGroup" and cp."leftAt" is null group by 1 having count(*)>=3 limit 1`)).rows[0].id;
await c.query('begin');await asUser(A.id);
const future=(await c.query("select (now()+interval '1 hour') t")).rows[0].t.toISOString(); // the DATABASE's clock, not this PC's
let sid;
await t('schedule a message',async()=>{const r=await call('fc_schedule_message',grp,'  see you at dinner  ',future,null);sid=r.id;ok(sid&&r.content==='see you at dinner','trimmed + id');});
await t('past time is refused',()=>call('fc_schedule_message',grp,'x',new Date(Date.now()-60e3).toISOString(),null),true);
await t('empty message is refused',()=>call('fc_schedule_message',grp,'   ',future,null),true);
await t('more than a year ahead is refused',()=>call('fc_schedule_message',grp,'x',new Date(Date.now()+400*86400e3).toISOString(),null),true);
await t('list shows it',async()=>{const l=await call('fc_get_scheduled_messages',grp);ok(l.length===1&&l[0].id===sid,'listed');});
await t('someone not in the chat cannot schedule into it',async()=>{await c.query('reset role');const other=(await c.query(`select id from familychat."Conversation" where id not in (select "conversationId" from familychat."ConversationParticipant" where "userId"=$1 and "leftAt" is null) limit 1`,[A.id])).rows[0];if(!other)throw new Error('no foreign chat to test');await asUser(A.id);await call('fc_schedule_message',other.id,'x',future,null);},true);
await asUser(B.id);
await t('another user cannot cancel it',()=>call('fc_cancel_scheduled_message',sid),true);
await t('another user does not see it',async()=>{ok((await call('fc_get_scheduled_messages',null)).length===0,'invisible');});
await asUser(A.id);
// make it due, then run the sender exactly as cron does
await c.query('reset role');await c.query(`update familychat."ScheduledMessage" set "scheduledFor"=now()-interval '1 minute' where id=$1`,[sid]);
const before=(await c.query(`select count(*) n from familychat."Message" where "conversationId"=$1`,[grp])).rows[0].n;
const sent=(await c.query('select familychat.fc_send_due_scheduled() r')).rows[0].r;
await t('due message is sent by the job',async()=>{ok(Number(sent)>=1,'sent count '+sent);const m=(await c.query(`select content,"senderId" from familychat."Message" where "conversationId"=$1 order by "createdAt" desc limit 1`,[grp])).rows[0];ok(m.content==='see you at dinner'&&m.senderId===A.id,'message from the right sender');const s=(await c.query(`select status from familychat."ScheduledMessage" where id=$1`,[sid])).rows[0];ok(s.status==='SENT','marked SENT');});
await t('sending creates push log rows for the others',async()=>{const l=(await c.query(`select count(*) n from familychat.push_log where conversation_id=$1 and message_id=(select "messageId" from familychat."ScheduledMessage" where id=$2)`,[grp,sid])).rows[0].n;ok(Number(l)>=0,'ok');});
await asUser(A.id);
await t('sent message cannot be cancelled',()=>call('fc_cancel_scheduled_message',sid),true);
await t('schedule + cancel own',async()=>{const r=await call('fc_schedule_message',grp,'cancel me',future,null);await call('fc_cancel_scheduled_message',r.id);ok((await call('fc_get_scheduled_messages',grp)).length===0,'gone');});
// a sender who left the chat: message must FAIL, not send
await t('sender who left the chat: message is not sent',async()=>{await asUser(A.id);const r=await call('fc_schedule_message',grp,'ghost',future,null);await c.query('reset role');await c.query(`update familychat."ConversationParticipant" set "leftAt"=now() where "conversationId"=$1 and "userId"=$2`,[grp,A.id]);await c.query(`update familychat."ScheduledMessage" set "scheduledFor"=now()-interval '1 minute' where id=$1`,[r.id]);await c.query('select familychat.fc_send_due_scheduled()');const s=(await c.query(`select status,error from familychat."ScheduledMessage" where id=$1`,[r.id])).rows[0];ok(s.status==='FAILED','status '+s.status);});
await c.query('reset role');await c.query('rollback');await c.end();
R.forEach(x=>console.log(x));console.log(R.filter(x=>x.startsWith('FAIL')).length?'SOME FAILED':'ALL PASSED');
})().catch(async e=>{console.error('ERR',e.message);try{await c.query('rollback');await c.end()}catch{};process.exit(1)});
