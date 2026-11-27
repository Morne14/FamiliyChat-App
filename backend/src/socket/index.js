const { verifyAccessToken } = require('../utils/jwt');
const { PrismaClient } = require('@prisma/client');
const registerCallHandlers = require('./callHandlers');

const prisma = new PrismaClient();

// userId -> Set of socketIds
const onlineUsers = new Map();

const initSocketHandlers = (io) => {
  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token || socket.handshake.query?.token;
    if (!token) return next(new Error('Authentication required'));
    try {
      const payload = verifyAccessToken(token);
      const user = await prisma.user.findUnique({
        where: { id: payload.userId },
        select: { id: true, name: true, avatar: true, role: true, isChild: true },
      });
      if (!user) return next(new Error('User not found'));
      socket.user = user;
      next();
    } catch {
      next(new Error('Invalid token'));
    }
  });

  io.on('connection', async (socket) => {
    const userId = socket.user.id;

    // Track online presence
    if (!onlineUsers.has(userId)) onlineUsers.set(userId, new Set());
    onlineUsers.get(userId).add(socket.id);

    await prisma.user.update({ where: { id: userId }, data: { lastSeen: null } });
    socket.broadcast.emit('user_online', { userId });

    // Join all conversation rooms
    const participations = await prisma.conversationParticipant.findMany({
      where: { userId, leftAt: null },
      select: { conversationId: true },
    });
    participations.forEach(({ conversationId }) => {
      socket.join(`conversation:${conversationId}`);
    });

    socket.on('join_conversation', ({ conversationId }) => {
      socket.join(`conversation:${conversationId}`);
    });

    socket.on('leave_conversation', ({ conversationId }) => {
      socket.leave(`conversation:${conversationId}`);
    });

    socket.on('typing_start', ({ conversationId }) => {
      socket.to(`conversation:${conversationId}`).emit('typing', {
        userId,
        name: socket.user.name,
        conversationId,
      });
    });

    socket.on('typing_stop', ({ conversationId }) => {
      socket.to(`conversation:${conversationId}`).emit('typing_stopped', {
        userId,
        conversationId,
      });
    });

    socket.on('mark_delivered', async ({ messageIds }) => {
      if (!messageIds?.length) return;
      await prisma.messageStatus.updateMany({
        where: { messageId: { in: messageIds }, userId, deliveredAt: null },
        data: { deliveredAt: new Date() },
      });
    });

    registerCallHandlers(io, socket, onlineUsers);

    socket.on('disconnect', async () => {
      const sockets = onlineUsers.get(userId);
      if (sockets) {
        sockets.delete(socket.id);
        if (sockets.size === 0) {
          onlineUsers.delete(userId);
          const lastSeen = new Date();
          await prisma.user.update({ where: { id: userId }, data: { lastSeen } });
          socket.broadcast.emit('user_offline', { userId, lastSeen });
        }
      }
    });
  });
};

module.exports = initSocketHandlers;
