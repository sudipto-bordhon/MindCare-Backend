let io;

export const SUPPORT_ADMIN_ROOM = 'support:admins';

export function supportUserRoom(userId) {
  return `support:user:${userId}`;
}

export function configureSupportChatRealtime(socketServer) {
  io = socketServer;
}

export function emitSupportChatMessage(userId, message) {
  if (!io) return;
  const payload = { userId, message, action: 'created' };
  io.to(supportUserRoom(userId)).emit('support:message', payload);
  io.to(SUPPORT_ADMIN_ROOM).emit('support:message', payload);
}

export function emitSupportChatMessageUpdated(userId, message) {
  if (!io) return;
  const payload = { userId, message, action: 'updated' };
  io.to(supportUserRoom(userId)).emit('support:message', payload);
  io.to(SUPPORT_ADMIN_ROOM).emit('support:message', payload);
}

export function emitSupportUnreadCount(userId, unreadCount) {
  io?.to(supportUserRoom(userId)).emit('support:unread-count', { unreadCount });
}

export function emitAdminSupportUnreadCount(unreadCount) {
  io?.to(SUPPORT_ADMIN_ROOM).emit('support:unread-count', { unreadCount });
}
