/**
 * Test data structure returned by key RPCs
 */
const SUPABASE_URL = 'https://pzbgpvihuqdhsoseiqko.supabase.co';
const ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB6YmdwdmlodXFkaHNvc2VpcWtvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY2MjYxODYsImV4cCI6MjA5MjIwMjE4Nn0.VuAQDj-dLnvTLGRtB-3gjLX2ZvTQVOaXGJe03rrHX7M';

async function signIn(email, password) {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'apikey': ANON_KEY },
    body: JSON.stringify({ email, password }),
  });
  const d = await r.json();
  return d.access_token;
}

async function rpc(fn, params, token) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'apikey': ANON_KEY, 'Authorization': `Bearer ${token}` },
    body: JSON.stringify(params),
  });
  return r.json();
}

async function main() {
  // Use the test users from the previous run (find most recent)
  const TS = 1777723457443;
  const emailA = `testa_${TS}@familychat.test`;
  const emailB = `testb_${TS}@familychat.test`;
  const pw = 'TestPass123!';

  console.log('Signing in as Alice...');
  const tokenA = await signIn(emailA, pw);
  const tokenB = await signIn(emailB, pw);
  if (!tokenA || !tokenB) { console.error('Login failed'); return; }

  // Check conversation structure
  console.log('\n── fc_get_conversations structure ──');
  const convs = await rpc('fc_get_conversations', {}, tokenA);
  if (convs.length > 0) {
    const c = convs[0];
    console.log('Keys:', Object.keys(c).join(', '));
    console.log('id:', c.id);
    console.log('isGroup:', c.isGroup);
    console.log('name:', c.name);
    console.log('lastMessage:', c.lastMessage);
    console.log('lastMessageAt:', c.lastMessageAt);
    console.log('unreadCount:', c.unreadCount);
    console.log('isMuted:', c.isMuted);
    console.log('participants:', JSON.stringify(c.participants?.slice(0,1), null, 2));
  } else {
    console.log('No conversations found');
  }

  // Check message structure
  console.log('\n── fc_get_messages structure ──');
  if (convs.length > 0) {
    const msgs = await rpc('fc_get_messages', { p_conv_id: convs[0].id, p_limit: 5 }, tokenA);
    if (msgs.length > 0) {
      const m = msgs[0];
      console.log('Keys:', Object.keys(m).join(', '));
      console.log('id:', m.id);
      console.log('type:', m.type);
      console.log('content:', m.content);
      console.log('senderId:', m.senderId);
      console.log('sender:', JSON.stringify(m.sender));
      console.log('createdAt:', m.createdAt);
      console.log('deletedForEveryone:', m.deletedForEveryone);
      console.log('replyToId:', m.replyToId);
    }
  }

  // Check fc_get_me structure
  console.log('\n── fc_get_me structure ──');
  const me = await rpc('fc_get_me', {}, tokenA);
  console.log('Keys:', Object.keys(me).join(', '));
  console.log('Full:', JSON.stringify(me, null, 2));
}

main().catch(console.error);
