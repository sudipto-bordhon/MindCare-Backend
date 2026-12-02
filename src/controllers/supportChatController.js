import { randomUUID } from 'node:crypto';
import {
  AdminAuditEventModel,
  isMongoConnected,
  SupportChatMessageModel,
  UserModel
} from '../models/database.js';
import {
  emitAdminSupportUnreadCount,
  emitSupportChatMessage,
  emitSupportChatMessageUpdated,
  emitSupportUnreadCount
} from '../realtime/supportChatRealtime.js';

const MAX_MESSAGE_LENGTH = 4000;
const MESSAGE_HISTORY_LIMIT = 100;
const CONVERSATION_PAGE_SIZE = 20;

function requireMongo(res) {
  if (isMongoConnected) return false;
  res.status(503).json({ error: 'Support chat is unavailable without MongoDB.' });
  return true;
}

function serializeMessage(message) {
  return {
    id: message.id,
    userId: message.userId,
    senderId: message.senderId,
    senderRole: message.senderRole,
    senderName: message.senderName,
    content: message.content,
    createdAt: new Date(message.createdAt).toISOString(),
    updatedAt: message.updatedAt ? new Date(message.updatedAt).toISOString() : undefined,
    edits: (message.edits || []).map(edit => ({
      content: edit.content,
      editedAt: new Date(edit.editedAt).toISOString(),
      editorName: edit.editorName
    }))
  };
}

function getMessageContent(body) {
  if (typeof body?.content !== 'string' || body.content.length > MAX_MESSAGE_LENGTH) {
    return null;
  }
  const content = body.content.trim();
  return content ? content : null;
}

async function updateSupportMessage({ messageId, filter, editor, content }) {
  const existing = await SupportChatMessageModel.findOne(filter, { content: 1 }).lean();
  if (!existing) return { status: 404, error: 'Message not found or you cannot edit it.' };
  if (existing.content === content) {
    return { status: 400, error: 'The new message must be different from the current message.' };
  }

  const editedAt = new Date();
  const message = await SupportChatMessageModel.findOneAndUpdate(
    { ...filter, content: existing.content },
    {
      $set: { content, updatedAt: editedAt },
      $push: {
        edits: {
          content: existing.content,
          editedAt,
          editorId: editor.id,
          editorName: editor.name
        }
      }
    },
    { returnDocument: 'after', runValidators: true }
  ).lean();

  if (!message) return { status: 409, error: 'This message changed. Reload it before editing again.' };
  return { message: serializeMessage(message) };
}

async function recordAdminSupportAccess(req, action, targetId = '') {
  await AdminAuditEventModel.create({
    id: randomUUID(),
    actorId: req.adminIdentity.userId,
    actorRole: req.adminIdentity.role,
    action,
    resourceType: 'user-support-chat',
    targetId,
    timestamp: new Date()
  });
}

async function markSupportMessagesRead(userId, readerRole) {
  const readAt = new Date();
  if (readerRole === 'user') {
    await SupportChatMessageModel.updateMany(
      {
        userId,
        senderRole: { $in: ['admin', 'super_admin'] },
        readByUserAt: { $exists: false }
      },
      { $set: { readByUserAt: readAt } }
    );
    return;
  }

  await SupportChatMessageModel.updateMany(
    { userId, senderRole: 'user', readByAdminAt: { $exists: false } },
    { $set: { readByAdminAt: readAt } }
  );
}

export const getUserSupportMessages = async (req, res) => {
  if (requireMongo(res)) return;
  try {
    const userId = req.userIdentity.userId;
    const [messages, unreadCount] = await Promise.all([
      SupportChatMessageModel.find(
        { userId },
        { _id: 0, id: 1, userId: 1, senderId: 1, senderRole: 1, senderName: 1, content: 1, createdAt: 1, updatedAt: 1, edits: 1 }
      )
        .sort({ createdAt: -1, id: -1 })
        .limit(MESSAGE_HISTORY_LIMIT)
        .lean(),
      SupportChatMessageModel.countDocuments({
        userId,
        senderRole: { $in: ['admin', 'super_admin'] },
        readByUserAt: { $exists: false }
      })
    ]);
    return res.json({ messages: messages.reverse().map(serializeMessage), unreadCount });
  } catch (error) {
    console.error('User support chat load error:', error);
    return res.status(503).json({ error: 'Your support messages could not be loaded.' });
  }
};

export const postUserSupportMessage = async (req, res) => {
  if (requireMongo(res)) return;
  const content = getMessageContent(req.body);
  if (!content) {
    return res.status(400).json({
      error: `Enter a message of 1 to ${MAX_MESSAGE_LENGTH} characters.`
    });
  }

  try {
    const user = await UserModel.findOne(
      { id: req.userIdentity.userId },
      { id: 1, name: 1 }
    ).lean();
    if (!user) return res.status(404).json({ error: 'User account not found.' });

    const message = await SupportChatMessageModel.create({
      id: randomUUID(),
      userId: user.id,
      senderId: user.id,
      senderRole: 'user',
      senderName: user.name,
      content,
      createdAt: new Date(),
      readByUserAt: new Date()
    });
    const serializedMessage = serializeMessage(message);
    emitSupportChatMessage(user.id, serializedMessage);
    return res.status(201).json({ message: serializedMessage });
  } catch (error) {
    console.error('Saving user support message error:', error);
    return res.status(503).json({ error: 'Your message could not be saved.' });
  }
};

export const postUserSupportMessagesRead = async (req, res) => {
  if (requireMongo(res)) return;
  try {
    const userId = req.userIdentity.userId;
    await markSupportMessagesRead(userId, 'user');
    emitSupportUnreadCount(userId, 0);
    return res.json({ success: true });
  } catch (error) {
    console.error('Marking user support messages read error:', error);
    return res.status(503).json({ error: 'Messages could not be marked as read.' });
  }
};

export const patchUserSupportMessage = async (req, res) => {
  if (requireMongo(res)) return;
  const content = getMessageContent(req.body);
  const { messageId } = req.params;
  if (!messageId || messageId.length > 120) {
    return res.status(400).json({ error: 'A valid message is required.' });
  }
  if (!content) {
    return res.status(400).json({
      error: `Enter a message of 1 to ${MAX_MESSAGE_LENGTH} characters.`
    });
  }

  try {
    const user = await UserModel.findOne(
      { id: req.userIdentity.userId },
      { id: 1, name: 1 }
    ).lean();
    if (!user) return res.status(404).json({ error: 'User account not found.' });

    const result = await updateSupportMessage({
      messageId,
      filter: {
        id: messageId,
        userId: user.id,
        senderId: user.id,
        senderRole: 'user'
      },
      editor: user,
      content
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    emitSupportChatMessageUpdated(user.id, result.message);
    return res.json({ message: result.message });
  } catch (error) {
    console.error('Editing user support message error:', error);
    return res.status(503).json({ error: 'Your message could not be edited.' });
  }
};

export const getAdminSupportConversations = async (req, res) => {
  if (requireMongo(res)) return;
  const page = Number(req.query.page ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) {
    return res.status(400).json({ error: 'A valid page number is required.' });
  }

  try {
    if (req.query.poll !== '1') {
      await recordAdminSupportAccess(req, 'LIST user support conversations', `page:${page}`);
    }
    const [result] = await SupportChatMessageModel.aggregate([
      { $sort: { createdAt: -1, id: -1 } },
      {
        $group: {
          _id: '$userId',
          latestMessage: { $first: '$$ROOT' },
          unreadCount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$senderRole', 'user'] },
                    { $eq: [{ $ifNull: ['$readByAdminAt', null] }, null] }
                  ]
                },
                1,
                0
              ]
            }
          }
        }
      },
      { $sort: { 'latestMessage.createdAt': -1, _id: 1 } },
      {
        $facet: {
          metadata: [{
            $group: {
              _id: null,
              total: { $sum: 1 },
              totalUnread: { $sum: '$unreadCount' }
            }
          }],
          conversations: [
            { $skip: (page - 1) * CONVERSATION_PAGE_SIZE },
            { $limit: CONVERSATION_PAGE_SIZE }
          ]
        }
      }
    ]);
    const conversations = result?.conversations || [];
    const accounts = await UserModel.find(
      { id: { $in: conversations.map(item => item._id) } },
      { id: 1, name: 1, email: 1, _id: 0 }
    ).lean();
    const accountsById = new Map(accounts.map(account => [account.id, account]));

    return res.json({
      conversations: conversations.map(item => {
        const account = accountsById.get(item._id);
        return {
          userId: item._id,
          name: account?.name || 'Unknown account',
          email: account?.email || '',
          unreadCount: item.unreadCount,
          latestMessage: serializeMessage(item.latestMessage)
        };
      }),
      page,
      pageSize: CONVERSATION_PAGE_SIZE,
      total: result?.metadata?.[0]?.total || 0,
      totalUnread: result?.metadata?.[0]?.totalUnread || 0
    });
  } catch (error) {
    console.error('Admin support inbox load error:', error);
    return res.status(503).json({ error: 'Support conversations could not be loaded.' });
  }
};

export const getAdminSupportMessages = async (req, res) => {
  if (requireMongo(res)) return;
  const { userId } = req.params;
  if (!userId || userId.length > 120) {
    return res.status(400).json({ error: 'A valid user account is required.' });
  }

  try {
    if (req.query.poll !== '1') {
      await recordAdminSupportAccess(req, 'READ user support conversation', userId);
    }
    const user = await UserModel.findOne(
      { id: userId },
      { id: 1, name: 1, email: 1, _id: 0 }
    ).lean();
    if (!user) return res.status(404).json({ error: 'User account not found.' });

    await markSupportMessagesRead(userId, 'admin');
    if (req.query.poll !== '1') {
      try {
        const unreadCount = await SupportChatMessageModel.countDocuments({
          senderRole: 'user',
          readByAdminAt: { $exists: false }
        });
        emitAdminSupportUnreadCount(unreadCount);
      } catch (error) {
        console.error('Admin support unread count broadcast error:', error);
      }
    }
    const messages = await SupportChatMessageModel.find(
      { userId },
      { _id: 0, id: 1, userId: 1, senderId: 1, senderRole: 1, senderName: 1, content: 1, createdAt: 1, updatedAt: 1, edits: 1 }
    )
      .sort({ createdAt: -1, id: -1 })
      .limit(MESSAGE_HISTORY_LIMIT)
      .lean();
    return res.json({
      user,
      messages: messages.reverse().map(serializeMessage)
    });
  } catch (error) {
    console.error('Admin support conversation read error:', error);
    return res.status(503).json({ error: 'Support conversation could not be loaded.' });
  }
};

export const getAdminSupportUnreadCount = async (req, res) => {
  if (requireMongo(res)) return;
  try {
    if (req.query.poll !== '1') {
      await recordAdminSupportAccess(req, 'CHECK unread user support messages');
    }
    const unreadCount = await SupportChatMessageModel.countDocuments({
      senderRole: 'user',
      readByAdminAt: { $exists: false }
    });
    return res.json({ unreadCount });
  } catch (error) {
    console.error('Admin support unread count load error:', error);
    return res.status(503).json({ error: 'Unread message count could not be loaded.' });
  }
};

export const patchAdminSupportMessage = async (req, res) => {
  if (requireMongo(res)) return;
  const { userId, messageId } = req.params;
  const content = getMessageContent(req.body);
  if (!userId || userId.length > 120 || !messageId || messageId.length > 120) {
    return res.status(400).json({ error: 'A valid user and message are required.' });
  }
  if (!content) {
    return res.status(400).json({
      error: `Enter a message of 1 to ${MAX_MESSAGE_LENGTH} characters.`
    });
  }

  try {
    const [user, admin] = await Promise.all([
      UserModel.findOne({ id: userId }, { id: 1 }).lean(),
      UserModel.findOne(
        { id: req.adminIdentity.userId },
        { id: 1, name: 1 }
      ).lean()
    ]);
    if (!user) return res.status(404).json({ error: 'User account not found.' });
    if (!admin) return res.status(404).json({ error: 'Admin account not found.' });

    const messageFilter = {
      id: messageId,
      userId,
      senderId: admin.id,
      senderRole: { $in: ['admin', 'super_admin'] }
    };
    const existing = await SupportChatMessageModel.findOne(messageFilter, { content: 1 }).lean();
    if (!existing) {
      return res.status(404).json({ error: 'Message not found or you cannot edit it.' });
    }
    if (existing.content === content) {
      return res.status(400).json({ error: 'The new message must be different from the current message.' });
    }

    await recordAdminSupportAccess(req, 'EDIT user support message', `${userId}:${messageId}`);
    const result = await updateSupportMessage({
      messageId,
      filter: messageFilter,
      editor: admin,
      content
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    emitSupportChatMessageUpdated(userId, result.message);
    return res.json({ message: result.message });
  } catch (error) {
    console.error('Editing admin support reply error:', error);
    return res.status(503).json({ error: 'Your reply could not be edited.' });
  }
};

export const postAdminSupportMessage = async (req, res) => {
  if (requireMongo(res)) return;
  const { userId } = req.params;
  const content = getMessageContent(req.body);
  if (!userId || userId.length > 120) {
    return res.status(400).json({ error: 'A valid user account is required.' });
  }
  if (!content) {
    return res.status(400).json({
      error: `Enter a message of 1 to ${MAX_MESSAGE_LENGTH} characters.`
    });
  }

  try {
    const [user, admin] = await Promise.all([
      UserModel.findOne({ id: userId }, { id: 1 }).lean(),
      UserModel.findOne(
        { id: req.adminIdentity.userId },
        { id: 1, name: 1 }
      ).lean()
    ]);
    if (!user) return res.status(404).json({ error: 'User account not found.' });
    if (!admin) return res.status(404).json({ error: 'Admin account not found.' });

    await recordAdminSupportAccess(req, 'REPLY to user support conversation', userId);
    const message = await SupportChatMessageModel.create({
      id: randomUUID(),
      userId,
      senderId: admin.id,
      senderRole: req.adminIdentity.role,
      senderName: admin.name,
      content,
      createdAt: new Date(),
      readByAdminAt: new Date()
    });
    const serializedMessage = serializeMessage(message);
    emitSupportChatMessage(userId, serializedMessage);
    return res.status(201).json({ message: serializedMessage });
  } catch (error) {
    console.error('Saving admin support reply error:', error);
    return res.status(503).json({ error: 'Your reply could not be saved.' });
  }
};
