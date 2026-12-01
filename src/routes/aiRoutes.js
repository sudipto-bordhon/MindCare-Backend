
import { Router } from 'express';
import { requireUser } from '../middleware/userAuth.js';
import * as controller from '../controllers/aiController.js';

const router = Router();

router.post('/chat', controller.postChat);
router.post('/stress-analysis', controller.postStressAnalysis);
router.post('/weekly-integrated-report', requireUser, controller.postWeeklyIntegratedReport);
router.post('/journal-reflection', requireUser, controller.postJournalReflection);

export default router;
