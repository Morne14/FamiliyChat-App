/**
 * FamilyChat — Full Two-User End-to-End Simulation
 * Agent A and Agent B interact across every feature the app uses.
 * Any failure here = bug to fix before building.
 */

const SUPABASE_URL = 'https://pzbgpvihuqdhsoseiqko.supabase.co';
const ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB6YmdwdmlodXFkaHNvc2VpcWtvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY2MjYxODYsImV4cCI6MjA5MjIwMjE4Nn0.VuAQDj-dLnvTLGRtB-3gjLX2ZvTQVOaXGJe03rrHX7M';

const TS = Date.now();
const A = { email: `agentA_${TS}@familychat.test`, password: 'AgentPass123!', name: 'Agent Alice' };
const B = { email: `agentB_${TS}@familychat.test`, password: 'AgentPass123!', name: 'Agent Bob' };

let passed = 0, failed = 0, warnings = 0;
const results = [];

function pass(label, detail = '') {
  passed++;
  results.push({ status: '✅', label, detail });
  console.log(`  ✅ ${label}${detail ? '  →  ' + detail : ''}`);
}
function fail(label, detail = '') {
  failed++;
  results.push({ status: '❌', label, detail });
  console.log(`  ❌ ${label}${detail ? '  →  ' + detail : ''}`);
}
function warn(label, detail = '') {
  warnings++;
  results.push({ status: '⚠️', label, detail });
  console.log(`  ⚠️  ${label}${detail ? '  →  ' + detail : ''}`);
}
function section(title) {
  console.log(`\n── ${title} ${'─'.repeat(Math.max(0, 45 - title.length))}`);
}

// ── HTTP helpers ─────────────────────────────────────────────────────────────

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

async function upload(bucket, path, content, mimeType, token) {
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': mimeType, 'x-upsert': 'true', apikey: ANON_KEY },
    body: content,
  });
  return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
}

function publicUrl(bucket, path) {
  return `${SUPABASE_URL}/storage/v1/object/public/${bucket}/${path}`;
}

// Tiny 1x1 PNG
const FAKE_IMG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
// Minimal WAV
const FAKE_AUDIO = Buffer.from('52494646240000005741564566...', 'utf8');

// ── Auth helpers ──────────────────────────────────────────────────────────────

async function signUp(user) {
  const r = await post(
    `${SUPABASE_URL}/auth/v1/signup`,
    { email: user.email, password: user.password, data: { name: user.name } },
    { apikey: ANON_KEY }
  );
  return r.data?.access_token || r.data?.session?.access_token || null;
}

async function signIn(user) {
  const r = await post(
    `${SUPABASE_URL}/auth/v1/token?grant_type=password`,
    { email: user.email, password: user.password },
    { apikey: ANON_KEY }
  );
  return { token: r.data?.access_token, userId: r.data?.user?.id };
}

// ═══════════════════════════════════════════════════════════════════════════════
//  MAIN TEST SUITE
// ═══════════════════════════════════════════════════════════════════════════════

async function main() {
  console.log('\n╔══════════════════════════════════════════════════╗');
  console.log('║   FamilyChat  —  Two-User Full Simulation        ║');
  console.log('╚══════════════════════════════════════════════════╝');

  // ── 1. REGISTRATION ──────────────────────────────────────────────────────
  section('1. Registration & Login');

  let tokenA = await signUp(A);
  let tokenB = await signUp(B);

  if (!tokenA) tokenA = (await signIn(A)).token;
  if (!tokenB) tokenB = (await signIn(B)).token;

  if (tokenA) pass('Agent A registered & logged in');
  else { fail('Agent A registration failed'); process.exit(1); }
  if (tokenB) pass('Agent B registered & logged in');
  else { fail('Agent B registration failed'); process.exit(1); }

  // Get user IDs
  const meAr = await rpc('fc_get_me', {}, tokenA);
  const meBr = await rpc('fc_get_me', {}, tokenB);

  if (!meAr.ok || !meAr.data?.id) { fail('A: fc_get_me failed', JSON.stringify(meAr.data)); process.exit(1); }
  if (!meBr.ok || !meBr.data?.id) { fail('B: fc_get_me failed', JSON.stringify(meBr.data)); process.exit(1); }

  const meA = meAr.data;
  const meB = meBr.data;
  pass('A: profile loaded', `id=${meA.id}, name=${meA.name}`);
  pass('B: profile loaded', `id=${meB.id}, name=${meB.name}`);

  // Check profile fields the app uses
  const requiredFields = ['id', 'name', 'email', 'avatar', 'about', 'isChild', 'isActive', 'lastSeen', 'role'];
  const missingA = requiredFields.filter(f => !(f in meA));
  if (missingA.length) warn('A: profile missing fields', missingA.join(', '));
  else pass('A: all profile fields present');

  // ── 2. PROFILE UPDATE ────────────────────────────────────────────────────
  section('2. Profile Updates');

  const updateR = await rpc('fc_update_profile', { p_name: 'Alice Updated', p_about: 'Hey, I use FamilyChat!', p_avatar: null }, tokenA);
  if (updateR.ok) pass('A: update profile name & about');
  else fail('A: fc_update_profile', JSON.stringify(updateR.data));

  // Upload avatar
  const avatarPath = `${meA.id}/avatar.jpg`;
  const avUp = await upload('familychat-avatars', avatarPath, FAKE_IMG, 'image/jpeg', tokenA);
  if (avUp.ok) {
    pass('A: upload avatar to storage');
    const avatarUrl = publicUrl('familychat-avatars', avatarPath);
    const setAv = await rpc('fc_update_profile', { p_name: 'Alice Updated', p_about: 'Hey!', p_avatar: avatarUrl }, tokenA);
    if (setAv.ok) pass('A: profile avatar URL saved');
    else fail('A: save avatar URL', JSON.stringify(setAv.data));
  } else {
    fail('A: avatar upload', JSON.stringify(avUp.data));
  }

  // ── 3. USER SEARCH ───────────────────────────────────────────────────────
  section('3. User Search');

  const searchR = await rpc('fc_search_users', { p_query: 'Agent' }, tokenA);
  if (searchR.ok && Array.isArray(searchR.data)) {
    pass('A: search users "Agent"', `found ${searchR.data.length} users`);
    const foundB = searchR.data.find(u => u.id === meB.id);
    if (foundB) pass('A: B appears in search results', foundB.name);
    else warn('A: B not found in search results — may be excluded by RLS');
  } else {
    fail('A: fc_search_users', JSON.stringify(searchR.data));
  }

  // ── 4. DM CONVERSATION ───────────────────────────────────────────────────
  section('4. Direct Message Conversation');

  const dmR = await rpc('fc_get_or_create_dm', { p_target_user_id: meB.id }, tokenA);
  if (!dmR.ok || !dmR.data?.id) { fail('A: create DM with B', JSON.stringify(dmR.data)); process.exit(1); }
  const dmId = dmR.data.id;
  pass('A: created DM with B', `conv=${dmId}`);

  // Both get conversations list
  const convA = await rpc('fc_get_conversations', {}, tokenA);
  const convB = await rpc('fc_get_conversations', {}, tokenB);
  if (convA.ok && convA.data.find(c => c.id === dmId)) pass('A: DM appears in conversation list');
  else fail('A: DM not in conversation list');
  if (convB.ok && convB.data.find(c => c.id === dmId)) pass('B: DM appears in conversation list');
  else fail('B: DM not in conversation list');

  // Check conversation data structure
  const conv = convA.data.find(c => c.id === dmId);
  if (conv) {
    const hasParticipants = Array.isArray(conv.participants) && conv.participants.length > 0;
    const hasUserData = conv.participants?.[0]?.user?.name;
    if (hasParticipants) pass('Conversation has participants array');
    else fail('Conversation missing participants', JSON.stringify(conv));
    if (hasUserData) pass('Participants include user data (name/avatar)');
    else fail('Participants missing user data');
  }

  // ── 5. TEXT MESSAGES ─────────────────────────────────────────────────────
  section('5. Text Messaging');

  const msg1R = await rpc('fc_send_message', { p_conv_id: dmId, p_type: 'TEXT', p_content: 'Hello Bob! How are you?' }, tokenA);
  if (msg1R.ok && msg1R.data?.id) pass('A→B: send text message', `id=${msg1R.data.id}`);
  else { fail('A→B: send text', JSON.stringify(msg1R.data)); }
  const msg1 = msg1R.data;

  const msg2R = await rpc('fc_send_message', { p_conv_id: dmId, p_type: 'TEXT', p_content: 'Hi Alice! I\'m great thanks 😊' }, tokenB);
  if (msg2R.ok && msg2R.data?.id) pass('B→A: reply text message', `id=${msg2R.data.id}`);
  else fail('B→A: send text', JSON.stringify(msg2R.data));
  const msg2 = msg2R.data;

  // B reads messages
  const msgsR = await rpc('fc_get_messages', { p_conv_id: dmId, p_limit: 20 }, tokenB);
  if (msgsR.ok && Array.isArray(msgsR.data) && msgsR.data.length >= 2) {
    pass('B: get messages', `${msgsR.data.length} messages`);
    const m = msgsR.data[0];
    // Check message fields
    const msgFields = ['id', 'type', 'content', 'senderId', 'sender', 'createdAt', 'deletedForEveryone'];
    const missing = msgFields.filter(f => !(f in m));
    if (missing.length) fail('Message missing fields', missing.join(', '));
    else pass('Message has all required fields');
    if (m.sender?.name) pass('Message includes sender name', m.sender.name);
    else fail('Message missing sender.name');
  } else {
    fail('B: get messages', JSON.stringify(msgsR.data));
  }

  // ── 6. MARK READ ─────────────────────────────────────────────────────────
  section('6. Read Receipts');

  const markR = await rpc('fc_mark_messages_read', { p_conv_id: dmId, p_msg_ids: [msg1.id] }, tokenB);
  if (markR.ok) pass('B: mark A\'s message as read');
  else fail('B: fc_mark_messages_read', JSON.stringify(markR.data));

  // Unread count should reset
  await new Promise(r => setTimeout(r, 500));
  const convAfterRead = await rpc('fc_get_conversations', {}, tokenB);
  const dmAfterRead = convAfterRead.data?.find(c => c.id === dmId);
  if (dmAfterRead?.unreadCount === 0) pass('B: unread count = 0 after marking read');
  else warn('B: unread count not 0', `got ${dmAfterRead?.unreadCount}`);

  // ── 7. REPLY TO MESSAGE ───────────────────────────────────────────────────
  section('7. Reply to Message');

  const replyR = await rpc('fc_send_message', {
    p_conv_id: dmId, p_type: 'TEXT',
    p_content: 'This is a reply!', p_reply_to_id: msg1.id
  }, tokenB);
  if (replyR.ok && replyR.data?.id) pass('B: send reply to A\'s message', `replyToId=${replyR.data.replyToId}`);
  else fail('B: send reply', JSON.stringify(replyR.data));

  // ── 8. IMAGE MESSAGE ─────────────────────────────────────────────────────
  section('8. Image & Media Messages');

  const imgPath = `messages/${meA.id}/${Date.now()}.png`;
  const imgUp = await upload('familychat-media', imgPath, FAKE_IMG, 'image/png', tokenA);
  if (imgUp.ok) pass('A: upload image to familychat-media');
  else fail('A: image upload', JSON.stringify(imgUp.data));

  const imgUrl = publicUrl('familychat-media', imgPath);
  const imgMsgR = await rpc('fc_send_message', {
    p_conv_id: dmId, p_type: 'IMAGE',
    p_media_url: imgUrl, p_media_type: 'image/png', p_media_size: FAKE_IMG.length
  }, tokenA);
  if (imgMsgR.ok && imgMsgR.data?.id) {
    pass('A→B: send IMAGE message');
    // Verify URL is absolute (not prepended with localhost)
    if (imgMsgR.data.mediaUrl?.startsWith('https://')) pass('Image mediaUrl is absolute HTTPS URL');
    else fail('Image mediaUrl is wrong format', imgMsgR.data.mediaUrl);
  } else fail('A→B: IMAGE message', JSON.stringify(imgMsgR.data));

  // B sees image
  const msgsForImg = await rpc('fc_get_messages', { p_conv_id: dmId, p_limit: 20 }, tokenB);
  const imgInMsgs = msgsForImg.data?.find(m => m.type === 'IMAGE');
  if (imgInMsgs) pass('B: sees IMAGE message with type=IMAGE', `url=${imgInMsgs.mediaUrl?.substring(0,50)}`);
  else fail('B: IMAGE message not visible');

  // ── 9. VOICE NOTE ─────────────────────────────────────────────────────────
  section('9. Voice Note');

  const audioPath = `messages/${meA.id}/${Date.now()}.m4a`;
  const audioUp = await upload('familychat-media', audioPath, FAKE_AUDIO, 'audio/m4a', tokenA);
  if (audioUp.ok) pass('A: upload voice note to storage');
  else fail('A: voice note upload', JSON.stringify(audioUp.data));

  const audioUrl = publicUrl('familychat-media', audioPath);
  // App sends as VOICE type — RPC maps to AUDIO
  const voiceMsgR = await rpc('fc_send_message', {
    p_conv_id: dmId, p_type: 'VOICE',
    p_media_url: audioUrl, p_media_type: 'audio/m4a', p_content: '5'
  }, tokenA);
  if (voiceMsgR.ok && voiceMsgR.data?.id) {
    pass('A→B: send VOICE message');
    const storedType = voiceMsgR.data.type;
    if (storedType === 'AUDIO') pass('DB stores VOICE as AUDIO type (correct mapping)');
    else warn('Unexpected type stored', storedType);
  } else fail('A→B: VOICE message', JSON.stringify(voiceMsgR.data));

  // B sees voice note — type will be AUDIO
  const msgsWithAudio = await rpc('fc_get_messages', { p_conv_id: dmId, p_limit: 20 }, tokenB);
  const audioMsg = msgsWithAudio.data?.find(m => m.type === 'AUDIO');
  if (audioMsg) pass('B: sees AUDIO (voice note) message', `type=${audioMsg.type}, content=${audioMsg.content}`);
  else fail('B: AUDIO message not visible');

  // ── 10. FILE MESSAGE ─────────────────────────────────────────────────────
  section('10. File / Document Message');

  const filePath = `messages/${meB.id}/${Date.now()}.pdf`;
  const fileContent = Buffer.from('%PDF-1.4 fake pdf content');
  const fileUp = await upload('familychat-media', filePath, fileContent, 'application/pdf', tokenB);
  if (fileUp.ok) pass('B: upload PDF to storage');
  else fail('B: file upload', JSON.stringify(fileUp.data));

  const fileUrl = publicUrl('familychat-media', filePath);
  const fileMsgR = await rpc('fc_send_message', {
    p_conv_id: dmId, p_type: 'FILE',
    p_content: 'document.pdf', p_media_url: fileUrl,
    p_media_type: 'application/pdf', p_media_size: fileContent.length
  }, tokenB);
  if (fileMsgR.ok && fileMsgR.data?.id) pass('B→A: send FILE message');
  else fail('B→A: FILE message', JSON.stringify(fileMsgR.data));

  // ── 11. DELETE MESSAGE ────────────────────────────────────────────────────
  section('11. Delete Message');

  // Delete for me only
  const del1R = await rpc('fc_delete_message', { p_msg_id: msg2.id, p_for_everyone: false }, tokenB);
  if (del1R.ok) pass('B: delete own message (for me)');
  else fail('B: delete for me', JSON.stringify(del1R.data));

  // Delete for everyone
  const del2R = await rpc('fc_delete_message', { p_msg_id: msg1.id, p_for_everyone: true }, tokenA);
  if (del2R.ok) pass('A: delete message for everyone');
  else fail('A: delete for everyone', JSON.stringify(del2R.data));

  // Verify deleted message shows deletedForEveryone
  const msgsAfterDel = await rpc('fc_get_messages', { p_conv_id: dmId, p_limit: 20 }, tokenB);
  const deletedMsg = msgsAfterDel.data?.find(m => m.id === msg1.id);
  if (deletedMsg?.deletedForEveryone === true) pass('Deleted message has deletedForEveryone=true');
  else warn('deletedForEveryone flag not confirmed', JSON.stringify(deletedMsg));

  // ── 12. STAR MESSAGE ─────────────────────────────────────────────────────
  section('12. Star & Starred Messages');

  const replyMsg = replyR.data;
  const starR = await rpc('fc_star_message', { p_msg_id: replyMsg.id }, tokenA);
  if (starR.ok) pass('A: star a message');
  else fail('A: fc_star_message', JSON.stringify(starR.data));

  const starredR = await rpc('fc_get_starred_messages', {}, tokenA);
  if (starredR.ok && Array.isArray(starredR.data)) {
    const found = starredR.data.find(m => m.id === replyMsg.id);
    if (found) pass('A: starred message appears in fc_get_starred_messages');
    else fail('A: starred message not in list');
  } else fail('A: fc_get_starred_messages', JSON.stringify(starredR.data));

  const unstarR = await rpc('fc_unstar_message', { p_msg_id: replyMsg.id }, tokenA);
  if (unstarR.ok) pass('A: unstar message');
  else fail('A: fc_unstar_message', JSON.stringify(unstarR.data));

  // ── 13. SEARCH MESSAGES ───────────────────────────────────────────────────
  section('13. Search Messages');

  const searchMsgR = await rpc('fc_search_messages', { p_conv_id: dmId, p_query: 'Hello' }, tokenA);
  if (searchMsgR.ok && Array.isArray(searchMsgR.data)) {
    pass('A: fc_search_messages', `found ${searchMsgR.data.length} results`);
  } else fail('A: fc_search_messages', JSON.stringify(searchMsgR.data));

  // ── 14. PIN MESSAGE ───────────────────────────────────────────────────────
  section('14. Pin Message');

  const pinMsg = replyR.data;
  const pinR = await rpc('fc_pin_message', { p_conv_id: dmId, p_msg_id: pinMsg.id }, tokenA);
  if (pinR.ok) pass('A: pin a message');
  else fail('A: fc_pin_message', JSON.stringify(pinR.data));

  // ── 15. MUTE CONVERSATION ─────────────────────────────────────────────────
  section('15. Mute / Unmute Conversation');

  const muteR = await rpc('fc_mute_conversation', { p_conv_id: dmId, p_until: null }, tokenA);
  if (muteR.ok) pass('A: mute conversation');
  else fail('A: fc_mute_conversation', JSON.stringify(muteR.data));

  const unmuteR = await rpc('fc_unmute_conversation', { p_conv_id: dmId }, tokenA);
  if (unmuteR.ok) pass('A: unmute conversation');
  else fail('A: fc_unmute_conversation', JSON.stringify(unmuteR.data));

  // ── 16. GROUP CONVERSATION ────────────────────────────────────────────────
  section('16. Group Conversations');

  const groupR = await rpc('fc_create_group', {
    p_name: 'Family Group Chat', p_participant_ids: [meB.id], p_icon_url: null
  }, tokenA);
  if (!groupR.ok || !groupR.data?.id) { fail('A: create group', JSON.stringify(groupR.data)); }
  else {
    const gId = groupR.data.id;
    pass('A: create group', `id=${gId}`);

    // Both in conversation list
    const gConvsA = await rpc('fc_get_conversations', {}, tokenA);
    const gConvsB = await rpc('fc_get_conversations', {}, tokenB);
    if (gConvsA.data?.find(c => c.id === gId)) pass('A: group in conversation list');
    else fail('A: group not in list');
    if (gConvsB.data?.find(c => c.id === gId)) pass('B: group in conversation list');
    else fail('B: group not in list');

    // Send group messages
    const gMsg1 = await rpc('fc_send_message', { p_conv_id: gId, p_type: 'TEXT', p_content: 'Welcome everyone! 👋' }, tokenA);
    if (gMsg1.ok) pass('A: send message to group');
    else fail('A: group message', JSON.stringify(gMsg1.data));

    const gMsg2 = await rpc('fc_send_message', { p_conv_id: gId, p_type: 'TEXT', p_content: 'Thanks for adding me!' }, tokenB);
    if (gMsg2.ok) pass('B: reply in group');
    else fail('B: group reply', JSON.stringify(gMsg2.data));

    // Both see messages
    const gMsgs = await rpc('fc_get_messages', { p_conv_id: gId, p_limit: 10 }, tokenB);
    if (gMsgs.ok && gMsgs.data.length >= 2) pass('B: sees both group messages', `${gMsgs.data.length} msgs`);
    else fail('B: group messages', JSON.stringify(gMsgs.data));

    // Update group
    const updGR = await rpc('fc_update_group', {
      p_conv_id: gId, p_name: 'Updated Family Group', p_icon: null, p_description: 'Our family chat'
    }, tokenA);
    if (updGR.ok) pass('A: update group name/description');
    else fail('A: fc_update_group', JSON.stringify(updGR.data));

    // Add member (re-add B as a test)
    const addMemR = await rpc('fc_add_group_members', { p_conv_id: gId, p_user_ids: [meB.id] }, tokenA);
    if (addMemR.ok) pass('A: fc_add_group_members (re-add B)');
    else warn('A: fc_add_group_members', JSON.stringify(addMemR.data));

    // Get group info
    const groupInfoR = await rpc('fc_get_conversation', { p_id: gId }, tokenA);
    if (groupInfoR.ok && groupInfoR.data?.id) pass('A: fc_get_conversation (group info)');
    else fail('A: fc_get_conversation', JSON.stringify(groupInfoR.data));

    // Media gallery
    const galleryR = await rpc('fc_get_media_gallery', { p_conv_id: dmId }, tokenA);
    if (galleryR.ok && Array.isArray(galleryR.data)) pass('A: fc_get_media_gallery', `${galleryR.data.length} items`);
    else fail('A: fc_get_media_gallery', JSON.stringify(galleryR.data));
  }

  // ── 17. STATUS ────────────────────────────────────────────────────────────
  section('17. Status Updates');

  // Text status
  const txtStatusR = await rpc('fc_create_status', {
    p_type: 'TEXT', p_content: 'Having a great day! 🌟', p_bg_color: '#075E54', p_font: 'default', p_media_url: null
  }, tokenA);
  if (txtStatusR.ok && txtStatusR.data?.id) pass('A: create TEXT status');
  else fail('A: text status', JSON.stringify(txtStatusR.data));

  // Image status
  const statusImgPath = `status/${meA.id}/${Date.now()}.jpg`;
  const statusImgUp = await upload('familychat-status', statusImgPath, FAKE_IMG, 'image/jpeg', tokenA);
  if (statusImgUp.ok) {
    pass('A: upload status image to familychat-status');
    const imgStatusR = await rpc('fc_create_status', {
      p_type: 'IMAGE', p_media_url: publicUrl('familychat-status', statusImgPath)
    }, tokenA);
    if (imgStatusR.ok && imgStatusR.data?.id) pass('A: create IMAGE status');
    else fail('A: image status', JSON.stringify(imgStatusR.data));
  } else fail('A: status image upload', JSON.stringify(statusImgUp.data));

  // B views statuses
  const statusesR = await rpc('fc_get_statuses', {}, tokenB);
  if (statusesR.ok && Array.isArray(statusesR.data)) {
    pass('B: fc_get_statuses', `${statusesR.data.length} statuses visible`);
    // fc_get_statuses returns [{ user, userId, statuses: [{id,...}] }]
    const firstGroup = statusesR.data.find(g => g.statuses?.length > 0);
    if (firstGroup) {
      const sId = firstGroup.statuses[0].id;
      const viewR = await rpc('fc_view_status', { p_status_id: sId }, tokenB);
      if (viewR.ok) pass('B: view A\'s status');
      else fail('B: fc_view_status', JSON.stringify(viewR.data));

      const viewsR = await rpc('fc_get_status_views', { p_status_id: sId }, tokenA);
      if (viewsR.ok && Array.isArray(viewsR.data)) pass('A: get status view count', `${viewsR.data.length} views`);
      else fail('A: fc_get_status_views', JSON.stringify(viewsR.data));
    } else {
      fail('B: find status to view', 'no groups with statuses found');
    }
  } else fail('B: fc_get_statuses', JSON.stringify(statusesR.data));

  // Delete status
  if (txtStatusR.data?.id) {
    const delStR = await rpc('fc_delete_status', { p_status_id: txtStatusR.data.id }, tokenA);
    if (delStR.ok) pass('A: delete status');
    else fail('A: fc_delete_status', JSON.stringify(delStR.data));
  }

  // ── 18. PRIVACY SETTINGS ─────────────────────────────────────────────────
  section('18. Privacy & Notification Settings');

  const privacyR = await rpc('fc_update_privacy', {
    p_last_seen: 'contacts', p_avatar_privacy: 'everyone', p_status_privacy: 'contacts'
  }, tokenA);
  if (privacyR.ok) pass('A: update privacy settings');
  else fail('A: fc_update_privacy', JSON.stringify(privacyR.data));

  const notifR = await rpc('fc_update_notifications', {
    p_messages: true, p_calls: true, p_groups: true
  }, tokenA);
  if (notifR.ok) pass('A: update notification settings');
  else fail('A: fc_update_notifications', JSON.stringify(notifR.data));

  // ── 19. PUSH TOKEN ────────────────────────────────────────────────────────
  section('19. Push Token');

  const pushR = await rpc('fc_update_push_token', { p_token: 'ExponentPushToken[test-fake-token-123]' }, tokenA);
  if (pushR.ok) pass('A: register push token');
  else fail('A: fc_update_push_token', JSON.stringify(pushR.data));

  // ── 20. LASTMESSAGE STRUCTURE CHECK ──────────────────────────────────────
  section('20. lastMessage Object Structure (ChatsScreen renders this)');

  const finalConvs = await rpc('fc_get_conversations', {}, tokenA);
  if (finalConvs.ok) {
    for (const c of finalConvs.data) {
      if (c.lastMessage) {
        const lm = c.lastMessage;
        const hasType = 'type' in lm;
        const hasContent = 'content' in lm || lm.type !== 'TEXT';
        const hasDeletedFlag = 'deletedForEveryone' in lm;
        if (hasType && hasDeletedFlag) pass(`Conversation "${c.name || '(DM)'}": lastMessage structure OK`, `type=${lm.type}`);
        else fail(`Conversation "${c.name || '(DM)'}": lastMessage missing fields`, JSON.stringify(lm));
      } else {
        warn(`Conversation "${c.name || '(DM)'}": no lastMessage yet`);
      }
    }
  }

  // ── FINAL SUMMARY ─────────────────────────────────────────────────────────
  console.log('\n╔══════════════════════════════════════════════════╗');
  console.log(`║  RESULTS: ${passed} passed  |  ${warnings} warnings  |  ${failed} failed     `.padEnd(51) + '║');
  console.log('╚══════════════════════════════════════════════════╝');

  if (failed > 0) {
    console.log('\n🔴 FAILURES TO FIX BEFORE BUILDING:');
    results.filter(r => r.status === '❌').forEach(r => console.log(`   • ${r.label}: ${r.detail}`));
  }
  if (warnings > 0) {
    console.log('\n🟡 WARNINGS (non-blocking):');
    results.filter(r => r.status === '⚠️').forEach(r => console.log(`   • ${r.label}: ${r.detail}`));
  }
  if (failed === 0) {
    console.log('\n🟢 All critical tests passed — safe to build!\n');
  } else {
    process.exit(1);
  }
}

main().catch(e => { console.error('\n💥 Fatal error:', e.message); process.exit(1); });
