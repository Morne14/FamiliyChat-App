const { PrismaClient } = require('@prisma/client');
const { getFileUrl } = require('../middleware/upload');

const prisma = new PrismaClient();

const safeUserSelect = {
  id: true, name: true, email: true, avatar: true, about: true,
  role: true, isChild: true, lastSeen: true,
  privacyLastSeen: true, privacyAvatar: true, privacyStatus: true,
  notifyMessages: true, notifyCalls: true, notifyGroups: true,
};

const getMe = async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
    select: safeUserSelect,
  });
  res.json(user);
};

const updateMe = async (req, res) => {
  const { name, about } = req.body;
  const data = {};
  if (name) data.name = name;
  if (about !== undefined) data.about = about;
  if (req.file) data.avatar = getFileUrl(req.file);

  const user = await prisma.user.update({
    where: { id: req.user.id },
    data,
    select: safeUserSelect,
  });
  res.json(user);
};

const updatePrivacy = async (req, res) => {
  const { privacyLastSeen, privacyAvatar, privacyStatus } = req.body;
  const data = {};
  if (privacyLastSeen) data.privacyLastSeen = privacyLastSeen;
  if (privacyAvatar) data.privacyAvatar = privacyAvatar;
  if (privacyStatus) data.privacyStatus = privacyStatus;

  const user = await prisma.user.update({
    where: { id: req.user.id },
    data,
    select: safeUserSelect,
  });
  res.json(user);
};

const updateNotifications = async (req, res) => {
  const { notifyMessages, notifyCalls, notifyGroups } = req.body;
  const user = await prisma.user.update({
    where: { id: req.user.id },
    data: { notifyMessages, notifyCalls, notifyGroups },
    select: safeUserSelect,
  });
  res.json(user);
};

const updatePushToken = async (req, res) => {
  const { pushToken } = req.body;
  await prisma.user.update({ where: { id: req.user.id }, data: { pushToken } });
  res.json({ success: true });
};

const searchUsers = async (req, res) => {
  const { q } = req.query;
  if (!q || q.length < 2) return res.json([]);

  const users = await prisma.user.findMany({
    where: {
      isActive: true,
      id: { not: req.user.id },
      OR: [
        { name: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
      ],
    },
    select: { id: true, name: true, email: true, avatar: true, about: true, isChild: true },
    take: 20,
  });
  res.json(users);
};

const getUserById = async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.params.id },
    select: { id: true, name: true, avatar: true, about: true, lastSeen: true,
              privacyLastSeen: true, privacyAvatar: true, role: true },
  });
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json(user);
};

const getStarredMessages = async (req, res) => {
  const starred = await prisma.starredMessage.findMany({
    where: { userId: req.user.id },
    include: {
      message: {
        include: {
          sender: { select: { id: true, name: true, avatar: true } },
          conversation: { select: { id: true, name: true, isGroup: true } },
        },
      },
    },
    orderBy: { starredAt: 'desc' },
  });
  res.json(starred);
};

module.exports = {
  getMe, updateMe, updatePrivacy, updateNotifications,
  updatePushToken, searchUsers, getUserById, getStarredMessages,
};
