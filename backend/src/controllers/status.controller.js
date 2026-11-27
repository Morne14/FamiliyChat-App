const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

const getStatuses = async (req, res) => {
  const userId = req.user.id;
  const now = new Date();

  // Get all active users to show statuses for
  const statuses = await prisma.status.findMany({
    where: { expiresAt: { gt: now } },
    include: {
      user: { select: { id: true, name: true, avatar: true } },
      views: { where: { viewerId: userId } },
    },
    orderBy: { createdAt: 'desc' },
  });

  // Group by user, put own statuses first
  const grouped = {};
  for (const status of statuses) {
    const uid = status.user.id;
    if (!grouped[uid]) {
      grouped[uid] = {
        user: status.user,
        statuses: [],
        hasUnviewed: false,
        isOwn: uid === userId,
      };
    }
    const viewed = status.views.length > 0;
    grouped[uid].statuses.push({ ...status, viewed });
    if (!viewed && uid !== userId) grouped[uid].hasUnviewed = true;
  }

  const result = Object.values(grouped).sort((a, b) => {
    if (a.isOwn) return -1;
    if (b.isOwn) return 1;
    if (a.hasUnviewed && !b.hasUnviewed) return -1;
    if (!a.hasUnviewed && b.hasUnviewed) return 1;
    return 0;
  });

  res.json(result);
};

const createStatus = async (req, res) => {
  const userId = req.user.id;
  const { type = 'text', content, bgColor, font } = req.body;

  const data = {
    userId,
    type,
    content,
    bgColor,
    font,
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  };

  if (req.file) {
    data.mediaUrl = `/uploads/${req.file.destination.split('uploads/')[1]}/${req.file.filename}`;
  }

  if (type !== 'text' && !data.mediaUrl) {
    return res.status(400).json({ error: 'Media required for image/video status' });
  }

  const status = await prisma.status.create({
    data,
    include: { user: { select: { id: true, name: true, avatar: true } } },
  });

  res.status(201).json(status);
};

const viewStatus = async (req, res) => {
  const { id } = req.params;
  const viewerId = req.user.id;

  const status = await prisma.status.findUnique({ where: { id } });
  if (!status) return res.status(404).json({ error: 'Status not found' });
  if (status.userId === viewerId) return res.json({ success: true });

  await prisma.statusView.upsert({
    where: { statusId_viewerId: { statusId: id, viewerId } },
    update: {},
    create: { statusId: id, viewerId },
  });

  res.json({ success: true });
};

const getStatusViews = async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  const status = await prisma.status.findUnique({ where: { id } });
  if (!status || status.userId !== userId) {
    return res.status(403).json({ error: 'Not your status' });
  }

  const views = await prisma.statusView.findMany({
    where: { statusId: id },
    include: { viewer: { select: { id: true, name: true, avatar: true } } },
    orderBy: { viewedAt: 'desc' },
  });

  res.json(views);
};

const deleteStatus = async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  const status = await prisma.status.findUnique({ where: { id } });
  if (!status || status.userId !== userId) {
    return res.status(403).json({ error: 'Not your status' });
  }

  await prisma.status.delete({ where: { id } });
  res.json({ success: true });
};

module.exports = { getStatuses, createStatus, viewStatus, getStatusViews, deleteStatus };
