import { Router } from 'express';
import { requireAdmin } from '../middleware/adminAuth.js';
import { requireUser } from '../middleware/userAuth.js';
import * as controller from '../controllers/supportChatController.js';

const router = Router();

router.get('/messages', requireUser, controller.getUserSupportMessages);
router.post('/messages', requireUser, controller.postUserSupportMessage);
router.post('/messages/read', requireUser, controller.postUserSupportMessagesRead);
router.patch('/messages/:messageId', requireUser, controller.patchUserSupportMessage);
router.get('/admin/unread-count', requireAdmin, controller.getAdminSupportUnreadCount);
router.get('/admin/conversations', requireAdmin, controller.getAdminSupportConversations);
router.get('/admin/conversations/:userId', requireAdmin, controller.getAdminSupportMessages);
router.post('/admin/conversations/:userId', requireAdmin, controller.postAdminSupportMessage);
router.patch('/admin/conversations/:userId/:messageId', requireAdmin, controller.patchAdminSupportMessage);

export default router;
