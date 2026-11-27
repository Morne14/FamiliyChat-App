const { sendCallNotification } = require('../services/push.service');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

// callId -> { caller, callee, type, status }
const activeCalls = new Map();

const registerCallHandlers = (io, socket, onlineUsers) => {
  const userId = socket.user.id;

  socket.on('call_initiate', async ({ calleeId, callType, callId }) => {
    const callee = await prisma.user.findUnique({
      where: { id: calleeId },
      select: { id: true, name: true, pushToken: true, notifyCalls: true },
    });
    if (!callee) return;

    activeCalls.set(callId, {
      callerId: userId,
      calleeId,
      type: callType,
      status: 'ringing',
    });

    const calleeSocketIds = onlineUsers.get(calleeId);
    if (calleeSocketIds) {
      calleeSocketIds.forEach((sid) => {
        io.to(sid).emit('incoming_call', {
          callId,
          callerId: userId,
          callerName: socket.user.name,
          callerAvatar: socket.user.avatar,
          callType,
        });
      });
    } else if (callee.pushToken && callee.notifyCalls) {
      sendCallNotification(callee.pushToken, socket.user.name, callType, { callId }).catch(() => {});
    }
  });

  socket.on('call_answer', ({ callId }) => {
    const call = activeCalls.get(callId);
    if (!call) return;
    call.status = 'connected';

    const callerSockets = onlineUsers.get(call.callerId);
    if (callerSockets) {
      callerSockets.forEach((sid) => {
        io.to(sid).emit('call_answered', { callId, calleeId: userId });
      });
    }
  });

  socket.on('call_reject', ({ callId }) => {
    const call = activeCalls.get(callId);
    if (!call) return;

    const targetId = userId === call.callerId ? call.calleeId : call.callerId;
    const targetSockets = onlineUsers.get(targetId);
    if (targetSockets) {
      targetSockets.forEach((sid) => {
        io.to(sid).emit('call_rejected', { callId });
      });
    }
    activeCalls.delete(callId);
  });

  socket.on('call_end', ({ callId }) => {
    const call = activeCalls.get(callId);
    if (!call) return;

    const otherId = userId === call.callerId ? call.calleeId : call.callerId;
    const otherSockets = onlineUsers.get(otherId);
    if (otherSockets) {
      otherSockets.forEach((sid) => {
        io.to(sid).emit('call_ended', { callId });
      });
    }
    activeCalls.delete(callId);
  });

  // WebRTC signalling
  socket.on('webrtc_offer', ({ callId, calleeId, offer }) => {
    const calleeSockets = onlineUsers.get(calleeId);
    if (calleeSockets) {
      calleeSockets.forEach((sid) => {
        io.to(sid).emit('webrtc_offer', { callId, callerId: userId, offer });
      });
    }
  });

  socket.on('webrtc_answer', ({ callId, callerId, answer }) => {
    const callerSockets = onlineUsers.get(callerId);
    if (callerSockets) {
      callerSockets.forEach((sid) => {
        io.to(sid).emit('webrtc_answer', { callId, answer });
      });
    }
  });

  socket.on('webrtc_ice_candidate', ({ callId, targetId, candidate }) => {
    const targetSockets = onlineUsers.get(targetId);
    if (targetSockets) {
      targetSockets.forEach((sid) => {
        io.to(sid).emit('webrtc_ice_candidate', { callId, candidate, from: userId });
      });
    }
  });
};

module.exports = registerCallHandlers;
