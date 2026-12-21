import { Router } from 'express';
import { z } from 'zod';
import { createUserSupabaseClient } from '../config/supabase.js';
import { authenticate, requireApproved } from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
const router = Router();
router.use(authenticate, requireApproved);
/**
 * GET /api/dashboard/overview
 * Uses ONLY verified live tables: profiles, assignments (due_at), assignment_problems,
 * problems, submissions, student_progress (status), announcements, batches, batch_members.
 */
router.get('/overview', asyncHandler(async (req, res) => {
    const supabase = createUserSupabaseClient(req.accessToken);
    const user = req.user;
    const [{ data: profile }, { data: assignments }, { data: assignmentProblems }, { data: problems }, { data: progressRows }, { data: submissions }, { data: announcements }, { data: memberships },] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', user.id).single(),
        supabase.from('assignments').select('*').eq('is_published', true).order('due_at', { ascending: true, nullsFirst: false }).limit(50),
        supabase.from('assignment_problems').select('*').order('position', { ascending: true }).limit(200),
        supabase.from('problems').select('*').limit(200),
        supabase.from('student_progress').select('*').eq('user_id', user.id).limit(200),
        supabase.from('submissions').select('*').eq('user_id', user.id).limit(200),
        supabase.from('announcements').select('*').order('created_at', { ascending: false }).limit(10),
        supabase.from('batch_members').select('batch_id').eq('user_id', user.id),
    ]);
    const myBatchIds = new Set((memberships ?? []).map((m) => String(m.batch_id)));
    const progressByKey = new Map((progressRows ?? []).map((sp) => [
        `${String(sp.assignment_id)}:${String(sp.problem_id)}`,
        sp,
    ]));
    const problemMap = new Map((problems ?? []).map((p) => [String(p.id), p]));
    const assignmentMap = new Map((assignments ?? [])
        .filter((a) => myBatchIds.has(String(a.batch_id)))
        .map((a) => [String(a.id), a]));
    const now = Date.now();
    let pendingCount = 0;
    let completedCount = 0;
    let overdueCount = 0;
    const upcomingAssignments = (assignmentProblems ?? [])
        .filter((ap) => assignmentMap.has(String(ap.assignment_id)))
        .slice(0, 10)
        .map((ap) => {
        const aid = String(ap.assignment_id);
        const pid = String(ap.problem_id);
        const a = assignmentMap.get(aid) ?? {};
        const p = problemMap.get(pid) ?? {};
        const prog = progressByKey.get(`${aid}:${pid}`);
        const statusStr = String(prog?.status ?? 'pending').toLowerCase();
        const isVerified = statusStr === 'verified_solved';
        const dueAt = a.due_at ? String(a.due_at) : null;
        if (isVerified) {
            completedCount += 1;
        }
        else if (dueAt && new Date(dueAt).getTime() < now) {
            overdueCount += 1;
        }
        else {
            pendingCount += 1;
        }
        return {
            id: `${aid}-${pid}`,
            assignmentId: aid,
            problemId: pid,
            title: p.title ?? a.title ?? 'Coding Problem',
            platform: p.platform ?? 'leetcode',
            problemUrl: p.problem_url ?? '',
            difficulty: p.difficulty ?? 'medium',
            topic: p.topic ?? 'DSA',
            points: Number(ap.points ?? 10),
            position: Number(ap.position ?? 0),
            dueAt,
            status: statusStr,
        };
    });
    const rawProfile = (profile ?? {});
    res.json({
        profile,
        stats: {
            pendingAssignments: pendingCount,
            completedAssignments: completedCount,
            overdueAssignments: overdueCount,
            codingStreak: Number(rawProfile.coding_streak ?? rawProfile.streak ?? 0),
            longestStreak: Number(rawProfile.longest_streak ?? 0),
            totalSolved: Number(rawProfile.total_solved ?? completedCount),
            totalPoints: Number(rawProfile.total_points ?? 0),
            currentRating: Number(rawProfile.current_rating ?? 1000),
            submissionsCount: submissions?.length ?? 0,
        },
        upcomingAssignments,
        announcements: announcements ?? [],
    });
}));
/**
 * GET /api/dashboard/assignments
 */
router.get('/assignments', asyncHandler(async (req, res) => {
    const supabase = createUserSupabaseClient(req.accessToken);
    const user = req.user;
    const [{ data: assignments, error: aErr }, { data: assignmentProblems }, { data: problems }, { data: progressRows }, { data: submissions }, { data: memberships },] = await Promise.all([
        supabase.from('assignments').select('*').eq('is_published', true).order('due_at', { ascending: true, nullsFirst: false }).limit(100),
        supabase.from('assignment_problems').select('*').order('position', { ascending: true }).limit(300),
        supabase.from('problems').select('*').limit(300),
        supabase.from('student_progress').select('*').eq('user_id', user.id).limit(300),
        supabase.from('submissions').select('*').eq('user_id', user.id).limit(300),
        supabase.from('batch_members').select('batch_id').eq('user_id', user.id),
    ]);
    if (aErr)
        throw new AppError(500, aErr.message, 'DB_ERROR');
    const myBatchIds = new Set((memberships ?? []).map((m) => String(m.batch_id)));
    const assignmentMap = new Map((assignments ?? [])
        .filter((a) => myBatchIds.has(String(a.batch_id)))
        .map((a) => [String(a.id), a]));
    const problemMap = new Map((problems ?? []).map((p) => [String(p.id), p]));
    const progressMap = new Map((progressRows ?? []).map((sp) => [
        `${String(sp.assignment_id)}:${String(sp.problem_id)}`,
        sp,
    ]));
    const subMap = new Map((submissions ?? []).map((s) => [String(s.problem_id), s]));
    const items = (assignmentProblems ?? [])
        .filter((ap) => assignmentMap.has(String(ap.assignment_id)))
        .map((ap) => {
        const aid = String(ap.assignment_id);
        const pid = String(ap.problem_id);
        const a = assignmentMap.get(aid) ?? {};
        const p = problemMap.get(pid) ?? {};
        const prog = progressMap.get(`${aid}:${pid}`) ?? null;
        const sub = subMap.get(pid) ?? null;
        return {
            id: `${aid}-${pid}`,
            points: Number(ap.points ?? 10),
            position: Number(ap.position ?? 0),
            assignment: a,
            problem: p,
            progress: prog,
            submission: sub,
        };
    });
    res.json({ assignments: items });
}));
/**
 * GET /api/dashboard/leaderboard
 * Queries the live `leaderboard` view.
 */
router.get('/leaderboard', asyncHandler(async (req, res) => {
    const supabase = createUserSupabaseClient(req.accessToken);
    const { data, error } = await supabase.from('leaderboard').select('*').limit(100);
    if (error)
        throw new AppError(500, error.message, 'DB_ERROR');
    res.json({
        leaderboard: (data ?? []).map((row, index) => ({
            rank: Number(row.rank ?? index + 1),
            ...row,
        })),
    });
}));
/**
 * GET /api/dashboard/cohort
 * Queries live `batches`, `batch_members`, and `announcements`.
 */
router.get('/cohort', asyncHandler(async (req, res) => {
    const supabase = createUserSupabaseClient(req.accessToken);
    const user = req.user;
    const [{ data: batches, error: bErr }, { data: members }, { data: announcements }] = await Promise.all([
        supabase.from('batches').select('*').limit(50),
        supabase.from('batch_members').select('*').limit(500),
        supabase.from('announcements').select('*').order('created_at', { ascending: false }).limit(20),
    ]);
    if (bErr)
        throw new AppError(500, bErr.message, 'DB_ERROR');
    const myMemberships = (members ?? []).filter((m) => String(m.user_id ?? m.student_id) === user.id);
    const myBatchIds = new Set(myMemberships.map((m) => String(m.batch_id)));
    // Never return other batches when a student has no batch membership.
    if (myBatchIds.size === 0) {
        res.json({ cohorts: [] });
        return;
    }
    const visibleBatches = (batches ?? [])
        .filter((b) => myBatchIds.has(String(b.id)))
        .map((b) => {
        const bMembers = (members ?? []).filter((m) => String(m.batch_id) === String(b.id));
        return {
            batch: b,
            memberCount: bMembers.length,
            members: bMembers,
            announcements: (announcements ?? []).filter((ann) => !ann.batch_id || String(ann.batch_id) === String(b.id)),
        };
    });
    res.json({ cohorts: visibleBatches });
}));
/**
 * GET /api/dashboard/profile
 */
router.get('/profile', asyncHandler(async (req, res) => {
    const supabase = createUserSupabaseClient(req.accessToken);
    const user = req.user;
    const [{ data: profile }, { data: leetcodeAccounts }, { data: progress }, { data: submissions }] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', user.id).single(),
        supabase
            .from('leetcode_accounts')
            .select('user_id, username, profile_url, verification_status, last_checked_at, created_at, updated_at')
            .eq('user_id', user.id),
        supabase.from('student_progress').select('*').eq('user_id', user.id),
        supabase.from('submissions').select('*').eq('user_id', user.id).order('submitted_at', { ascending: false }).limit(50),
    ]);
    res.json({
        profile,
        leetcodeAccounts: leetcodeAccounts ?? [],
        progress: progress ?? [],
        submissions: submissions ?? [],
    });
}));
/**
 * PATCH /api/dashboard/profile
 * Updates ONLY verified existing safe columns on `profiles`: `display_name`, `bio`, `avatar_url`.
 */
router.patch('/profile', asyncHandler(async (req, res) => {
    const schema = z.object({
        displayName: z.string().trim().min(2).max(120).optional(),
        bio: z.string().trim().max(600).optional(),
        avatarUrl: z.string().url().max(500).optional(),
    });
    const body = schema.parse(req.body);
    const updates = {};
    if (body.displayName !== undefined)
        updates.display_name = body.displayName;
    if (body.bio !== undefined)
        updates.bio = body.bio;
    if (body.avatarUrl !== undefined)
        updates.avatar_url = body.avatarUrl;
    if (Object.keys(updates).length === 0) {
        throw new AppError(400, 'No valid profile fields provided.', 'NO_UPDATES');
    }
    const supabase = createUserSupabaseClient(req.accessToken);
    const { data, error } = await supabase
        .from('profiles')
        .update(updates)
        .eq('id', req.user.id)
        .select()
        .single();
    if (error)
        throw new AppError(400, error.message, 'PROFILE_UPDATE_FAILED');
    res.json({ profile: data });
}));
export default router;
