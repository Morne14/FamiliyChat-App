const {Client}=require('pg');
(async()=>{const c=new Client({connectionString:process.env.DIRECT_URL.split('?')[0],ssl:{rejectUnauthorized:false}});await c.connect();
try{await c.query(require('fs').readFileSync(process.argv[2],'utf8'));console.log('applied')}catch(e){console.log('ERR',e.message,e.position)}await c.end()})()
