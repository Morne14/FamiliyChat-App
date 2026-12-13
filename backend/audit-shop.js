// Audit: weekly shopping agent phase 1. Everything runs in a transaction that is rolled back.
const {Client}=require('pg');let ok=0,bad=0;const t=(n,c)=>{c?ok++:(bad++,console.log('FAIL',n))};
const Z='e17db99b-4fec-486f-9a26-36d0da22f08e';
(async()=>{const c=new Client({connectionString:(process.env.FC_DB_URL||process.env.DIRECT_URL).split('?')[0],ssl:{rejectUnauthorized:false}});await c.connect();
await c.query('begin');
const as=async(uid)=>{await c.query('reset role');await c.query("select set_config('request.jwt.claim.sub',$1,true)",[uid]);await c.query('set local role authenticated')};
const sup=async()=>c.query('reset role');
const q=async(sql,p)=>{const r=await c.query(sql,p);return r.rows[0]&&Object.values(r.rows[0])[0]};
const fails=async(sql,p)=>{await c.query('savepoint f');try{await c.query(sql,p);await c.query('rollback to savepoint f');return null}catch(e){await c.query('rollback to savepoint f');return e.message}};
await sup();await c.query('update familychat."User" set "isActive"=true where id=$1',[Z]);
const lvl=await q("select familychat.jarvis_level($1)",[Z]);
// make zz an adult for the test if needed
if(!['adult','owner'].includes(lvl)){console.log('zz level',lvl);}
// test data: a recipe, two meals, a Groceries task, a staple, a pantry item
const rid=await q(`insert into familychat."Recipe"(title,servings,"createdBy",ingredients) values('ZZ Curry',2,$1,$2) returning id`,[Z,JSON.stringify([{item:'Chicken breast',qty:500,unit:'g'},{item:'Rice',qty:1,unit:'cup'},{item:'Salt'},{item:'Onion',qty:1}])]);
const today=await q("select (now() at time zone 'America/Toronto')::date");
await c.query(`insert into familychat."MealPlan"(day,slot,"recipeId",servings,"createdBy") values($1,'dinner',$2,4,$3)`,[today,rid,Z]);
await c.query(`insert into familychat."MealPlan"(day,slot,"recipeId",servings,"createdBy") values($1::date+1,'dinner',$2,2,$3)`,[today,rid,Z]);
await as(Z);
if(!['adult','owner'].includes(lvl)){t('zz can shop (level)',false)}
await sup();await c.query('delete from familychat."ShopRun"');await as(Z);
await sup();const gl=await q(`select id from familychat."TaskList" where scope='FAMILY' and lower(name)='groceries' limit 1`);
let list=gl; if(!list){list=await q(`insert into familychat."TaskList"("ownerId",scope,name) values($1,'FAMILY','Groceries') returning id`,[Z])}
await c.query(`insert into familychat."Task"("listId","createdBy",title) values($1,$2,'ZZ Dish soap — 1 bottle')`,[list,Z]);
await as(Z);
await c.query(`select public.fc_shop_staple_set('ZZ Milk','2 L','Walmart')`);
await c.query(`select public.fc_shop_pantry_set('Rice',true)`);
let b=(await c.query('select public.fc_shop_build() r')).rows[0].r;
const items=b.run.items, byName=n=>items.find(i=>i.name===n);
t('meal items merged and scaled (500g x (4+2)/2 = 1500)',byName('Chicken breast')&&/^1500/.test(byName('Chicken breast').amount));
t('onion scaled to 3',byName('Onion')&&/^3/.test(byName('Onion').amount));
t('salt left out',!byName('Salt'));
t('pantry item left out',!byName('Rice')&&b.inPantry===1);
t('staple included',byName('ZZ Milk')&&byName('ZZ Milk').source==='staple');
t('open Groceries task included',byName('ZZ Dish soap')&&byName('ZZ Dish soap').source==='list');
t('aisles assigned',byName('Chicken breast').aisle==='Meat & fish'&&byName('Onion').aisle==='Produce');
const run=b.run.id;
// price book and totals
let r=(await c.query(`select public.fc_shop_item($1,$2,$3) r`,[run,byName('Chicken breast').id,JSON.stringify({store:'Walmart',priceCents:1299})])).rows[0].r;
r=(await c.query(`select public.fc_shop_item($1,$2,$3) r`,[run,byName('Chicken breast').id,JSON.stringify({store:'FreshCo',priceCents:1199})])).rows[0].r;
t('best price picked (cheapest store)',r.items.find(i=>i.name==='Chicken breast').priceCents===1199);
t('estimate counts priced items only',r.estCents===1199&&r.unpriced===r.count-1);
t('per-store totals',r.stores.find(s=>s.store==='Walmart').totalCents===1299&&r.stores.find(s=>s.store==='FreshCo').totalCents===1199);
t('price without store refused',/Pick a store/.test(await fails(`select public.fc_shop_item($1,$2,$3)`,[run,byName('Onion').id,JSON.stringify({priceCents:100})])||''));
// manual add, skip, remove
r=(await c.query(`select public.fc_shop_item($1,'',$2) r`,[run,JSON.stringify({name:'ZZ Oat milk',amount:'1'})])).rows[0].r;
t('manual add',r.items.some(i=>i.name==='ZZ Oat milk'&&i.source==='manual'));
r=(await c.query(`select public.fc_shop_item($1,$2,$3) r`,[run,byName('Onion').id,JSON.stringify({skip:true})])).rows[0].r;
t('skip lowers count',r.items.find(i=>i.name==='Onion').skip===true);
r=(await c.query(`select public.fc_shop_item($1,$2,$3) r`,[run,'zz oat milk|',JSON.stringify({remove:true})])).rows[0].r;
t('manual item removed',!r.items.some(i=>i.name==='ZZ Oat milk'));
// rebuild keeps choices
b=(await c.query('select public.fc_shop_build() r')).rows[0].r;
t('rebuild keeps skip and prices',b.run.items.find(i=>i.name==='Onion').skip===true&&b.run.items.find(i=>i.name==='Chicken breast').priceCents===1199);
// budget guard
await c.query(`select public.fc_shop_config_set('{"budgetCents":1000}')`);
t('over budget needs confirm',/OVER_BUDGET/.test(await fails(`select public.fc_shop_approve($1)`,[run])||''));
r=(await c.query(`select public.fc_shop_approve($1,true) r`,[run])).rows[0].r;
t('approve with confirm works',r.status==='approved'&&r.approvedBy);
t('approved list is locked',/reopen/.test(await fails(`select public.fc_shop_item($1,'',$2)`,[run,'{"name":"x"}'])||''));
t('rebuild of approved refused',/already approved/.test(await fails(`select public.fc_shop_build()`)||''));
t('done needs a number',/spent/.test(await fails(`select public.fc_shop_done($1,null)`,[run])||''));
r=(await c.query(`select public.fc_shop_done($1,18734,'Walmart') r`,[run])).rows[0].r;
t('done records spend',r.status==='ordered'&&r.actualCents===18734);
await sup();t('Groceries task ticked',await q(`select "doneAt" is not null from familychat."Task" where title='ZZ Dish soap — 1 bottle'`)===true);
// children and strangers
await c.query(`update familychat."User" set "isActive"=true where id=$1`,[Z]);
const kid=await q(`select id from familychat."User" where "isActive" and familychat.jarvis_level(id)='child' limit 1`);
if(kid){await as(kid);t('child cannot read shop',/parents/.test(await fails('select public.fc_shop_state()')||''));t('child cannot build',/parent/.test(await fails('select public.fc_shop_build()')||''));}
// anon and direct table access
await sup();await c.query('set local role anon');t('anon cannot call',!!(await fails('select public.fc_shop_state()')));
await sup();await c.query("select set_config('request.jwt.claim.sub',$1,true)",[Z]);await c.query('set local role authenticated');
t('no direct table read',!!(await fails('select * from familychat."ShopRun"')));
// Jarvis tools
await sup();
const tool=async(n,i)=>c.query(`select familychat.jarvis_tool_exec($1,null,$2,$3) r`,[Z,n,JSON.stringify(i||{})]);
await c.query('delete from familychat."ShopRun"');
t('jarvis shop_build',(await tool('shop_build')).rows[0].r.items>0);
t('jarvis shop_add',(await tool('shop_add',{items:[{name:'ZZ Bananas',amount:'6'}]})).rows[0].r.added===1);
const g=(await tool('shop_get')).rows[0].r;t('jarvis shop_get sees item and warns no approve',g.list.items.some(i=>i.name==='ZZ Bananas')&&/cannot approve/.test(g.note));
t('no approve tool exists',!!(await fails(`select familychat.jarvis_tool_exec($1,null,'shop_approve','{}')`,[Z])));
t('permissions are adult-only',(await q(`select count(*) from familychat."JarvisPermission" where tool like 'shop\\_%' and "minLevel"='adult' and not "requiresConfirm"`))==5);
await c.query('rollback');await c.end();console.log(ok+' passed, '+bad+' failed')})().catch(e=>{console.log('ERR',e.message);process.exit(1)})
