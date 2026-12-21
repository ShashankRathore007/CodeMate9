import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { createUserSupabaseClient, requireSupabase } from '../config/supabase.js';
import { authenticate } from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../services/audit.service.js';
const router = Router();
const accessRequestLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many signup requests. Please try again later.', code: 'RATE_LIMITED' },
});
const registerSchema = z.object({
    fullName: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(180),
    password: z.string().min(8).max(128),
    leetcodeUsername: z.string().trim().max(80).optional().or(z.literal('')),
});
/**
 * POST /api/auth/request-access
 * Registers a student account in Supabase Auth and ensures `profiles` + optional `leetcode_accounts` rows exist.
 * Aligned with the live schema (`profiles.display_name`, `profiles.role`, `leetcode_accounts`).
 */
router.post('/request-access', accessRequestLimiter, asyncHandler(async (req, res) => {
    const body = registerSchema.parse(req.body);
    const email = body.email.toLowerCase();
    const supabase = requireSupabase();
    // Create user WITHOUT auto-confirming email so email verification is not bypassed.
    // Note: Live approval gating still requires `profiles.account_status` to be approved and added.
    const { data: createdAuth, error: authErr } = await supabase.auth.admin.createUser({
        email,
        password: body.password,
        email_confirm: false,
        user_metadata: {
            display_name: body.fullName,
        },
    });
    if (authErr || !createdAuth?.user) {
        throw new AppError(400, authErr?.message || 'Could not create student account.', 'SIGNUP_FAILED');
    }
    const userId = createdAuth.user.id;
    const { error: profileErr } = await supabase.from('profiles').upsert({
        id: userId,
        display_name: body.fullName,
        role: 'student',
    }, { onConflict: 'id' });
    if (profileErr) {
        await supabase.auth.admin.deleteUser(userId).catch(() => undefined);
        throw new AppError(500, `Failed to initialize profile: ${profileErr.message}`, 'PROFILE_INIT_FAILED');
    }
    if (body.leetcodeUsername) {
        const cleanUsername = body.leetcodeUsername.trim();
        await supabase.from('leetcode_accounts').upsert({
            user_id: userId,
            username: cleanUsername,
            profile_url: `https://leetcode.com/u/${encodeURIComponent(cleanUsername)}/`,
        }, { onConflict: 'user_id' });
    }
    await recordAuditLog({
        action: 'auth.student_registered',
        targetType: 'profile',
        targetId: userId,
        metadata: { email },
        ipAddress: req.ip,
    });
    res.status(201).json({
        message: 'Student account created. Email confirmation is required before sign-in if enabled in Supabase Auth. Note: admin approval gating requires profiles.account_status to be added to the database.',
        emailConfirmationRequired: true,
        user: {
            id: userId,
            email,
            displayName: body.fullName,
            role: 'student',
        },
    });
}));
/**
 * GET /api/auth/me
 * Returns the authenticated user's live `profiles` record.
 */
router.get('/me', authenticate, asyncHandler(async (req, res) => {
    const supabase = createUserSupabaseClient(req.accessToken);
    const user = req.user;
    const { data: profile, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .single();
    if (error || !profile) {
        throw new AppError(404, 'Profile not found.', 'PROFILE_NOT_FOUND');
    }
    res.json({
        user: {
            ...user,
            profile,
        },
    });
}));
export default router;
