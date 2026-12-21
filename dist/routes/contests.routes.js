import { Router } from 'express';
import { authenticate, requireApproved } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { getCachedContests, refreshContestsFromSources, shouldRefreshContests, } from '../services/contests.service.js';
const router = Router();
router.use(authenticate, requireApproved);
/**
 * GET /api/contests
 * Lists upcoming & live contests from the Codeforces public API with TTL caching.
 */
router.get('/', asyncHandler(async (req, res) => {
    const { platform, search, status } = req.query;
    let state = getCachedContests();
    if (shouldRefreshContests(state.lastFetchedAt)) {
        const refreshed = await refreshContestsFromSources();
        state = {
            contests: refreshed.contests,
            sources: refreshed.sources,
            lastFetchedAt: new Date().toISOString(),
        };
    }
    let contests = state.contests;
    if (platform && ['codeforces', 'leetcode', 'codechef', 'atcoder'].includes(platform)) {
        contests = contests.filter((c) => c.platform === platform);
    }
    if (status && ['upcoming', 'live', 'finished'].includes(status)) {
        contests = contests.filter((c) => c.status === status);
    }
    if (search?.trim()) {
        const s = search.trim().toLowerCase();
        contests = contests.filter((c) => c.name.toLowerCase().includes(s));
    }
    const now = Date.now();
    const weekLater = now + 7 * 86_400_000;
    res.json({
        contests,
        stats: {
            upcoming: contests.filter((c) => c.status === 'upcoming').length,
            live: contests.filter((c) => c.status === 'live').length,
            thisWeek: contests.filter((c) => {
                const t = new Date(c.startTime).getTime();
                return t >= now && t <= weekLater;
            }).length,
        },
        sources: state.sources,
    });
}));
/**
 * POST /api/contests/refresh
 */
router.post('/refresh', asyncHandler(async (_req, res) => {
    const result = await refreshContestsFromSources();
    res.json(result);
}));
export default router;
