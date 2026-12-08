// Removes the throwaway test account's Jarvis test data and switches the account off again.
const { Client } = require('pg');
(async () => {
  const c = new Client({ connectionString: process.env.DIRECT_URL.split('?')[0], ssl: { rejectUnauthorized: false } });
  await c.connect();
  const Z = 'e17db99b-4fec-486f-9a26-36d0da22f08e';
  const ev = await c.query(`delete from familychat."CalendarEvent" where "createdBy"=$1 or title like 'ZZ %test%'`, [Z]).catch(async () => c.query(`delete from familychat."CalendarEvent" where title like 'ZZ %test%'`));
  const convs = (await c.query(`select cp."conversationId" id from familychat."ConversationParticipant" cp join familychat."ConversationParticipant" j on j."conversationId"=cp."conversationId" and j."userId"='jarvis' where cp."userId"=$1`, [Z])).rows.map((r) => r.id);
  for (const t of ['JarvisAction', 'JarvisJob', 'JarvisMemory', 'JarvisReminder', 'JarvisSettings']) await c.query(`delete from familychat."${t}" where "userId"=$1`, [Z]);
  for (const id of convs) {
    await c.query(`delete from familychat."Message" where "conversationId"=$1`, [id]);
    await c.query(`delete from familychat."ConversationParticipant" where "conversationId"=$1`, [id]);
    await c.query(`delete from familychat."Conversation" where id=$1`, [id]);
  }
  await c.query(`update familychat."User" set "isActive"=false where id=$1`, [Z]);
  console.log(`events ${ev.rowCount}, jarvis chats ${convs.length}, zz inactive`);
  await c.end();
})();
