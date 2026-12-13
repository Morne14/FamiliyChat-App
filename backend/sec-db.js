// Read-only security sweep of the database: exposed tables, unprotected functions, missing search_path, storage policies.
const {Client}=require('pg');
(async()=>{const c=new Client({connectionString:process.env.DIRECT_URL.split('?')[0],ssl:{rejectUnauthorized:false}});await c.connect();
const q=async(s,p)=>(await c.query(s,p)).rows;
console.log('== familychat tables with grants to anon/authenticated (should be none) ==');
console.table(await q(`select table_name, string_agg(distinct grantee||':'||privilege_type, ' ') g from information_schema.role_table_grants where table_schema='familychat' and grantee in ('anon','authenticated','PUBLIC') group by 1 order by 1 limit 40`));
console.log('== familychat tables WITHOUT row level security ==');
console.table(await q(`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='familychat' and c.relkind='r' and not c.relrowsecurity order by 1`));
console.log('== public.fc_* functions callable by anon (should be none, except sign-in helpers) ==');
console.table(await q(`select p.proname, pg_get_function_identity_arguments(p.oid) args from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'fc\\_%' and has_function_privilege('anon',p.oid,'EXECUTE') order by 1`));
console.log('== SECURITY DEFINER functions with no fixed search_path (risk: hijack) ==');
console.table(await q(`select n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.prosecdef and n.nspname in ('public','familychat') and not exists (select 1 from unnest(coalesce(p.proconfig,'{}')) cfg where cfg like 'search_path=%') order by 1,2`));
console.log('== familychat.* SECURITY DEFINER functions executable by anon/authenticated (internal helpers should not be) ==');
console.table(await q(`select p.proname, has_function_privilege('anon',p.oid,'EXECUTE') anon, has_function_privilege('authenticated',p.oid,'EXECUTE') authd from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='familychat' and p.prosecdef and (has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('authenticated',p.oid,'EXECUTE')) order by 1 limit 60`));
console.log('== storage buckets ==');
console.table(await q(`select id, public, file_size_limit, allowed_mime_types from storage.buckets order by 1`));
console.log('== storage policies ==');
console.table(await q(`select policyname, cmd, left(coalesce(qual,''),90) qual, left(coalesce(with_check,''),90) chk from pg_policies where schemaname='storage' order by 1`));
await c.end()})()
