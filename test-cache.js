const SUPABASE_URL = 'https://pzbgpvihuqdhsoseiqko.supabase.co';
const ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB6YmdwdmlodXFkaHNvc2VpcWtvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY2MjYxODYsImV4cCI6MjA5MjIwMjE4Nn0.VuAQDj-dLnvTLGRtB-3gjLX2ZvTQVOaXGJe03rrHX7M';

// Use the most recently created test users
async function getLatestToken() {
  // Try last few test runs
  const timestamps = [1777724761920, 1777724101546, 1777723457443];
  for (const ts of timestamps) {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': ANON_KEY },
      body: JSON.stringify({ email: `agentA_${ts}@familychat.test`, password: 'AgentPass123!' }),
    });
    const d = await r.json();
    if (d.access_token) { console.log('Logged in with ts:', ts); return d.access_token; }
  }
  // Try testa users
  const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'apikey': ANON_KEY },
    body: JSON.stringify({ email: `testa_1777723457443@familychat.test`, password: 'TestPass123!' }),
  });
  const d = await r.json();
  if (d.access_token) { console.log('Logged in with testa'); return d.access_token; }
  return null;
}

async function main() {
  const token = await getLatestToken();
  if (!token) { console.log('Could not log in'); return; }

  for (const fn of ['fc_view_status', 'fc_get_status_views']) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': ANON_KEY, 'Authorization': `Bearer ${token}` },
      body: JSON.stringify({ p_status_id: 'test-id-123' }),
    });
    const data = await r.json();
    if (r.status === 404 || data?.code === 'PGRST202') {
      console.log(`❌ ${fn}: still not in schema cache`);
    } else {
      console.log(`✅ ${fn}: found! status=${r.status}, result=${JSON.stringify(data).substring(0, 80)}`);
    }
  }
}

main().catch(console.error);
