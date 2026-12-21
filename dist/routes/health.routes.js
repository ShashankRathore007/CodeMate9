import { Router } from 'express';
import { env, getDefaultAiModel, isAiConfigured, isSupabaseConfigured } from '../config/env.js';
const router = Router();
/**
 * Public health & honest integration readiness endpoint.
 * Never exposes secrets or keys.
 */
router.get('/', (_req, res) => {
    res.json({
        status: 'ok',
        service: 'codemate-api',
        timestamp: new Date().toISOString(),
        environment: env.NODE_ENV,
        integrations: {
            supabase: {
                configured: isSupabaseConfigured,
                message: isSupabaseConfigured
                    ? 'Connected to Supabase Auth & PostgreSQL.'
                    : 'Not configured. Set SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in server/.env.',
            },
            ai: {
                configured: isAiConfigured,
                provider: env.AI_PROVIDER,
                model: getDefaultAiModel(),
                message: isAiConfigured
                    ? `Configured with ${env.AI_PROVIDER} (${getDefaultAiModel()}).`
                    : 'Using CodeMate deterministic adaptive engine fallback. Set AI_PROVIDER and AI_API_KEY in server/.env to enable LLM generation.',
            },
            codeforces: {
                configured: true,
                message: 'Public Codeforces API enabled for user info, contests, and submission verification.',
            },
            leetcode: {
                configured: false,
                message: 'Automatic full submission-history verification is unavailable on LeetCode without an official public API; manual proof + mentor review fallback is active.',
            },
        },
    });
});
export default router;
