const { PrismaClient } = require('@prisma/client');
const { getFileUrl } = require('../middleware/upload');

const prisma = new PrismaClient();

const participantInclude = {
  user: { select: { id: true, name: true, avatar: true, about: true, lastSeen: true, isChild: true } },
};

const getConversations = async (req, res) => {
  const userId = req.user.id;

  const participations = await prisma.conversationParticipant.findMany({
    where: { userId, leftAt: null },
    include: {
      conversation: {
        include: {
          participants: { where: { leftAt: null }, include: participantInclude },
          messages: {
            where: { deletedForEveryone: false },
            orderBy: { createdAt: 'desc' },
            take: 1,
            include: { sender: { select: { id: true, name: true } } },
          },
          mutedBy: { where: { userId } },
        },
      },
    },
    orderBy: { conversation: { lastMessageAt: 'desc' } },
  });

  const conversations = await Promise.all(
    participations.map(async (p) => {
      const conv = p.conversation;
      const unreadCount = await prisma.message.count({
        where: {
          conversationId: conv.id,
          senderId: { not: userId },
          deletedForEveryone: false,
          statuses: { none: { userId, readAt: { not: null } } },
        },
      });

      return {
        ...conv,
        myRole: p.role,
        isMuted: conv.mutedBy.length > 0,
        unreadCount,
        lastMessage: conv.messages[0] || null,
        messages: undefined,
        mutedBy: undefined,
      };
    })
  );

  res.json(conversations);
};

const getOrCreateDM = async (req, res) => {
  const userId = req.user.id;
  const { participantId } = req.body;

  if (!participantId) return res.status(400).json({ error: 'participantId required' });
  if (participantId === userId) return res.status(400).json({ error: 'Cannot chat with yourself' });

  // Child contact approval check
  if (req.user.isChild) {
    const approved = await prisma.childContactApproval.findUnique({
      where: { childId_contactId: { childId: userId, contactId: participantId } },
    });
    if (!approved) return res.status(403).json({ error: 'Contact not approved by admin' });
  }

  const existing = await prisma.conversation.findFirst({
    where: {
      isGroup: false,
      participants: { every: { userId: { in: [userId, participantId] }, leftAt: null } },
      AND: [
        { participants: { some: { userId } } },
        { participants: { some: { userId: participantId } } },
      ],
    },
    include: { participants: { include: participantInclude } },
  });

  if (existing) return res.json(existing);

  const conversation = await prisma.conversation.create({
    data: {
      isGroup: false,
      participants: {
        create: [
          { userId, role: 'ADMIN' },
          { userId: participantId, role: 'MEMBER' },
        ],
      },
    },
    include: { participants: { include: participantInclude } },
  });

  res.status(201).json(conversation);
};

const createGroup = async (req, res) => {
  const userId = req.user.id;
  const { name, participantIds } = req.body;
  const icon = getFileUrl(req.file);

  const allIds = [...new Set([userId, ...participantIds])];

  const group = await prisma.conversation.create({
    data: {
      isGroup: true,
      name,
      icon,
      createdBy: userId,
      participants: {
        create: allIds.map((id) => ({
          userId: id,
          role: id === userId ? 'ADMIN' : 'MEMBER',
        })),
      },
    },
    include: { participants: { include: participantInclude } },
  });

  res.status(201).json(group);
};

const getConversation = async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  const participant = await prisma.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId: id, userId } },
  });
  if (!participant) return res.status(403).json({ error: 'Not a participant' });

  const conversation = await prisma.conversation.findUnique({
    where: { id },
    include: {
      participants: { where: { leftAt: null }, include: participantInclude },
      pinnedMessages: {
        include: { message: { include: { sender: { select: { id: true, name: true } } } } },
        orderBy: { pinnedAt: 'desc' },
      },
    },
  });

  res.json(conversation);
};

const updateGroup = async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  const participant = await prisma.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId: id, userId } },
  });
  if (!participant || participant.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Group admin required' });
  }

  const { name, description } = req.body;
  const data = {};
  if (name) data.name = name;
  if (description !== undefined) data.description = description;
  if (req.file) data.icon = getFileUrl(req.file);

  const conversation = await prisma.conversation.update({
    where: { id },
    data,
    include: { participants: { include: participantInclude } },
  });

  res.json(conversation);
};

const addMembers = async (req, res) => {
  const { id } = req.params;
  const { userIds } = req.body;
  const userId = req.user.id;

  const participant = await prisma.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId: id, userId } },
  });
  if (!participant || participant.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Group admin required' });
  }

  const existing = await prisma.conversationParticipant.findMany({
    where: { conversationId: id, userId: { in: userIds } },
    select: { userId: true },
  });
  const existingIds = new Set(existing.map((p) => p.userId));
  const newIds = userIds.filter((uid) => !existingIds.has(uid));
  if (newIds.length > 0) {
    await prisma.conversationParticipant.createMany({
      data: newIds.map((uid) => ({ conversationId: id, userId: uid, role: 'MEMBER' })),
    });
  }

  res.json({ success: true });
};

const removeMember = async (req, res) => {
  const { id, userId: targetId } = req.params;
  const userId = req.user.id;

  const requester = await prisma.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId: id, userId } },
  });
  if (!requester || (requester.role !== 'ADMIN' && userId !== targetId)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  await prisma.conversationParticipant.update({
    where: { conversationId_userId: { conversationId: id, userId: targetId } },
    data: { leftAt: new Date() },
  });

  res.json({ success: true });
};

const promoteMember = async (req, res) => {
  const { id, userId: targetId } = req.params;
  const userId = req.user.id;

  const requester = await prisma.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId: id, userId } },
  });
  if (!requester || requester.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Group admin required' });
  }

  await prisma.conversationParticipant.update({
    where: { conversationId_userId: { conversationId: id, userId: targetId } },
    data: { role: 'ADMIN' },
  });

  res.json({ success: true });
};

const muteConversation = async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;
  const { mutedUntil } = req.body;

  await prisma.mutedConversation.upsert({
    where: { userId_conversationId: { userId, conversationId: id } },
    update: { mutedUntil: mutedUntil ? new Date(mutedUntil) : null },
    create: { userId, conversationId: id, mutedUntil: mutedUntil ? new Date(mutedUntil) : null },
  });

  res.json({ success: true });
};

const unmuteConversation = async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  await prisma.mutedConversation.deleteMany({
    where: { userId, conversationId: id },
  });

  res.json({ success: true });
};

const getMediaGallery = async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  const participant = await prisma.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId: id, userId } },
  });
  if (!participant) return res.status(403).json({ error: 'Not a participant' });

  const media = await prisma.message.findMany({
    where: {
      conversationId: id,
      type: { in: ['IMAGE', 'VIDEO'] },
      deletedForEveryone: false,
    },
    select: {
      id: true, type: true, mediaUrl: true, mediaType: true, createdAt: true,
      sender: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  res.json(media);
};

module.exports = {
  getConversations, getOrCreateDM, createGroup, getConversation,
  updateGroup, addMembers, removeMember, promoteMember,
  muteConversation, unmuteConversation, getMediaGallery,
};
