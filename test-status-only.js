/**
 * Isolated status test — mimics test-two-users.js section 17 exactly
 */
const SUPABASE_URL = 'https://pzbgpvihuqdhsoseiqko.supabase.co';
const ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB6YmdwdmlodXFkaHNvc2VpcWtvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY2MjYxODYsImV4cCI6MjA5MjIwMjE4Nn0.VuAQDj-dLnvTLGRtB-3gjLX2ZvTQVOaXGJe03rrHX7M';

// Use same test users as test-two-users.js (testa/testb)
const TS = 1777723457443;
const emailA = `testa_${TS}@familychat.test`;
const emailB = `testb_${TS}@familychat.test`;
const pw = 'TestPass123!';

async function post(url, body, headers = {}) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  try { return { ok: r.ok, status: r.status, data: JSON.parse(text) }; }
  catch { return { ok: r.ok, status: r.status, data: text }; }
}

async function rpc(fn, params = {}, token) {
  return post(
    `${SUPABASE_URL}/rest/v1/rpc/${fn}`,
    params,
    { apikey: ANON_KEY, Authorization: `Bearer ${token}` }
  );
}

async function signIn(email, password) {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'apikey': ANON_KEY },
    body: JSON.stringify({ email, password }),
  });
  const d = await r.json();
  return { token: d.access_token, userId: d.user?.id };
}

async function main() {
  const a = await signIn(emailA, pw);
  const b = await signIn(emailB, pw);
  console.log(`A: ${a.userId ? '✅ logged in' : '❌ login failed'}`);
  console.log(`B: ${b.userId ? '✅ logged in' : '❌ login failed'}`);

  // Create a fresh text status as A
  const createR = await rpc('fc_create_status', { p_type: 'TEXT', p_content: 'Status test ' + Date.now() }, a.token);
  console.log(`Create status: ok=${createR.ok} status=${createR.status} id=${createR.data?.id}`);

  if (!createR.ok || !createR.data?.id) {
    console.log('Cannot proceed without status ID');
    return;
  }

  const sId = createR.data.id;
  console.log(`Status ID: ${sId}`);

  // B views statuses (to get the ID naturally, like test-two-users does)
  const statusesR = await rpc('fc_get_statuses', {}, b.token);
  console.log(`fc_get_statuses: ok=${statusesR.ok} count=${Array.isArray(statusesR.data) ? statusesR.data.length : 'N/A'}`);

  const firstId = Array.isArray(statusesR.data) && statusesR.data.length > 0 ? statusesR.data[0].id : sId;
  console.log(`Using status ID from list: ${firstId}`);

  // B calls fc_view_status
  const viewR = await rpc('fc_view_status', { p_status_id: firstId }, b.token);
  console.log(`fc_view_status(${firstId}): ok=${viewR.ok} status=${viewR.status}`);
  console.log(`  result: ${JSON.stringify(viewR.data).substring(0, 120)}`);

  // A calls fc_get_status_views
  const viewsR = await rpc('fc_get_status_views', { p_status_id: firstId }, a.token);
  console.log(`fc_get_status_views(${firstId}): ok=${viewsR.ok} status=${viewsR.status}`);
  console.log(`  result: ${JSON.stringify(viewsR.data).substring(0, 120)}`);

  // Also try with the newly created sId directly
  console.log('\n--- With directly created status ID ---');
  const v2 = await rpc('fc_view_status', { p_status_id: sId }, b.token);
  console.log(`fc_view_status(created sId): ok=${v2.ok} status=${v2.status} → ${JSON.stringify(v2.data).substring(0, 100)}`);

  const v3 = await rpc('fc_get_status_views', { p_status_id: sId }, a.token);
  console.log(`fc_get_status_views(created sId): ok=${v3.ok} status=${v3.status} → ${JSON.stringify(v3.data).substring(0, 100)}`);
}

main().catch(e => { console.error('Fatal:', e); process.exit(1); });
