import { Router } from 'express';
import { z } from 'zod';
import { createUserSupabaseClient } from '../config/supabase.js';
import { authenticate, requireApproved } from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { getCodeforcesUser } from '../services/platforms/codeforces.service.js';
import { getLeetCodeProfileUrl } from '../services/platforms/leetcode.service.js';
import { attemptAutomaticVerification } from '../services/verification.service.js';
const router = Router();
router.use(authenticate, requireApproved);
/**
 * GET /api/platforms/accounts
 * Reads the authenticated user's row from `public.leetcode_accounts`.
 */
router.get('/accounts', asyncHandler(async (req, res) => {
    const supabase = createUserSupabaseClient(req.accessToken);
    const { data, error } = await supabase
        .from('leetcode_accounts')
        .select('user_id, username, profile_url, verification_status, last_checked_at, created_at, updated_at')
        .eq('user_id', req.user.id);
    if (error)
        throw new AppError(500, error.message, 'DB_ERROR');
    res.json({ accounts: data ?? [] });
}));
/**
 * POST /api/platforms/accounts/link
 * Links LeetCode username to `leetcode_accounts` (`username`, `profile_url`)
 * or validates a Codeforces handle via the public Codeforces API.
 */
router.post('/accounts/link', asyncHandler(async (req, res) => {
    const body = z
        .object({
        platform: z.enum(['leetcode', 'codeforces']),
        username: z.string().trim().min(2).max(80).regex(/^[a-zA-Z0-9._-]+$/),
    })
        .parse(req.body);
    if (body.platform === 'codeforces') {
        try {
            const cfUser = await getCodeforcesUser(body.username);
            res.json({
                account: {
                    platform: 'codeforces',
                    username: cfUser.handle,
                    rating: cfUser.rating ?? null,
                    maxRating: cfUser.maxRating ?? null,
                    rankTitle: cfUser.rank ?? null,
                },
                message: `Codeforces handle "${cfUser.handle}" verified via public API.`,
            });
            return;
        }
        catch (err) {
            throw new AppError(400, `Could not locate Codeforces handle "${body.username}": ${err.message}`, 'PLATFORM_USER_NOT_FOUND');
        }
    }
    const supabase = createUserSupabaseClient(req.accessToken);
    const cleanUsername = body.username.trim();
    const profileUrl = getLeetCodeProfileUrl(cleanUsername);
    const { data: account, error } = await supabase
        .from('leetcode_accounts')
        .upsert({
        user_id: req.user.id,
        username: cleanUsername,
        profile_url: profileUrl,
    }, { onConflict: 'user_id' })
        .select('user_id, username, profile_url, verification_status, last_checked_at, created_at, updated_at')
        .single();
    if (error)
        throw new AppError(400, error.message, 'LINK_FAILED');
    res.status(201).json({
        account,
        instructions: 'LeetCode username saved. Because LeetCode does not expose an unrestricted public submissions API, submit your Accepted submission link for admin review.',
    });
}));
/**
 * POST /api/platforms/problems/:problemId/verify
 * Triggers automated verification where supported (Codeforces live, LeetCode honest fallback).
 */
router.post('/problems/:problemId/verify', asyncHandler(async (req, res) => {
    const problemId = z.string().uuid().parse(req.params.problemId);
    const { codeforcesHandle, assignmentId } = z
        .object({
        codeforcesHandle: z.string().trim().optional(),
        assignmentId: z.string().uuid().optional(),
    })
        .parse(req.body ?? {});
    const outcome = await attemptAutomaticVerification(req.user.id, problemId, req.accessToken, codeforcesHandle, assignmentId);
    res.json(outcome);
}));
/**
 * POST /api/platforms/problems/:problemId/manual-proof
 * Submits a manual proof link into `public.submissions` (`verification_status: 'pending'`).
 * Never marks a problem as solved or verified automatically.
 */
router.post('/problems/:problemId/manual-proof', asyncHandler(async (req, res) => {
    const problemId = z.string().uuid().parse(req.params.problemId);
    const body = z
        .object({
        submissionUrl: z.string().url().max(500),
    })
        .parse(req.body);
    const supabase = createUserSupabaseClient(req.accessToken);
    const user = req.user;
    const { data: problem } = await supabase
        .from('problems')
        .select('id')
        .eq('id', problemId)
        .single();
    if (!problem)
        throw new AppError(404, 'Problem not found.', 'PROBLEM_NOT_FOUND');
    // Insert a new submission row rather than assuming a unique (user_id, problem_id) constraint.
    const { data: submission, error } = await supabase
        .from('submissions')
        .insert({
        user_id: user.id,
        problem_id: problemId,
        submission_url: body.submissionUrl,
        verification_status: 'pending',
    })
        .select()
        .single();
    if (error)
        throw new AppError(400, error.message, 'PROOF_SUBMIT_FAILED');
    res.status(201).json({
        message: 'Proof submitted and marked pending. Progress updates only after administrator verification.',
        submission,
    });
}));
export default router;
