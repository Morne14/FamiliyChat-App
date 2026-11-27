/**
 * Test Supabase Storage media upload + send as message
 */
const SUPABASE_URL = 'https://pzbgpvihuqdhsoseiqko.supabase.co';
const ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB6YmdwdmlodXFkaHNvc2VpcWtvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY2MjYxODYsImV4cCI6MjA5MjIwMjE4Nn0.VuAQDj-dLnvTLGRtB-3gjLX2ZvTQVOaXGJe03rrHX7M';

const TS = 1777723457443; // reuse test users from before
const emailA = `testa_${TS}@familychat.test`;
const emailB = `testb_${TS}@familychat.test`;
const pw = 'TestPass123!';

let passed = 0, failed = 0;
const pass = (l, d='') => { passed++; console.log(`✅ ${l}${d ? ': '+d : ''}`); };
const fail = (l, d='') => { failed++; console.log(`❌ ${l}${d ? ': '+d : ''}`); };

async function signIn(email, password) {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'apikey': ANON_KEY },
    body: JSON.stringify({ email, password }),
  });
  const d = await r.json();
  return { token: d.access_token, userId: d.user?.id };
}

async function rpc(fn, params, token) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'apikey': ANON_KEY, 'Authorization': `Bearer ${token}` },
    body: JSON.stringify(params),
  });
  return { ok: r.ok, status: r.status, data: await r.json() };
}

async function uploadToStorage(bucket, path, content, mimeType, token) {
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}/${path}`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': mimeType,
      'x-upsert': 'true',
    },
    body: content,
  });
  return { ok: r.ok, status: r.status, data: await r.json() };
}

function getPublicUrl(bucket, path) {
  return `${SUPABASE_URL}/storage/v1/object/public/${bucket}/${path}`;
}

async function main() {
  console.log('\n════════════════════════════════════════');
  console.log('  FamilyChat Media / Storage Test');
  console.log('════════════════════════════════════════\n');

  const a = await signIn(emailA, pw);
  const b = await signIn(emailB, pw);
  if (!a.token || !b.token) { console.error('Login failed'); return; }
  pass('Login both users');

  // Get the shared DM conversation
  const convR = await rpc('fc_get_or_create_dm', { p_target_user_id: b.userId }, a.token);
  if (!convR.ok) { fail('get DM', JSON.stringify(convR.data)); return; }
  const convId = convR.data.id;
  pass('Get DM conversation', convId);

  // ── Test 1: Upload a fake image to familychat-media ──
  console.log('\n── Image Upload ──────────────────────');
  const fakeImageBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  );
  const imagePath = `messages/${a.userId}/${Date.now()}.png`;
  const uploadR = await uploadToStorage('familychat-media', imagePath, fakeImageBytes, 'image/png', a.token);
  if (uploadR.ok || uploadR.status === 200) {
    pass('Upload image to familychat-media', imagePath);
  } else {
    fail('Upload image', JSON.stringify(uploadR.data));
  }

  // ── Test 2: Send image message ──
  const imageUrl = getPublicUrl('familychat-media', imagePath);
  const imgMsgR = await rpc('fc_send_message', {
    p_conv_id: convId, p_type: 'IMAGE',
    p_media_url: imageUrl, p_media_type: 'image/png', p_media_size: fakeImageBytes.length,
  }, a.token);
  if (imgMsgR.ok && imgMsgR.data?.id) {
    pass('Send IMAGE message', `url=${imageUrl.substring(0, 60)}...`);
  } else {
    fail('Send IMAGE message', JSON.stringify(imgMsgR.data));
  }

  // ── Test 3: Upload fake voice note to familychat-media ──
  console.log('\n── Voice Note Upload ─────────────────');
  const fakeAudio = Buffer.from('RIFF$\x00\x00\x00WAVEfmt ', 'binary'); // minimal WAV header
  const audioPath = `messages/${a.userId}/${Date.now()}.m4a`;
  const audioUploadR = await uploadToStorage('familychat-media', audioPath, fakeAudio, 'audio/m4a', a.token);
  if (audioUploadR.ok || audioUploadR.status === 200) {
    pass('Upload voice note to familychat-media', audioPath);
  } else {
    fail('Upload voice note', JSON.stringify(audioUploadR.data));
  }

  // ── Test 4: Send voice note as AUDIO type ──
  const audioUrl = getPublicUrl('familychat-media', audioPath);
  const audioMsgR = await rpc('fc_send_message', {
    p_conv_id: convId, p_type: 'AUDIO',
    p_media_url: audioUrl, p_media_type: 'audio/m4a', p_content: '3',
  }, a.token);
  if (audioMsgR.ok && audioMsgR.data?.id) {
    pass('Send AUDIO message', `type=${audioMsgR.data.type}`);
  } else {
    fail('Send AUDIO message', JSON.stringify(audioMsgR.data));
  }

  // ── Test 5: Upload to familychat-avatars ──
  console.log('\n── Avatar Upload ─────────────────────');
  const avatarPath = `${a.userId}/avatar.jpg`;
  const avatarUploadR = await uploadToStorage('familychat-avatars', avatarPath, fakeImageBytes, 'image/jpeg', a.token);
  if (avatarUploadR.ok || avatarUploadR.status === 200) {
    pass('Upload avatar to familychat-avatars', avatarPath);
  } else {
    fail('Upload avatar', JSON.stringify(avatarUploadR.data));
  }

  // ── Test 6: Upload status media ──
  console.log('\n── Status Media Upload ───────────────');
  const statusPath = `status/${a.userId}/${Date.now()}.jpg`;
  const statusUploadR = await uploadToStorage('familychat-status', statusPath, fakeImageBytes, 'image/jpeg', a.token);
  if (statusUploadR.ok || statusUploadR.status === 200) {
    pass('Upload to familychat-status', statusPath);
  } else {
    fail('Upload to familychat-status', JSON.stringify(statusUploadR.data));
  }

  // ── Test 7: B receives image message ──
  console.log('\n── Message Receipt (B reads messages) ─');
  const msgs = await rpc('fc_get_messages', { p_conv_id: convId, p_limit: 10 }, b.token);
  if (msgs.ok && Array.isArray(msgs.data)) {
    const imageMsg = msgs.data.find(m => m.type === 'IMAGE');
    const audioMsg = msgs.data.find(m => m.type === 'AUDIO');
    if (imageMsg) pass('B sees IMAGE message', `mediaUrl starts with ${imageMsg.mediaUrl?.substring(0,40)}`);
    else fail('B sees IMAGE message', 'not found');
    if (audioMsg) pass('B sees AUDIO message', `type=${audioMsg.type}`);
    else fail('B sees AUDIO message', 'not found');
  } else {
    fail('B get messages', JSON.stringify(msgs.data));
  }

  // ── Summary ──
  console.log('\n════════════════════════════════════════');
  console.log(`  Results: ${passed} passed, ${failed} failed`);
  console.log('════════════════════════════════════════\n');
}

main().catch(e => { console.error('Fatal:', e.message); process.exit(1); });
