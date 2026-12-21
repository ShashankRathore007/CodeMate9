import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';
const router = Router();
router.use(authenticate);
/**
 * Note: `notifications` table does not exist in the current live Supabase schema.
 * Returns an empty list cleanly without querying a nonexistent table.
 */
router.get('/', asyncHandler(async (_req, res) => {
    res.json({ notifications: [], unreadCount: 0 });
}));
router.post('/mark-all-read', asyncHandler(async (_req, res) => {
    res.json({ message: 'All notifications marked as read.' });
}));
export default router;
