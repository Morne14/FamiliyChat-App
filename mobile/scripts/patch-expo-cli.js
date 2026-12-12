// Expo SDK 50's CLI writes a folder per Node builtin module. Node 24 has "node:sea"/"node:test" etc., and ":" is not
// allowed in Windows folder names, so `expo export` / `eas update` crash. Skip builtins containing ":". Runs on postinstall.
const fs = require('fs'); const path = require('path');
const f = path.join(__dirname, '..', 'node_modules', '@expo', 'cli', 'build', 'src', 'start', 'server', 'metro', 'externals.js');
if (!fs.existsSync(f)) process.exit(0);
let s = fs.readFileSync(f, 'utf8');
if (s.includes('x.includes(":")')) process.exit(0);
const before = '.filter((x)=>!/^_|';
if (!s.includes(before)) { console.warn('patch-expo-cli: pattern not found, skipped'); process.exit(0); }
s = s.replace(before, '.filter((x)=>!x.includes(":") && !/^_|');
fs.writeFileSync(f, s); console.log('patch-expo-cli: applied');
