import { Router } from 'express';
import { requireUser } from '../middleware/userAuth.js';
import * as controller from '../controllers/userDataController.js';

const router = Router();

router.use(requireUser);
router.get('/', controller.getUserData);
router.get('/profile', controller.getUserProfile);
router.patch('/profile', controller.patchUserProfile);
router.delete('/account', controller.deleteUserAccount);
router.get('/chat-sessions', controller.getUserChatSessions);
router.put('/chat-sessions', controller.putUserChatSessions);
router.post('/migrate-local', controller.postUserLocalDataMigration);
router.put('/check-ins', controller.putUserCheckIn);
router.post('/screenings', controller.postUserScreening);
router.post('/journal', controller.postUserJournalEntry);
router.patch('/journal/:id', controller.patchUserJournalEntry);
router.delete('/journal/:id', controller.deleteUserJournalEntry);

export default router;
