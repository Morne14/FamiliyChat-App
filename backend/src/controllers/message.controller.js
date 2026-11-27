const { PrismaClient } = require('@prisma/client');
const { sendMessageNotification } = require('../services/push.service');
const { getFileUrl } = require('../middleware/upload');

const prisma = new PrismaClient();

const messageInclude = {
  sender: { select: { id: true, name: true, avatar: true } },
  replyTo: {
    select: {
      id: true, content: true, type: true, mediaUrl: true,
      sender: { select: { id: true, name: true } },
    },
  },
  statuses: true,
};

// deletedFor is a String[] array in PostgreSQL
const isDeletedFor = (msg, userId) => Array.isArray(msg.deletedFor) && msg.deletedFor.includes(userId);

const getMessages = async (req, res) => {
  const { conversationId } = req.params;
  const userId = req.user.id;
  const { cursor, limit = 40 } = req.query;

  const participant = await prisma.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
  });
  if (!participant || participant.leftAt) return res.status(403).json({ error: 'Not a participant' });

  const where = { conversationId };
  if (cursor) where.createdAt = { lt: new Date(cursor) };

  const all = await prisma.message.findMany({
    where,
    include: messageInclude,
    orderBy: { createdAt: 'desc' },
    take: parseInt(limit) * 2, // fetch extra to account for filtered ones
  });

  const messages = all.filter((m) => !isDeletedFor(m, userId)).slice(0, parseInt(limit));
  res.json(messages.reverse());
};

const sendMessage = async (req, res) => {
  const { conversationId } = req.params;
  const userId = req.user.id;
  const { type = 'TEXT', content, replyToId, isForwarded } = req.body;

  const participant = await prisma.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
  });
  if (!participant || participant.leftAt) return res.status(403).json({ error: 'Not a participant' });

  const messageData = {
    conversationId,
    senderId: userId,
    type,
    content,
    replyToId: replyToId || null,
    isForwarded: isForwarded || false,
  };

  if (req.file) {
    messageData.mediaUrl = getFileUrl(req.file);
    messageData.mediaType = req.file.mimetype;
    messageData.mediaSize = req.file.size;
  }

  const message = await prisma.message.create({
    data: messageData,
    include: messageInclude,
  });

  await prisma.conversation.update({
    where: { id: conversationId },
    data: {
      lastMessage: type === 'TEXT' ? content : `[${type.toLowerCase()}]`,
      lastMessageAt: new Date(),
    },
  });

  const otherParticipants = await prisma.conversationParticipant.findMany({
    where: { conversationId, userId: { not: userId }, leftAt: null },
    include: { user: { select: { pushToken: true, name: true, notifyMessages: true } } },
  });

  await prisma.messageStatus.createMany({
    data: otherParticipants.map((p) => ({
      messageId: message.id,
      userId: p.userId,
      deliveredAt: new Date(),
    })),
  });

  const io = req.app.get('io');
  io.to(`conversation:${conversationId}`).emit('new_message', message);

  const sender = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
  const preview = type === 'TEXT' ? content?.slice(0, 100) : `Sent a ${type.toLowerCase()}`;

  for (const p of otherParticipants) {
    if (p.user.pushToken && p.user.notifyMessages) {
      sendMessageNotification(p.user.pushToken, sender.name, preview, {
        conversationId, messageId: message.id,
      }).catch(() => {});
    }
  }

  res.status(201).json(message);
};

const markRead = async (req, res) => {
  const { conversationId } = req.params;
  const userId = req.user.id;
  const { messageIds } = req.body;

  await prisma.messageStatus.updateMany({
    where: { messageId: { in: messageIds }, userId, readAt: null },
    data: { readAt: new Date() },
  });

  const io = req.app.get('io');
  io.to(`conversation:${conversationId}`).emit('messages_read', { userId, messageIds, conversationId });

  res.json({ success: true });
};

const deleteMessage = async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;
  const { forEveryone } = req.body;

  const message = await prisma.message.findUnique({ where: { id } });
  if (!message) return res.status(404).json({ error: 'Message not found' });

  if (forEveryone) {
    if (message.senderId !== userId) {
      return res.status(403).json({ error: 'Can only delete your own messages for everyone' });
    }
    await prisma.message.update({
      where: { id },
      data: { deletedForEveryone: true, content: null, mediaUrl: null },
    });
    const io = req.app.get('io');
    io.to(`conversation:${message.conversationId}`).emit('message_deleted', {
      messageId: id, forEveryone: true, conversationId: message.conversationId,
    });
  } else {
    if (!(message.deletedFor || []).includes(userId)) {
      await prisma.message.update({
        where: { id },
        data: { deletedFor: { push: userId } },
      });
    }
  }

  res.json({ success: true });
};

const pinMessage = async (req, res) => {
  const { conversationId, messageId } = req.params;
  const userId = req.user.id;

  const participant = await prisma.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
  });
  if (!participant || participant.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Admin required to pin messages' });
  }

  await prisma.pinnedMessage.upsert({
    where: { conversationId_messageId: { conversationId, messageId } },
    update: {},
    create: { conversationId, messageId, pinnedBy: userId },
  });

  res.json({ success: true });
};

const unpinMessage = async (req, res) => {
  const { conversationId, messageId } = req.params;
  await prisma.pinnedMessage.deleteMany({ where: { conversationId, messageId } });
  res.json({ success: true });
};

const starMessage = async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  // Verify the message exists and the user is a participant in its conversation
  const message = await prisma.message.findUnique({ where: { id }, select: { conversationId: true } });
  if (!message) return res.status(404).json({ error: 'Message not found' });

  const participant = await prisma.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId: message.conversationId, userId } },
  });
  if (!participant) return res.status(403).json({ error: 'Not a participant in this conversation' });

  await prisma.starredMessage.upsert({
    where: { userId_messageId: { userId, messageId: id } },
    update: {},
    create: { userId, messageId: id },
  });

  res.json({ success: true });
};

const unstarMessage = async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  const message = await prisma.message.findUnique({ where: { id }, select: { conversationId: true } });
  if (!message) return res.status(404).json({ error: 'Message not found' });

  const participant = await prisma.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId: message.conversationId, userId } },
  });
  if (!participant) return res.status(403).json({ error: 'Not a participant in this conversation' });

  await prisma.starredMessage.deleteMany({ where: { userId, messageId: id } });
  res.json({ success: true });
};

const searchMessages = async (req, res) => {
  const { conversationId } = req.params;
  const { q } = req.query;
  const userId = req.user.id;

  if (!q || q.length < 2) return res.json([]);

  const participant = await prisma.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
  });
  if (!participant) return res.status(403).json({ error: 'Not a participant' });

  const messages = await prisma.message.findMany({
    where: { conversationId, content: { contains: q, mode: 'insensitive' }, deletedForEveryone: false },
    include: { sender: { select: { id: true, name: true, avatar: true } } },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });

  res.json(messages);
};

module.exports = {
  getMessages, sendMessage, markRead, deleteMessage,
  pinMessage, unpinMessage, starMessage, unstarMessage, searchMessages,
};
