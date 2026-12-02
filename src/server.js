import app from './app.js';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { UserModel, isMongoConnected, memoryUsers } from './models/database.js';
import { getAdminIdentity } from './middleware/adminAuth.js';
import { getUserIdentity } from './middleware/userAuth.js';
import {
  configureSupportChatRealtime,
  SUPPORT_ADMIN_ROOM,
  supportUserRoom
} from './realtime/supportChatRealtime.js';

const PORT = process.env.PORT || 3000;
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: true,
    methods: ['GET', 'POST']
  }
});

configureSupportChatRealtime(io);

io.use(async (socket, next) => {
  const auth = socket.handshake.auth || {};
  try {
    if (typeof auth.adminToken === 'string') {
      const identity = getAdminIdentity({
        headers: { 'x-admin-token': auth.adminToken }
      });
      if (!identity) return next(new Error('Admin authorization required.'));

      const adminExists = isMongoConnected
        ? await UserModel.exists({ id: identity.userId })
        : memoryUsers.some(user => user.id === identity.userId);
      if (!adminExists) return next(new Error('Admin account is unavailable.'));
      socket.data.supportIdentity = { ...identity, scope: 'admin' };
      return next();
    }

    if (typeof auth.userToken !== 'string') {
      return next(new Error('A valid sign-in is required.'));
    }

    const identity = getUserIdentity({
      headers: { 'x-user-token': auth.userToken }
    });
    if (!identity) return next(new Error('A valid sign-in is required.'));

    const userExists = isMongoConnected
      ? await UserModel.exists({ id: identity.userId })
      : memoryUsers.some(user => user.id === identity.userId);
    if (!userExists) return next(new Error('The account is unavailable.'));

    socket.data.supportIdentity = { ...identity, scope: 'user' };
    return next();
  } catch (error) {
    console.error('Support realtime authorization error:', error);
    return next(new Error('Sign-in could not be validated.'));
  }
});

io.on('connection', socket => {
  const identity = socket.data.supportIdentity;
  if (identity.scope === 'admin') {
    socket.join(SUPPORT_ADMIN_ROOM);
  } else {
    socket.join(supportUserRoom(identity.userId));
  }
});

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`MindCare Backend running on port ${PORT}`);
});