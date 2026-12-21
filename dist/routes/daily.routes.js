import { Router } from 'express';
import { z } from 'zod';
import { createUserSupabaseClient } from '../config/supabase.js';
import { authenticate, requireApproved } from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { listDailyChallengesForUser } from '../services/dailyChallenge.service.js';
const router = Router();
router.use(authenticate, requireApproved);
/**
 * GET /api/daily
 * Returns today's and previous official LeetCode daily challenges along with
 * the authenticated student's own progress and latest submission status.
 */
router.get('/', asyncHandler(async (req, res) => {
    const result = await listDailyChallengesForUser(req.user.id, req.accessToken);
    res.json(result);
}));
/**
 * POST /api/daily/submit-proof
 * Saves a manual LeetCode submission URL as `pending` in `public.submissions`.
 * Never marks a daily challenge as solved automatically; progress & leaderboard
 * update only after verification (`verified_solved`).
 */
router.post('/submit-proof', asyncHandler(async (req, res) => {
    const body = z
        .object({
        problemId: z.string().uuid(),
        submissionUrl: z.string().trim().url().max(500),
    })
        .parse(req.body);
    const supabase = createUserSupabaseClient(req.accessToken);
    const { data: submission, error } = await supabase
        .from('submissions')
        .insert({
        user_id: req.user.id,
        problem_id: body.problemId,
        submission_url: body.submissionUrl,
        verification_status: 'pending',
    })
        .select()
        .single();
    if (error)
        throw new AppError(400, error.message, 'PROOF_SUBMIT_FAILED');
    res.status(201).json({
        message: 'Proof submitted and marked pending. Progress and leaderboard points update once verified.',
        submission,
    });
}));
export default router;
