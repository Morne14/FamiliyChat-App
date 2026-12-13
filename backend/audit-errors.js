// Audit: error reporting RPC. Runs in a rolled-back transaction as the throwaway zz user.
const {Client}=require('pg');const Z='e17db99b-4fec-486f-9a26-36d0da22f08e';let ok=0,bad=0;
const t=(n,c)=>{c?ok++:(bad++,console.log('FAIL',n))};
(async()=>{const c=new Client({connectionString:(process.env.FC_DB_URL||process.env.DIRECT_URL).split('?')[0],ssl:{rejectUnauthorized:false}});await c.connect();
await c.query('begin');
const as=async(u)=>{await c.query('reset role');if(u){await c.query('set local role authenticated');await c.query("select set_config('request.jwt.claim.sub',$1,true)",[u]);await c.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:u,role:'authenticated'})])}};
const q=async(p)=>(await c.query('select public.fc_report_error($1::jsonb) r',[JSON.stringify(p)])).rows[0].r;
await as(Z);
t('stores',(await q({message:'Test boom 42',stack:'at x',screen:'Money',log:['a','b'],device:{os:'android'}})).ok===true);
t('same error dedupes',(await q({message:'Test boom 99',screen:'Money'})).skipped==='duplicate');
t('manual not deduped',!(await q({message:'Test boom 99',screen:'Money',auto:false,note:'tapped save'})).skipped);
let n=0;for(let i=0;i<40;i++){const r=await q({message:'unique-'+'x'.repeat(i)+'q'+String.fromCharCode(97+i%26)+i,screen:'S'+i});if(r.skipped==='rate limit')n++}
t('rate limit kicks in',n>0);
let blocked=false;try{await c.query('savepoint a');await c.query('select * from familychat."ErrorReport"')}catch(e){blocked=true;await c.query('rollback to savepoint a')}
t('clients cannot read table',blocked);
await as(null);await c.query('select set_config($1,$2,true)',['request.jwt.claim.sub','']);
let anon=false;try{await c.query('savepoint b');await c.query('set local role anon');await c.query('select public.fc_report_error($1::jsonb)',['{}'])}catch(e){anon=true}
t('anon cannot report',anon);
await c.query('rollback');await c.end();console.log(ok+' passed, '+bad+' failed')})()
