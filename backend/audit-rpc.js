// Exercises every fc_* function as real users inside ONE transaction that is rolled back at the end.
const { Client } = require('pg');
if (!process.env.FC_DB_URL) { console.error('Set FC_DB_URL to the database connection string first.'); process.exit(1); }
const c = new Client({ connectionString: process.env.FC_DB_URL, ssl: { rejectUnauthorized: false } });
const results = [];
let sp = 0;
const asUser = async (uid) => {
  await c.query('reset role');
  await c.query('set local role authenticated');
  await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: uid, role: 'authenticated' })]);
};
// run one step in a savepoint so an expected/unexpected error doesn't poison the transaction
const t = async (name, fn, { fails = false } = {}) => {
  const s = 'sp' + (++sp);
  await c.query('savepoint ' + s);
  try {
    const out = await fn();
    if (fails) { results.push(['FAIL', name, 'should have been refused but succeeded']); await c.query('rollback to ' + s); return out; }
    results.push(['PASS', name]);
    await c.query('release ' + s);
    return out;
  } catch (e) {
    await c.query('rollback to ' + s);
    if (fails) { results.push(['PASS', name + '  (correctly refused: ' + e.message.slice(0, 50) + ')']); return null; }
    results.push(['FAIL', name, e.message.slice(0, 160)]);
    return null;
  }
};
const q = async (sql, args = []) => (await c.query(sql, args)).rows[0];
const call = async (fn, ...args) => (await q(`select public.${fn}(${args.map((_, i) => '$' + (i + 1)).join(',')}) r`, args)).r;
const expect = (cond, msg) => { if (!cond) throw new Error('assertion: ' + msg); };

(async () => {
  await c.connect();
  const us = (await c.query(`select id,name,role from familychat."User" where "isActive" order by (role='ADMIN') desc, name`)).rows;
  const A = us[0], B = us[1], C = us[2];
  console.log('users:', us.map((u) => u.name + '(' + u.role + ')').join(', '));
  await c.query('begin');

  await asUser(A.id);
  await t('fc_health', async () => expect(await call('fc_health'), 'health'));
  await t('fc_get_me', async () => { const m = await call('fc_get_me'); expect(m && m.id === A.id, 'me.id'); });
  await t('fc_update_last_seen', () => call('fc_update_last_seen'));
  await t('fc_update_push_token', () => call('fc_update_push_token', 'ExponentPushToken[test]'));

  // ---- chats
  let dm, group;
  await t('fc_get_or_create_dm', async () => { dm = (await call('fc_get_or_create_dm', B.id)).id; expect(dm, 'dm id'); expect((await call('fc_get_or_create_dm', B.id)).id === dm, 'same dm twice'); });
  await t('fc_get_or_create_dm with yourself is refused', () => call('fc_get_or_create_dm', A.id), { fails: true });
  await t('fc_create_group', async () => { group = (await call('fc_create_group', 'AUDIT group', [B.id, C.id], null)).id; expect(group, 'group id'); });
  await t('fc_get_conversation', async () => { const g = await call('fc_get_conversation', group); expect(g.participants.length === 3, '3 participants'); });
  await t('fc_get_conversations lists them', async () => { const l = await call('fc_get_conversations'); expect(l.some((x) => x.id === group) && l.some((x) => x.id === dm), 'both listed'); });

  // ---- messages of every type
  const ids = {};
  await t('send TEXT', async () => { ids.text = (await call('fc_send_message', group, 'TEXT', 'hello group', null, null, null, null, null, false)).id; expect(ids.text, 'id'); });
  await t('send IMAGE', async () => { ids.img = (await call('fc_send_message', group, 'IMAGE', null, 'https://x.supabase.co/storage/v1/object/public/familychat-media/messages/u/1.jpg', 'image/jpeg', 1000, null, null, false)).id; expect(ids.img, 'id'); });
  await t('send AUDIO (voice note)', async () => { ids.aud = (await call('fc_send_message', group, 'AUDIO', '14', 'https://x.supabase.co/storage/v1/object/public/familychat-media/messages/u/1.m4a', 'audio/m4a', 500, 14, null, false)).id; expect(ids.aud, 'id'); });
  await t('send VIDEO', async () => { ids.vid = (await call('fc_send_message', group, 'VIDEO', null, 'https://x/y.mp4', 'video/mp4', 9000, null, null, false)).id; expect(ids.vid, 'id'); });
  await t('send FILE', async () => { ids.file = (await call('fc_send_message', group, 'FILE', 'doc.pdf', 'https://x/doc.pdf', 'application/pdf', 100, null, null, false)).id; expect(ids.file, 'id'); });
  await t('send forwarded', async () => { const m = await call('fc_send_message', dm, 'TEXT', 'fwd', null, null, null, null, null, true); expect(m.id, 'id'); });
  await t('VOICE type is rejected or accepted consistently', async () => { await call('fc_send_message', group, 'VOICE', '5', 'https://x/v.m4a', 'audio/m4a', 1, 5, null, false); });

  await asUser(B.id);
  await t('reply (B replies to A)', async () => { ids.reply = (await call('fc_send_message', group, 'TEXT', 'a reply', null, null, null, null, ids.text, false)).id; expect(ids.reply, 'id'); });
  await t('fc_get_messages returns the reply link', async () => { const m = await call('fc_get_messages', group, null, 50); const r = m.find((x) => x.id === ids.reply); expect(r, 'reply present'); expect(r.replyToId === ids.text || (r.replyTo && r.replyTo.id === ids.text), 'replyTo set'); });
  await t('pagination (limit 2 + cursor)', async () => { const p1 = await call('fc_get_messages', group, null, 2); expect(p1.length === 2, 'page 1 has 2'); const oldest = p1[0].createdAt; const p2 = await call('fc_get_messages', group, oldest, 2); expect(!p2.some((x) => p1.some((y) => y.id === x.id)), 'page 2 does not overlap page 1 (test messages share one timestamp, so it may be empty)'); });
  await t('unread count then mark read', async () => {
    let conv = (await call('fc_get_conversations')).find((x) => x.id === group); expect(conv.unreadCount >= 5, 'B has unread, got ' + conv.unreadCount);
    await call('fc_mark_messages_read', group, [ids.text, ids.img, ids.aud, ids.vid, ids.file]);
    conv = (await call('fc_get_conversations')).find((x) => x.id === group); expect(conv.unreadCount < 5, 'unread dropped, now ' + conv.unreadCount);
  });
  await t('react', async () => { await call('fc_react_to_message', ids.text, '👍'); const m = (await call('fc_get_messages', group, null, 50)).find((x) => x.id === ids.text); expect((m.reactions || []).length === 1, 'one reaction'); });
  await t('react again same emoji toggles off', async () => { await call('fc_react_to_message', ids.text, '👍'); const m = (await call('fc_get_messages', group, null, 50)).find((x) => x.id === ids.text); expect((m.reactions || []).length === 0, 'reaction removed'); });
  await t('B cannot edit A\'s message', () => call('fc_edit_message', ids.text, 'hacked'), { fails: true });
  await t('B asking to delete the message for everyone is ignored (message survives)', async () => { await call('fc_delete_message', ids.text, true); const m = (await call('fc_get_messages', group, null, 50)).find((x) => x.id === ids.text); expect(m && !m.deletedForEveryone, 'message must NOT be deleted'); });
  await t('B deletes A\'s message for themselves only', async () => { await call('fc_delete_message', ids.file, false); const m = await call('fc_get_messages', group, null, 50); expect(!m.some((x) => x.id === ids.file), 'hidden for B'); });
  await t('star / get starred / unstar', async () => { await call('fc_star_message', ids.text); const s = await call('fc_get_starred_messages'); expect(s.some((x) => x.id === ids.text), 'starred listed'); await call('fc_unstar_message', ids.text); const s2 = await call('fc_get_starred_messages'); expect(!s2.some((x) => x.id === ids.text), 'unstarred'); });
  await t('pin / get pinned / unpin', async () => { await call('fc_pin_message', group, ids.text); const p = await call('fc_get_pinned_messages', group); expect(p.length === 1, 'pinned listed'); await call('fc_unpin_message', group, ids.text); expect((await call('fc_get_pinned_messages', group)).length === 0, 'unpinned'); });
  await t('fc_search_messages', async () => { const r = await call('fc_search_messages', group, 'hello'); expect(r.length >= 1, 'found'); });
  await t('fc_search_users', async () => { const r = await call('fc_search_users', A.name.slice(0, 3)); expect(r.length >= 1, 'found'); });
  await t('fc_get_media_gallery', async () => { const g = await call('fc_get_media_gallery', group); expect(g.length >= 1, 'has media'); });
  await t('mute / unmute', async () => { await call('fc_mute_conversation', group, null); let l = (await call('fc_get_conversations')).find((x) => x.id === group); expect(l.isMuted === true, 'muted'); await call('fc_unmute_conversation', group); l = (await call('fc_get_conversations')).find((x) => x.id === group); expect(!l.isMuted, 'unmuted'); });
  await t('archive / unarchive', async () => { await call('fc_archive_conversation', group); let l = (await call('fc_get_conversations')).find((x) => x.id === group); expect(l && l.isArchived === true, 'archived'); await call('fc_unarchive_conversation', group); l = (await call('fc_get_conversations')).find((x) => x.id === group); expect(!l.isArchived, 'unarchived'); });

  // ---- own message edit/delete by the sender
  await asUser(A.id);
  await t('A edits own message', async () => { await call('fc_edit_message', ids.text, 'hello edited'); const m = (await call('fc_get_messages', group, null, 50)).find((x) => x.id === ids.text); expect(m.content === 'hello edited', 'edited'); });
  await t('A deletes own message for everyone', async () => { await call('fc_delete_message', ids.vid, true); const m = (await call('fc_get_messages', group, null, 50)).find((x) => x.id === ids.vid); expect(m.deletedForEveryone === true, 'deleted flag'); });

  // ---- group admin rules
  await t('B (non-admin) cannot rename group', async () => { await asUser(B.id); await call('fc_update_group', group, 'Hacked', null, null); }, { fails: true });
  await asUser(A.id);
  await t('A renames group + description', async () => { const g = await call('fc_update_group', group, 'AUDIT renamed', null, 'about'); expect((g.name || '') === 'AUDIT renamed', 'renamed'); });
  await t('B cannot add members', async () => { await asUser(B.id); await call('fc_add_group_members', group, [C.id]); }, { fails: true });
  await asUser(A.id);
  await t('A promotes B to group admin', async () => { await call('fc_set_group_admin', group, B.id, true); });
  await t('A removes C from group', async () => { await call('fc_remove_group_member', group, C.id); const g = await call('fc_get_conversation', group); expect(!g.participants.some((p) => p.userId === C.id && !p.leftAt), 'C gone'); });
  await t('A adds C back', async () => { await call('fc_add_group_members', group, [C.id]); });

  // ---- profile & privacy
  await asUser(B.id);
  await t('fc_update_profile + read back', async () => { await call('fc_update_profile', 'Audit Name', 'audit about', null); const m = await call('fc_get_me'); expect(m.name === 'Audit Name' && m.about === 'audit about', 'saved'); });
  await t('fc_update_privacy', async () => { await call('fc_update_privacy', 'nobody', 'contacts', 'everyone'); });
  await t('fc_update_notifications', async () => { await call('fc_update_notifications', false, true, false); const m = await call('fc_get_me'); expect(m.notifyMessages === false && m.notifyGroups === false, 'saved'); });
  await t('block / get blocked / unblock', async () => { await call('fc_block_user', C.id); const b = await call('fc_get_blocked_users'); expect(b.length >= 1, 'listed'); await call('fc_unblock_user', C.id); });

  // ---- status
  let st;
  await asUser(A.id);
  await t('create TEXT status', async () => { st = (await call('fc_create_status', 'TEXT', 'audit status', '#075E54', null, null)).id; expect(st, 'id'); });
  await asUser(C.id);
  await t('C sees and views A\'s status', async () => { const l = await call('fc_get_statuses'); expect(JSON.stringify(l).includes(st), 'listed for C'); await call('fc_view_status', st); });
  await asUser(A.id);
  await t('A sees who viewed', async () => { const v = await call('fc_get_status_views', st); expect(v.length >= 1, 'has a viewer'); });
  await t('delete status', () => call('fc_delete_status', st));

  // ---- admin
  await t('fc_admin_list_users (admin)', async () => { const l = await call('fc_admin_list_users'); expect(l.length >= 3, 'lists family'); });
  await t('fc_admin_set_role + set_active (admin)', async () => { await call('fc_admin_set_role', C.id, 'ADMIN'); await call('fc_admin_set_role', C.id, 'MEMBER'); await call('fc_admin_set_active', C.id, false); await call('fc_admin_set_active', C.id, true); });
  await asUser(C.id);
  await t('fc_admin_list_users refused for non-admin', () => call('fc_admin_list_users'), { fails: true });
  await t('fc_admin_set_active refused for non-admin', () => call('fc_admin_set_active', B.id, false), { fails: true });

  // ---- saved messages + delete
  await asUser(A.id);
  await t('saved messages: create + send + same id twice', async () => { const s = (await call('fc_get_or_create_saved')).id; expect((await call('fc_get_or_create_saved')).id === s, 'same'); await call('fc_send_message', s, 'TEXT', 'note', null, null, null, null, null, false); });
  await t('saved messages: others cannot be added', async () => { const s = (await call('fc_get_or_create_saved')).id; await call('fc_add_group_members', s, [B.id]); }, { fails: true });
  await t('fc_delete_conversation', async () => { await call('fc_delete_conversation', dm); });

  await c.query('reset role');
  await c.query('rollback');
  await c.end();
  const fails = results.filter((r) => r[0] === 'FAIL');
  results.forEach((r) => console.log(r[0] + '  ' + r[1] + (r[2] ? '\n        -> ' + r[2] : '')));
  console.log(`\n${results.length - fails.length}/${results.length} passed, ${fails.length} failed`);
})().catch(async (e) => { console.error('HARNESS ERROR', e.message); try { await c.query('rollback'); await c.end(); } catch {} process.exit(1); });
