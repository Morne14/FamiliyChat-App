/**
 * Full end-to-end test of FamilyChat Supabase backend
 * Tests: register, login, profile, conversations, messages, contacts, status
 */

const SUPABASE_URL = 'https://pzbgpvihuqdhsoseiqko.supabase.co';
const ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB6YmdwdmlodXFkaHNvc2VpcWtvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY2MjYxODYsImV4cCI6MjA5MjIwMjE4Nn0.VuAQDj-dLnvTLGRtB-3gjLX2ZvTQVOaXGJe03rrHX7M';

const TS = Date.now();
const USER_A = { email: `testa_${TS}@familychat.test`, password: 'TestPass123!', name: 'Test Alice' };
const USER_B = { email: `testb_${TS}@familychat.test`, password: 'TestPass123!', name: 'Test Bob' };

let passed = 0, failed = 0;

function log(icon, label, detail = '') {
  console.log(`${icon} ${label}${detail ? ': ' + detail : ''}`);
}
function pass(label, detail) { passed++; log('✅', label, detail); }
function fail(label, detail) { failed++; log('❌', label, detail); }

// ── HTTP helpers ────────────────────────────────────────────────────────────

async function authPost(path, body) {
  const r = await fetch(`${SUPABASE_URL}/auth/v1${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'apikey': ANON_KEY },
    body: JSON.stringify(body),
  });
  return r.json();
}

async function rpc(fnName, params = {}, token) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fnName}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': ANON_KEY,
      'Authorization': `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });
  const text = await r.text();
  try { return { ok: r.ok, status: r.status, data: JSON.parse(text) }; }
  catch { return { ok: r.ok, status: r.status, data: text }; }
}

// ── Tests ───────────────────────────────────────────────────────────────────

async function signUp(user) {
  const r = await authPost('/signup', { email: user.email, password: user.password, data: { name: user.name } });
  if (r.access_token) { pass(`register ${user.name}`, user.email); return r.access_token; }
  if (r.error || r.msg) { fail(`register ${user.name}`, r.error_description || r.msg || JSON.stringify(r)); return null; }
  // Some Supabase versions return session nested
  if (r.session?.access_token) { pass(`register ${user.name}`, user.email); return r.session.access_token; }
  fail(`register ${user.name}`, JSON.stringify(r));
  return null;
}

async function signIn(user) {
  const r = await authPost('/token?grant_type=password', { email: user.email, password: user.password });
  if (r.access_token) { pass(`login ${user.name}`); return r.access_token; }
  fail(`login ${user.name}`, r.error_description || JSON.stringify(r));
  return null;
}

async function testGetMe(token, label) {
  const r = await rpc('fc_get_me', {}, token);
  if (r.ok && r.data?.id) { pass(`fc_get_me (${label})`, `id=${r.data.id}, name=${r.data.name}`); return r.data; }
  fail(`fc_get_me (${label})`, JSON.stringify(r.data));
  return null;
}

async function testSearchUsers(token, query) {
  const r = await rpc('fc_search_users', { p_query: query }, token);
  if (r.ok && Array.isArray(r.data)) { pass(`fc_search_users "${query}"`, `found ${r.data.length} users`); return r.data; }
  fail(`fc_search_users "${query}"`, JSON.stringify(r.data));
  return [];
}

async function testGetOrCreateDM(token, otherUserId) {
  const r = await rpc('fc_get_or_create_dm', { p_target_user_id: otherUserId }, token);
  if (r.ok && r.data?.id) { pass(`fc_get_or_create_dm`, `conv id=${r.data.id}`); return r.data; }
  fail(`fc_get_or_create_dm`, JSON.stringify(r.data));
  return null;
}

async function testGetConversations(token, label) {
  const r = await rpc('fc_get_conversations', {}, token);
  if (r.ok && Array.isArray(r.data)) { pass(`fc_get_conversations (${label})`, `${r.data.length} conversations`); return r.data; }
  fail(`fc_get_conversations (${label})`, JSON.stringify(r.data));
  return [];
}

async function testSendMessage(token, convId, text) {
  const r = await rpc('fc_send_message', { p_conv_id: convId, p_type: 'TEXT', p_content: text }, token);
  if (r.ok && r.data?.id) { pass(`fc_send_message`, `msg id=${r.data.id}, content="${r.data.content}"`); return r.data; }
  fail(`fc_send_message`, JSON.stringify(r.data));
  return null;
}

async function testGetMessages(token, convId) {
  const r = await rpc('fc_get_messages', { p_conv_id: convId, p_limit: 20 }, token);
  if (r.ok && Array.isArray(r.data)) { pass(`fc_get_messages`, `${r.data.length} messages`); return r.data; }
  fail(`fc_get_messages`, JSON.stringify(r.data));
  return [];
}

async function testAddReaction(token, msgId, emoji) {
  const r = await rpc('fc_add_reaction', { p_msg_id: msgId, p_emoji: emoji }, token);
  if (r.ok) { pass(`fc_add_reaction`, `${emoji} on msg ${msgId}`); return true; }
  fail(`fc_add_reaction`, JSON.stringify(r.data));
  return false;
}

async function testMarkRead(token, convId) {
  const r = await rpc('fc_mark_messages_read', { p_conv_id: convId, p_msg_ids: [] }, token);
  if (r.ok) { pass(`fc_mark_messages_read`); return true; }
  fail(`fc_mark_messages_read`, JSON.stringify(r.data));
  return false;
}

async function testCreateStatus(token) {
  const r = await rpc('fc_create_status', { p_type: 'TEXT', p_content: 'Test status from API', p_bg_color: '#075E54', p_font: 'default', p_media_url: null }, token);
  if (r.ok && r.data?.id) { pass(`fc_create_status`, `id=${r.data.id}`); return r.data; }
  fail(`fc_create_status`, JSON.stringify(r.data));
  return null;
}

async function testGetStatuses(token) {
  const r = await rpc('fc_get_statuses', {}, token);
  if (r.ok && Array.isArray(r.data)) { pass(`fc_get_statuses`, `${r.data.length} statuses`); return r.data; }
  fail(`fc_get_statuses`, JSON.stringify(r.data));
  return [];
}

async function testUpdateProfile(token) {
  const r = await rpc('fc_update_profile', { p_name: 'Test Alice Updated', p_about: 'Hello from test', p_avatar: null }, token);
  if (r.ok) { pass(`fc_update_profile`); return true; }
  fail(`fc_update_profile`, JSON.stringify(r.data));
  return false;
}

async function testCreateGroup(tokenA, memberBId) {
  const r = await rpc('fc_create_group', { p_name: 'Test Family Group', p_participant_ids: [memberBId] }, tokenA);
  if (r.ok && r.data?.id) { pass(`fc_create_group`, `id=${r.data.id}`); return r.data; }
  fail(`fc_create_group`, JSON.stringify(r.data));
  return null;
}

async function testDeleteMessage(token, msgId) {
  const r = await rpc('fc_delete_message', { p_msg_id: msgId, p_for_everyone: false }, token);
  if (r.ok) { pass(`fc_delete_message`); return true; }
  fail(`fc_delete_message`, JSON.stringify(r.data));
  return false;
}

async function testStarMessage(token, msgId) {
  const r = await rpc('fc_star_message', { p_msg_id: msgId }, token);
  if (r.ok) { pass(`fc_star_message`); return true; }
  fail(`fc_star_message`, JSON.stringify(r.data));
  return false;
}

async function testGetStarred(token) {
  const r = await rpc('fc_get_starred_messages', {}, token);
  if (r.ok && Array.isArray(r.data)) { pass(`fc_get_starred_messages`, `${r.data.length} starred`); return r.data; }
  fail(`fc_get_starred_messages`, JSON.stringify(r.data));
  return [];
}

// ── Main ────────────────────────────────────────────────────────────────────

async function main() {
  console.log('\n════════════════════════════════════════');
  console.log('  FamilyChat End-to-End Test');
  console.log('════════════════════════════════════════\n');

  // 1. Register both users
  console.log('── Auth ──────────────────────────────');
  let tokenA = await signUp(USER_A);
  let tokenB = await signUp(USER_B);

  // If signup didn't return token (already exists or confirmation needed), try login
  if (!tokenA) tokenA = await signIn(USER_A);
  if (!tokenB) tokenB = await signIn(USER_B);

  if (!tokenA || !tokenB) {
    console.log('\n⛔ Cannot continue without both sessions');
    process.exit(1);
  }

  // 2. Get profiles
  console.log('\n── Profiles ──────────────────────────');
  const meA = await testGetMe(tokenA, 'Alice');
  const meB = await testGetMe(tokenB, 'Bob');

  if (!meA || !meB) {
    console.log('\n⛔ Profiles missing — auth trigger may not have run');
  }

  // 3. Update profile
  await testUpdateProfile(tokenA);

  // 4. Search users
  console.log('\n── Search ────────────────────────────');
  await testSearchUsers(tokenA, 'Test');

  // 5. DM conversation
  console.log('\n── Conversations ─────────────────────');
  let conv = null;
  if (meB?.id) conv = await testGetOrCreateDM(tokenA, meB.id);
  await testGetConversations(tokenA, 'Alice');
  await testGetConversations(tokenB, 'Bob');

  // 6. Messages
  console.log('\n── Messages ──────────────────────────');
  let msg1 = null, msg2 = null;
  if (conv?.id) {
    msg1 = await testSendMessage(tokenA, conv.id, 'Hello Bob! This is a test.');
    msg2 = await testSendMessage(tokenB, conv.id, 'Hi Alice! Got your message.');
    await testGetMessages(tokenA, conv.id);
    if (msg1?.id) await testAddReaction(tokenB, msg1.id, '👍');
    if (msg1?.id) await testStarMessage(tokenA, msg1.id);
    await testGetStarred(tokenA);
    await testMarkRead(tokenB, conv.id);
    if (msg2?.id) await testDeleteMessage(tokenB, msg2.id);
  }

  // 7. Group
  console.log('\n── Groups ────────────────────────────');
  let group = null;
  if (meB?.id) group = await testCreateGroup(tokenA, meB.id);
  if (group?.id) {
    await testSendMessage(tokenA, group.id, 'Welcome to the family group!');
    await testGetMessages(tokenA, group.id);
  }

  // 8. Status
  console.log('\n── Status ────────────────────────────');
  await testCreateStatus(tokenA);
  await testGetStatuses(tokenB);

  // ── Summary ──────────────────────────────
  console.log('\n════════════════════════════════════════');
  console.log(`  Results: ${passed} passed, ${failed} failed`);
  console.log('════════════════════════════════════════\n');
  if (failed > 0) process.exit(1);
}

main().catch(e => { console.error('Fatal:', e.message); process.exit(1); });
