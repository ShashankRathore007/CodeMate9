import { Router } from 'express';
import { z } from 'zod';
import { env, getDefaultAiModel, isAiConfigured } from '../config/env.js';
import { createUserSupabaseClient } from '../config/supabase.js';
import { authenticate, requireApproved } from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { generateAdaptiveRecommendation, generateSolutionFeedback, } from '../services/adaptiveMentor.service.js';
const router = Router();
router.use(authenticate, requireApproved);
/**
 * GET /api/ai/status
 * Reports transparently whether an external LLM provider is configured.
 */
router.get('/status', (_req, res) => {
    res.json({
        configured: isAiConfigured,
        provider: env.AI_PROVIDER,
        model: getDefaultAiModel(),
        fallbackMode: !isAiConfigured,
    });
});
/**
 * POST /api/ai/recommend
 * Generates an adaptive problem recommendation using live `student_progress` & `problems`.
 */
router.post('/recommend', asyncHandler(async (req, res) => {
    const supabase = createUserSupabaseClient(req.accessToken);
    const user = req.user;
    const [{ data: progressRows }, { data: problems }] = await Promise.all([
        supabase.from('student_progress').select('problem_id, status').eq('user_id', user.id),
        supabase.from('problems').select('id, url, title, topic, difficulty'),
    ]);
    const problemMap = new Map((problems ?? []).map((p) => [String(p.id), p]));
    const completedUrls = [];
    for (const row of progressRows ?? []) {
        const status = String(row.status ?? '').toLowerCase();
        if (status === 'verified_solved') {
            const p = problemMap.get(String(row.problem_id));
            const url = p?.url ?? p?.problem_url;
            if (typeof url === 'string' && url)
                completedUrls.push(url);
        }
    }
    const rec = await generateAdaptiveRecommendation({
        academicYear: user.academicYear,
        totalSolved: completedUrls.length,
        currentRating: 1000,
        skills: [],
        completedProblemUrls: completedUrls,
        recentRecommendationUrls: [],
    });
    res.status(201).json({
        recommendation: rec,
        source: rec.source,
    });
}));
/**
 * POST /api/ai/feedback
 * Progressive hints for failed attempts, complexity review for solved, and step-down support.
 */
router.post('/feedback', asyncHandler(async (req, res) => {
    const body = z
        .object({
        problemId: z.string().uuid().optional(),
        problemTitle: z.string().trim().min(1).max(200).optional(),
        topic: z.string().trim().min(1).max(100).optional(),
        difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
        platform: z.enum(['leetcode', 'codeforces', 'codechef', 'atcoder', 'custom']).optional(),
        outcome: z.enum(['solved', 'failed', 'struggling']),
        attemptCount: z.coerce.number().int().min(0).max(50).optional().default(1),
        userApproach: z.string().trim().max(2500).optional(),
        requestFullSolution: z.boolean().optional(),
    })
        .parse(req.body);
    let title = body.problemTitle ?? 'Coding Problem';
    let topic = body.topic ?? 'DSA';
    let difficulty = body.difficulty ?? 'medium';
    let platform = body.platform ?? 'leetcode';
    if (body.problemId) {
        const supabase = createUserSupabaseClient(req.accessToken);
        const { data: problem } = await supabase
            .from('problems')
            .select('*')
            .eq('id', body.problemId)
            .maybeSingle();
        if (!problem) {
            throw new AppError(404, 'Problem not found.', 'PROBLEM_NOT_FOUND');
        }
        const p = problem;
        title = String(p.title ?? title);
        topic = String(p.topic ?? topic);
        const rawDiff = String(p.difficulty ?? difficulty).toLowerCase();
        if (rawDiff === 'easy' || rawDiff === 'medium' || rawDiff === 'hard') {
            difficulty = rawDiff;
        }
        const rawPlat = String(p.platform ?? platform).toLowerCase();
        if (['leetcode', 'codeforces', 'codechef', 'atcoder', 'custom'].includes(rawPlat)) {
            platform = rawPlat;
        }
    }
    const effectiveOutcome = body.outcome === 'failed' && body.attemptCount >= 3 ? 'struggling' : body.outcome;
    const feedback = await generateSolutionFeedback({
        problemTitle: title,
        topic,
        difficulty,
        platform,
        outcome: effectiveOutcome,
        attemptCount: body.attemptCount,
        userApproach: body.userApproach,
        requestFullSolution: body.requestFullSolution,
    });
    res.json({ feedback, attemptCount: body.attemptCount });
}));
export default router;
