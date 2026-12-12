// Free tests for supabase/functions/_shared/google.ts (time zones, free slots, token encryption). Run: node test-google-helpers.mjs
globalThis.Deno = { env: { get: (k) => ({ GOOGLE_CLIENT_SECRET: 'test-secret', GOOGLE_CLIENT_ID: 'id', SUPABASE_URL: 'https://x.supabase.co' })[k] } };
const g = await import('../supabase/functions/_shared/google.ts');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const TZ = 'America/Toronto';
// zoned(): local wall time -> instant, across DST
ok(g.zoned(2026, 12, 11, 9, 0, TZ).toISOString() === '2026-12-11T14:00:00.000Z', 'winter EST -5');
ok(g.zoned(2026, 7, 1, 9, 0, TZ).toISOString() === '2026-07-01T13:00:00.000Z', 'summer EDT -4');
ok(g.zoned(2026, 3, 8, 12, 0, TZ).toISOString() === '2026-03-08T16:00:00.000Z', 'DST change day');
ok(g.zoned(2026, 12, 11, 9, 0, 'Africa/Johannesburg').toISOString() === '2026-12-11T07:00:00.000Z', 'SAST +2');
ok(g.localYMD(new Date('2026-12-12T03:00:00Z'), TZ).join('-') === '2026-12-11', 'local date before midnight');
ok(/^Fri 11 Dec 09:00$/.test(g.fmtLocal(new Date('2026-12-11T14:00:00Z'), TZ)), 'fmtLocal: ' + g.fmtLocal(new Date('2026-12-11T14:00:00Z'), TZ));
// freeSlots
const now = new Date('2026-12-10T12:00:00Z');
const from = new Date('2026-12-11T05:00:00Z'), to = new Date('2026-12-12T05:00:00Z');   // all of Fri 11 Dec local
const busy = [
  { start: new Date('2026-12-11T14:00:00Z'), end: new Date('2026-12-11T15:30:00Z') },   // 09:00-10:30
  { start: new Date('2026-12-11T15:00:00Z'), end: new Date('2026-12-11T16:00:00Z') },   // overlaps -> busy until 11:00
  { start: new Date('2026-12-11T19:00:00Z'), end: new Date('2026-12-11T20:00:00Z') },   // 14:00-15:00
];
let s = g.freeSlots(busy, from, to, 60, TZ, '08:00', '21:00', now);
ok(s.map((x) => x.when).join(' | ') === 'Fri 11 Dec 08:00–09:00 | Fri 11 Dec 11:00–14:00 | Fri 11 Dec 15:00–21:00', 'slots: ' + s.map((x) => x.when).join(' | '));
ok(s[1].minutes === 180, 'minutes');
s = g.freeSlots(busy, from, to, 120, TZ, '08:00', '21:00', now);
ok(s.length === 2, '2h filter');
s = g.freeSlots([], from, to, 30, TZ, '08:00', '21:00', new Date('2026-12-11T17:07:00Z'));   // now = 12:07 local
ok(s[0].when === 'Fri 11 Dec 12:15–21:00', 'starts at next quarter hour after now: ' + s[0]?.when);
s = g.freeSlots([{ start: new Date('2026-12-11T12:00:00Z'), end: new Date('2026-12-12T03:00:00Z') }], from, to, 30, TZ, '08:00', '21:00', now);
ok(s.length === 0, 'fully busy day');
s = g.freeSlots([], new Date('2026-12-11T05:00:00Z'), new Date('2026-12-14T05:00:00Z'), 60, TZ, '09:00', '17:00', now);
ok(s.length === 3 && s[2].when === 'Sun 13 Dec 09:00–17:00', 'three days');
// encryption round trip, and tamper detection
const e = await g.enc('1//refresh-token');
ok(e.startsWith('v1.') && !e.includes('refresh'), 'encrypted');
ok(await g.dec(e) === '1//refresh-token', 'decrypts');
let bad = false; try { await g.dec(e.slice(0, -4) + 'AAAA'); } catch { bad = true; }
ok(bad, 'tampered token refused');
ok(g.redirectUri() === 'https://x.supabase.co/functions/v1/google/callback', 'redirect uri');
// building an email (Gmail API wants base64url RFC 2822)
const unraw = (r) => Buffer.from(r.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
let raw = unraw(g.buildMime({ to: ['Ms Smith <smith@school.example>'], subject: 'Re: Trip', body: 'Hi,\nKaylee will be there 🎒', inReplyTo: '<abc@x>', references: '<abc@x>' }));
ok(/^To: Ms Smith <smith@school.example>\r\nSubject: Re: Trip\r\nIn-Reply-To: <abc@x>\r\nReferences: <abc@x>\r\n/.test(raw), 'headers keep the reply in the same conversation');
ok(Buffer.from(raw.split('\r\n\r\n')[1].replace(/\r\n/g, ''), 'base64').toString('utf8') === 'Hi,\r\nKaylee will be there 🎒', 'body survives emoji and new lines');
raw = unraw(g.buildMime({ to: ['a@b.co'], subject: 'Évènement\r\nBcc: evil@x.com', body: 'x' }));
ok(!/\r\nBcc:/i.test(raw) && /Subject: =\?UTF-8\?B\?/.test(raw), 'no header injection; accents encoded');
ok(JSON.stringify(g.addressList('a@b.co, Bob <bob@x.org>')) === '["a@b.co","Bob <bob@x.org>"]', 'address list parsed');
let thrown = ''; try { g.addressList('a@b.co\nBcc: c@d.ef'); } catch (e) { thrown = e.message; }
ok(/isn't an email address/.test(thrown), 'address with a new line refused: ' + thrown);
thrown = ''; try { g.addressList(Array.from({ length: 11 }, (_, i) => `p${i}@x.co`)); } catch (e) { thrown = e.message; }
ok(/At most 10/.test(thrown), 'at most 10 recipients');
ok(g.canReadMail([g.SCOPE_GMAIL_MODIFY]) && !g.canActMail([g.SCOPE_GMAIL]) && g.SCOPES.includes(g.SCOPE_GMAIL_MODIFY), 'scopes: modify implies read; readonly cannot act');
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
