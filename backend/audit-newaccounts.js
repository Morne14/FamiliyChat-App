// Audit: limits for unapproved accounts (pre-request gate, sign-up throttle). Rolled back.
const {Client}=require('pg');let ok=0,bad=0;const t=(n,c)=>{c?ok++:(bad++,console.log('FAIL',n))};
const Z='e17db99b-4fec-486f-9a26-36d0da22f08e',ME='3a7b2485-b513-45ff-ab5f-e2569df4ddfd';
(async()=>{const c=new Client({connectionString:(process.env.FC_DB_URL||process.env.DIRECT_URL).split('?')[0],ssl:{rejectUnauthorized:false}});await c.connect();
await c.query('begin');
const call=async(uid,path)=>{await c.query('savepoint s');try{await c.query('reset role');await c.query('set local role authenticated');await c.query("select set_config('request.jwt.claim.sub',$1,true)",[uid]);await c.query("select set_config('request.path',$1,true)",[path]);await c.query('select public.fc_pre_request()');await c.query('rollback to savepoint s');return 'ok'}catch(e){await c.query('rollback to savepoint s');return e.message}};
await c.query('reset role');await c.query('update familychat."User" set "isActive"=false where id=$1',[Z]);
t('unapproved blocked from a normal call',/waiting for approval/.test(await call(Z,'/rpc/fc_meal_week')));
t('unapproved blocked from home',/waiting for approval/.test(await call(Z,'/rpc/fc_home_command')));
t('unapproved may check own status',await call(Z,'/rpc/fc_get_me')==='ok');
t('unapproved may update profile',await call(Z,'/rpc/fc_update_profile')==='ok');
t('unapproved may report an error',await call(Z,'/rpc/fc_report_error')==='ok');
t('non-rpc paths untouched (wallet tables)',await call(Z,'/holdings')==='ok');
t('approved user passes',await call(ME,'/rpc/fc_meal_week')==='ok');
t('anonymous passes the gate (other checks apply)',await (async()=>{await c.query('savepoint a');try{await c.query('reset role');await c.query('set local role anon');await c.query("select set_config('request.path','/rpc/fc_meal_week',true)");await c.query('select public.fc_pre_request()');await c.query('rollback to savepoint a');return true}catch(e){await c.query('rollback to savepoint a');return false}})());
await c.query('reset role');
// sign-up throttle: pretend 20 sign-ups already happened this hour
const n=(await c.query("select count(*) n from auth.users where created_at>now()-interval '1 hour'")).rows[0].n;
await c.query("insert into auth.users(id,instance_id,aud,role,email,created_at) select gen_random_uuid(),'00000000-0000-0000-0000-000000000000','authenticated','authenticated','zz-throttle-'||g||'@example.invalid',now() from generate_series(1,$1) g",[Math.max(0,20-parseInt(n))]).catch(e=>console.log('seed',e.message.slice(0,80)));
let blocked=false;await c.query('savepoint b');try{await c.query("insert into auth.users(id,instance_id,aud,role,email,created_at) values(gen_random_uuid(),'00000000-0000-0000-0000-000000000000','authenticated','authenticated','zz-over@example.invalid',now())")}catch(e){blocked=/Too many sign-ups/.test(e.message)}
t('21st sign-up in an hour is refused',blocked);
await c.query('rollback');await c.end();console.log(ok+' passed, '+bad+' failed')})()
