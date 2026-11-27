// 1) every relative import resolves to a real file  2) every rpc('name', {args}) matches a real server function and its parameter names
const fs=require('fs'),path=require('path');const { Client } = require('pg');
const files=[];(function walk(d){for(const f of fs.readdirSync(d,{withFileTypes:true})){if(['node_modules','build','dist','release','.gradle','android'].includes(f.name))continue;const p=path.join(d,f.name);if(f.isDirectory())walk(p);else if(/\.(js|jsx)$/.test(f.name))files.push(p);}})
('../mobile/src');(function walk(d){for(const f of fs.readdirSync(d,{withFileTypes:true})){if(['node_modules','dist','release'].includes(f.name))continue;const p=path.join(d,f.name);if(f.isDirectory())walk(p);else if(/\.(js|jsx)$/.test(f.name))files.push(p);}})('../desktop/src');files.push('../mobile/App.js');
let bad=0;const calls=[];
for(const f of files){const s=fs.readFileSync(f,'utf8');
 for(const m of s.matchAll(/from\s+'(\.[^']+)'/g)){const base=path.resolve(path.dirname(f),m[1]);const ok=['','.js','.jsx','/index.js','/index.jsx','.json','.css'].some(e=>fs.existsSync(base+e)&&fs.statSync(base+e).isFile());if(!ok){console.log('MISSING IMPORT',f,m[1]);bad++;}}
 for(const m of s.matchAll(/rpc\(\s*'([a-z_0-9]+)'\s*(?:,\s*\{([^}]*)\})?/g)){const args=(m[2]||'').split(',').map(x=>x.trim().split(':')[0].trim()).filter(Boolean);calls.push({f:path.basename(f),name:m[1],args});}}
(async()=>{const c=new Client({connectionString: process.env.FC_DB_URL,ssl:{rejectUnauthorized:false}});await c.connect();
const r=await c.query("select p.proname, pg_get_function_identity_arguments(p.oid) a, p.proargnames n from pg_proc p where pronamespace='public'::regnamespace and proname like 'fc_%'");
const srv={};for(const x of r.rows){(srv[x.proname]=srv[x.proname]||[]).push(x.n||[]);}
const seen=new Set();
for(const k of calls){const key=k.f+k.name+k.args.join();if(seen.has(key))continue;seen.add(key);
 if(!srv[k.name]){console.log('NO SUCH SERVER FUNCTION',k.f,k.name);bad++;continue;}
 const ok=srv[k.name].some(n=>k.args.every(a=>n.includes(a)));
 if(!ok){console.log('ARG MISMATCH',k.f,k.name,'client sends',k.args.join('|'),'server has',srv[k.name].map(n=>n.join('|')).join(' // '));bad++;}}
console.log('files scanned',files.length,'| rpc call sites',calls.length,'| distinct',seen.size,'| problems',bad);
const used=new Set(calls.map(k=>k.name));console.log('server functions never called by any client:',Object.keys(srv).filter(n=>!used.has(n)).join(', '));
await c.end();})();
