import { Router } from 'express';
import { createUserSupabaseClient } from '../config/supabase.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { createMentorRequestSchema } from '../services/featureWorkflows.service.js';
const router = Router();
router.use(authenticate);
function handleMissingMentorTable(err) {
    if (err.message?.includes('mentor_requests') ||
        err.message?.includes('mentor_students')) {
        throw new AppError(503, 'Mentor request tables are not yet applied in Supabase. Please approve and run supabase/PROPOSED_MENTOR_REQUEST_SYSTEM.sql.', 'MENTOR_SCHEMA_NOT_APPLIED');
    }
    throw new AppError(500, err.message || 'Database error', 'DB_ERROR');
}
/**
 * GET /api/mentor/requests/me
 * Authenticated student fetches their own mentor request status (pending / approved / rejected).
 */
router.get('/requests/me', asyncHandler(async (req, res) => {
    const supabase = createUserSupabaseClient(req.accessToken);
    const { data, error } = await supabase
        .from('mentor_requests')
        .select('*')
        .eq('user_id', req.user.id)
        .order('created_at', { ascending: false });
    if (error)
        handleMissingMentorTable(error);
    res.json({ requests: data ?? [] });
}));
/**
 * POST /api/mentor/requests
 * Authenticated student submits a mentor request. ALWAYS created as `pending`.
 * Never grants or modifies `profiles.role`.
 */
router.post('/requests', asyncHandler(async (req, res) => {
    const body = createMentorRequestSchema.parse(req.body);
    const supabase = createUserSupabaseClient(req.accessToken);
    const { data: existingPending, error: checkErr } = await supabase
        .from('mentor_requests')
        .select('id')
        .eq('user_id', req.user.id)
        .eq('status', 'pending')
        .maybeSingle();
    if (checkErr)
        handleMissingMentorTable(checkErr);
    if (existingPending) {
        throw new AppError(409, 'You already have a pending mentor request awaiting admin review.', 'REQUEST_EXISTS');
    }
    const { data, error } = await supabase
        .from('mentor_requests')
        .insert({
        user_id: req.user.id,
        goals: body.goals,
        topics: body.topics,
        message: body.message,
        status: 'pending',
    })
        .select()
        .single();
    if (error)
        handleMissingMentorTable(error);
    res.status(201).json({ request: data });
}));
/**
 * GET /api/mentor/students
 * Strictly restricted to approved `mentor` or `admin` roles.
 * Mentors only see students explicitly assigned to them in `mentor_students`.
 */
router.get('/students', requireRole('mentor', 'admin'), asyncHandler(async (req, res) => {
    const supabase = createUserSupabaseClient(req.accessToken);
    const user = req.user;
    let assignedStudentIds = [];
    if (user.roles.includes('admin')) {
        const { data: studentProfiles, error } = await supabase
            .from('profiles')
            .select('id, display_name, avatar_url, bio, role')
            .eq('role', 'student');
        if (error)
            throw new AppError(500, error.message, 'DB_ERROR');
        assignedStudentIds = (studentProfiles ?? []).map((p) => String(p.id));
    }
    else {
        const { data: links, error } = await supabase
            .from('mentor_students')
            .select('student_id')
            .eq('mentor_id', user.id);
        if (error)
            handleMissingMentorTable(error);
        assignedStudentIds = (links ?? []).map((l) => String(l.student_id));
    }
    if (assignedStudentIds.length === 0) {
        res.json({ students: [] });
        return;
    }
    const [{ data: profiles }, { data: progressRows }, { data: submissions }] = await Promise.all([
        supabase
            .from('profiles')
            .select('id, display_name, avatar_url, bio, role')
            .in('id', assignedStudentIds),
        supabase
            .from('student_progress')
            .select('user_id, assignment_id, problem_id, status, points_awarded')
            .in('user_id', assignedStudentIds),
        supabase
            .from('submissions')
            .select('id, user_id, problem_id, verification_status, submitted_at')
            .in('user_id', assignedStudentIds),
    ]);
    const students = (profiles ?? []).map((p) => {
        const uid = String(p.id);
        const myProg = (progressRows ?? []).filter((r) => String(r.user_id) === uid);
        const mySubs = (submissions ?? []).filter((s) => String(s.user_id) === uid);
        const solvedCount = myProg.filter((r) => String(r.status) === 'verified_solved').length;
        const totalPoints = myProg.reduce((sum, r) => sum + Number(r.points_awarded ?? 0), 0);
        const pendingReviews = mySubs.filter((s) => String(s.verification_status) === 'pending').length;
        return {
            id: uid,
            displayName: String(p.display_name ?? 'Student'),
            avatarUrl: p.avatar_url ?? null,
            bio: p.bio ?? '',
            solvedCount,
            totalPoints,
            pendingReviews,
        };
    });
    res.json({ students });
}));
export default router;
