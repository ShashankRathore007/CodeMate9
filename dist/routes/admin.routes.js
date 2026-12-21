import { Router } from 'express';
import { z } from 'zod';
import { env, getDefaultAiModel, isAiConfigured } from '../config/env.js';
import { createUserSupabaseClient } from '../config/supabase.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../services/audit.service.js';
import { DAILY_BATCH_NAME, getDailyChallengeAdminSummary, setDailyAutomationEnabled, syncDailyLeetCodeChallenge, } from '../services/dailyChallenge.service.js';
import { canTransitionMentorRequest, createProblemSchema, normalizeAssignmentProblems, reviewMentorRequestSchema, setAssignmentProblemsSchema, updateAssignmentSchema, } from '../services/featureWorkflows.service.js';
import { createAssignmentSchema, planSubmissionReview, resolveTargetAssignmentIds, } from '../services/submissionReview.service.js';
const router = Router();
router.use(authenticate, requireRole('admin'));
/**
 * GET /api/admin/overview
 * Uses ONLY verified existing tables: profiles, batches, assignments, problems, submissions, announcements.
 */
router.get('/overview', asyncHandler(async (req, res) => {
    const supabase = createUserSupabaseClient(req.accessToken);
    const [{ data: profiles }, { count: totalBatches }, { count: totalAssignments }, { count: totalProblems }, { data: submissions }, { count: totalAnnouncements },] = await Promise.all([
        supabase.from('profiles').select('id, role'),
        supabase.from('batches').select('id', { count: 'exact', head: true }),
        supabase.from('assignments').select('id', { count: 'exact', head: true }),
        supabase.from('problems').select('id', { count: 'exact', head: true }),
        supabase.from('submissions').select('id, verification_status'),
        supabase.from('announcements').select('id', { count: 'exact', head: true }),
    ]);
    const adminCount = (profiles ?? []).filter((p) => p.role === 'admin').length;
    const studentCount = (profiles ?? []).filter((p) => p.role !== 'admin').length;
    const verifiedSubmissions = (submissions ?? []).filter((s) => String(s.verification_status ?? '').toLowerCase() === 'verified_solved').length;
    const pendingSubmissions = (submissions ?? []).filter((s) => ['pending', 'unable_to_verify'].includes(String(s.verification_status ?? '').toLowerCase())).length;
    res.json({
        stats: {
            totalUsers: profiles?.length ?? 0,
            studentCount,
            adminCount,
            totalBatches: totalBatches ?? 0,
            totalAssignments: totalAssignments ?? 0,
            totalProblems: totalProblems ?? 0,
            totalAnnouncements: totalAnnouncements ?? 0,
            verifiedSubmissions,
            pendingSubmissions,
        },
        aiConfig: {
            provider: env.AI_PROVIDER,
            model: getDefaultAiModel(),
            configured: isAiConfigured,
        },
    });
}));
/**
 * GET /api/admin/users
 * Lists profiles using existing columns (`display_name`, `role`).
 */
router.get('/users', asyncHandler(async (req, res) => {
    const supabase = createUserSupabaseClient(req.accessToken);
    const { role, search } = req.query;
    let query = supabase.from('profiles').select('*').order('created_at', { ascending: false });
    if (role && ['student', 'admin'].includes(role)) {
        query = query.eq('role', role);
    }
    const { data, error } = await query;
    if (error)
        throw new AppError(500, error.message, 'DB_ERROR');
    let users = data ?? [];
    if (search?.trim()) {
        const s = search.trim().toLowerCase();
        users = users.filter((u) => String(u.display_name ?? '').toLowerCase().includes(s));
    }
    res.json({ users });
}));
/**
 * PATCH /api/admin/users/:userId/role
 * Updates `profiles.role` (`student` or `admin` only until mentor permissions are approved).
 */
router.patch('/users/:userId/role', asyncHandler(async (req, res) => {
    const userId = z.string().uuid().parse(req.params.userId);
    const { role } = z.object({ role: z.enum(['student', 'admin']) }).parse(req.body);
    if (userId === req.user.id && role !== 'admin') {
        throw new AppError(400, 'You cannot remove your own administrator role.', 'SELF_DEMOTION');
    }
    const supabase = createUserSupabaseClient(req.accessToken);
    const { data, error } = await supabase
        .from('profiles')
        .update({ role })
        .eq('id', userId)
        .select()
        .single();
    if (error || !data)
        throw new AppError(404, error?.message || 'User not found.', 'ROLE_UPDATE_FAILED');
    await recordAuditLog({
        actor: req.user,
        action: 'user.role.updated',
        targetType: 'profile',
        targetId: userId,
        metadata: { role },
        ipAddress: req.ip,
    });
    res.json({ user: data });
}));
/**
 * BATCH MANAGEMENT (`batches` & `batch_members`)
 */
router.get('/batches', asyncHandler(async (req, res) => {
    const supabase = createUserSupabaseClient(req.accessToken);
    const [{ data: batches, error }, { data: members }] = await Promise.all([
        supabase.from('batches').select('*').order('created_at', { ascending: false }),
        supabase.from('batch_members').select('*'),
    ]);
    if (error)
        throw new AppError(500, error.message, 'DB_ERROR');
    const enriched = (batches ?? []).map((b) => ({
        ...b,
        memberCount: (members ?? []).filter((m) => m.batch_id === b.id).length,
    }));
    res.json({ batches: enriched });
}));
router.post('/batches', asyncHandler(async (req, res) => {
    const body = z
        .object({
        name: z.string().trim().min(2).max(120),
        description: z.string().trim().max(500).optional(),
    })
        .parse(req.body);
    const supabase = createUserSupabaseClient(req.accessToken);
    const { data, error } = await supabase
        .from('batches')
        .insert({
        name: body.name,
        ...(body.description !== undefined ? { description: body.description } : {}),
    })
        .select()
        .single();
    if (error)
        throw new AppError(400, error.message, 'BATCH_CREATE_FAILED');
    await recordAuditLog({
        actor: req.user,
        action: 'batch.created',
        targetType: 'batch',
        targetId: String(data.id),
        metadata: { name: body.name },
        ipAddress: req.ip,
    });
    res.status(201).json({ batch: data });
}));
router.post('/batches/:batchId/members', asyncHandler(async (req, res) => {
    const batchId = z.string().uuid().parse(req.params.batchId);
    const { userId } = z.object({ userId: z.string().uuid() }).parse(req.body);
    const supabase = createUserSupabaseClient(req.accessToken);
    const { data, error } = await supabase
        .from('batch_members')
        .upsert({ batch_id: batchId, user_id: userId }, { onConflict: 'batch_id,user_id' })
        .select()
        .single();
    if (error)
        throw new AppError(400, error.message, 'MEMBER_ADD_FAILED');
    res.status(201).json({ member: data });
}));
/**
 * SUBMISSION REVIEW (`submissions` & `student_progress`)
 */
router.get('/submissions', asyncHandler(async (req, res) => {
    const supabase = createUserSupabaseClient(req.accessToken);
    const { data, error } = await supabase
        .from('submissions')
        .select('*')
        .order('submitted_at', { ascending: false })
        .limit(100);
    if (error)
        throw new AppError(500, error.message, 'DB_ERROR');
    res.json({ submissions: data ?? [] });
}));
router.post('/submissions/:submissionId/review', asyncHandler(async (req, res) => {
    const submissionId = z.string().uuid().parse(req.params.submissionId);
    const body = z
        .object({
        decision: z.enum(['verified', 'verified_solved', 'rejected', 'unable_to_verify']),
        assignmentId: z.string().uuid().optional(),
        notes: z.string().trim().max(500).optional(),
    })
        .parse(req.body);
    const supabase = createUserSupabaseClient(req.accessToken);
    const { data: sub, error: fetchErr } = await supabase
        .from('submissions')
        .select('*')
        .eq('id', submissionId)
        .single();
    if (fetchErr || !sub)
        throw new AppError(404, 'Submission not found.', 'NOT_FOUND');
    const currentStatus = String(sub.verification_status ?? 'pending');
    // Derive real `assignment_id`(s) from `assignment_problems`, `assignments`, and `batch_members`.
    // Never invent an assignment_id when no real relationship exists.
    let targetAssignmentIds = [];
    if (sub.user_id && sub.problem_id) {
        const [{ data: apRows }, { data: memberRows }, { data: dailyBatch }] = await Promise.all([
            supabase
                .from('assignment_problems')
                .select('assignment_id')
                .eq('problem_id', sub.problem_id),
            supabase
                .from('batch_members')
                .select('batch_id')
                .eq('user_id', sub.user_id),
            supabase
                .from('batches')
                .select('id')
                .eq('name', DAILY_BATCH_NAME)
                .maybeSingle(),
        ]);
        const linkedIds = (apRows ?? []).map((r) => String(r.assignment_id));
        const studentBatchIds = (memberRows ?? []).map((r) => String(r.batch_id));
        const globalBatchIds = dailyBatch?.id ? [String(dailyBatch.id)] : [];
        const assignmentsById = new Map();
        if (linkedIds.length > 0) {
            const { data: assignmentRows } = await supabase
                .from('assignments')
                .select('id, batch_id')
                .in('id', linkedIds);
            for (const a of assignmentRows ?? []) {
                assignmentsById.set(String(a.id), { batch_id: a.batch_id ? String(a.batch_id) : null });
            }
        }
        targetAssignmentIds = resolveTargetAssignmentIds({
            linkedAssignmentIds: linkedIds,
            studentBatchIds,
            assignmentsById,
            explicitAssignmentId: body.assignmentId,
            globalBatchIds,
        });
        if (body.assignmentId && targetAssignmentIds.length === 0) {
            throw new AppError(400, 'Specified assignmentId is not linked to this submission problem.', 'INVALID_ASSIGNMENT_LINK');
        }
    }
    const progressByAssignment = new Map();
    if (sub.user_id && sub.problem_id && targetAssignmentIds.length > 0) {
        const { data: progRows } = await supabase
            .from('student_progress')
            .select('assignment_id, status')
            .eq('user_id', sub.user_id)
            .eq('problem_id', sub.problem_id)
            .in('assignment_id', targetAssignmentIds);
        for (const row of progRows ?? []) {
            progressByAssignment.set(String(row.assignment_id), String(row.status ?? 'pending'));
        }
    }
    const allTargetsAlreadyVerified = targetAssignmentIds.length > 0 &&
        targetAssignmentIds.every((id) => String(progressByAssignment.get(id) ?? '').toLowerCase() === 'verified_solved');
    const currentProgressStatus = allTargetsAlreadyVerified ? 'verified_solved' : null;
    const plan = planSubmissionReview(currentStatus, currentProgressStatus, body.decision);
    if (!plan.shouldUpdate) {
        res.json({
            submission: sub,
            skippedDuplicate: true,
            message: plan.reason,
        });
        return;
    }
    // Atomic optimistic lock on current `verification_status` so concurrent duplicate
    // admin approvals cannot both transition the row or fire the DB trigger twice.
    const { data: updated, error } = await supabase
        .from('submissions')
        .update({
        verification_status: plan.nextStatus,
    })
        .eq('id', submissionId)
        .eq('verification_status', currentStatus)
        .select()
        .maybeSingle();
    if (error)
        throw new AppError(400, error.message, 'REVIEW_FAILED');
    if (!updated) {
        throw new AppError(409, 'Submission status was already changed by another review request.', 'CONFLICT_DUPLICATE_REVIEW');
    }
    // Synchronize `student_progress` ONLY for real linked `(user_id, assignment_id, problem_id)`
    // rows where the live submission-review trigger has not already set `verified_solved`.
    const syncedAssignmentIds = [];
    if (plan.shouldSyncProgress && sub.user_id && sub.problem_id && targetAssignmentIds.length > 0) {
        const { data: afterTriggerRows } = await supabase
            .from('student_progress')
            .select('assignment_id, status')
            .eq('user_id', sub.user_id)
            .eq('problem_id', sub.problem_id)
            .in('assignment_id', targetAssignmentIds);
        const afterMap = new Map((afterTriggerRows ?? []).map((r) => [
            String(r.assignment_id),
            String(r.status ?? '').toLowerCase(),
        ]));
        for (const assignmentId of targetAssignmentIds) {
            if (afterMap.get(assignmentId) === 'verified_solved')
                continue;
            const { error: syncErr } = await supabase.from('student_progress').upsert({
                user_id: sub.user_id,
                assignment_id: assignmentId,
                problem_id: sub.problem_id,
                status: 'verified_solved',
            }, { onConflict: 'user_id,assignment_id,problem_id' });
            if (syncErr) {
                throw new AppError(500, `Failed to synchronize student_progress: ${syncErr.message}`, 'PROGRESS_SYNC_FAILED');
            }
            syncedAssignmentIds.push(assignmentId);
        }
    }
    await recordAuditLog({
        actor: req.user,
        action: `submission.${plan.nextStatus}`,
        targetType: 'submission',
        targetId: submissionId,
        metadata: {
            previousStatus: currentStatus,
            nextStatus: plan.nextStatus,
            syncedAssignmentIds,
            notes: body.notes,
        },
        ipAddress: req.ip,
    });
    res.json({
        submission: updated,
        status: plan.nextStatus,
        syncedAssignmentIds,
        ...(plan.shouldSyncProgress && targetAssignmentIds.length === 0
            ? {
                warning: 'Submission status updated, but no linked assignment_problems row was found for this student/problem; student_progress was not modified.',
            }
            : {}),
    });
}));
/**
 * ANNOUNCEMENTS (`announcements`)
 */
router.post('/announcements', asyncHandler(async (req, res) => {
    const body = z
        .object({
        title: z.string().trim().min(2).max(160),
        body: z.string().trim().min(5).max(2000),
        batchId: z.string().uuid().optional(),
    })
        .parse(req.body);
    const supabase = createUserSupabaseClient(req.accessToken);
    const { data: announcement, error } = await supabase
        .from('announcements')
        .insert({
        title: body.title,
        body: body.body,
        ...(body.batchId ? { batch_id: body.batchId } : {}),
        created_by: req.user.id,
    })
        .select()
        .single();
    if (error)
        throw new AppError(400, error.message, 'ANNOUNCEMENT_FAILED');
    await recordAuditLog({
        actor: req.user,
        action: 'announcement.created',
        targetType: 'announcement',
        targetId: String(announcement.id),
        ipAddress: req.ip,
    });
    res.status(201).json({ announcement });
}));
/**
 * PROBLEM MANAGEMENT (`problems`)
 */
router.get('/problems', asyncHandler(async (req, res) => {
    const supabase = createUserSupabaseClient(req.accessToken);
    const { data, error } = await supabase
        .from('problems')
        .select('*')
        .order('created_at', { ascending: false });
    if (error)
        throw new AppError(500, error.message, 'DB_ERROR');
    res.json({ problems: data ?? [] });
}));
router.post('/problems', asyncHandler(async (req, res) => {
    const body = createProblemSchema.parse(req.body);
    const supabase = createUserSupabaseClient(req.accessToken);
    const { data, error } = await supabase
        .from('problems')
        .insert({
        title: body.title,
        platform: body.platform,
        problem_url: body.problemUrl,
        slug: body.slug,
        difficulty: body.difficulty,
        topic: body.topic,
        created_by: req.user.id,
    })
        .select()
        .single();
    if (error)
        throw new AppError(400, error.message, 'PROBLEM_CREATE_FAILED');
    await recordAuditLog({
        actor: req.user,
        action: 'problem.created',
        targetType: 'problem',
        targetId: String(data.id),
        metadata: { title: body.title, platform: body.platform, slug: body.slug },
        ipAddress: req.ip,
    });
    res.status(201).json({ problem: data });
}));
router.delete('/problems/:problemId', asyncHandler(async (req, res) => {
    const problemId = z.string().uuid().parse(req.params.problemId);
    const supabase = createUserSupabaseClient(req.accessToken);
    const { error } = await supabase.from('problems').delete().eq('id', problemId);
    if (error)
        throw new AppError(400, error.message, 'PROBLEM_DELETE_FAILED');
    res.json({ message: 'Problem deleted.' });
}));
/**
 * ASSIGNMENTS (`assignments` requires `batch_id` and supports `is_published`)
 */
router.get('/assignments', asyncHandler(async (req, res) => {
    const supabase = createUserSupabaseClient(req.accessToken);
    const [{ data: assignments, error }, { data: apRows }, { data: problems }] = await Promise.all([
        supabase.from('assignments').select('*').order('created_at', { ascending: false }),
        supabase.from('assignment_problems').select('*').order('position', { ascending: true }),
        supabase.from('problems').select('*'),
    ]);
    if (error)
        throw new AppError(500, error.message, 'DB_ERROR');
    const problemMap = new Map((problems ?? []).map((p) => [String(p.id), p]));
    const enriched = (assignments ?? []).map((a) => ({
        ...a,
        problems: (apRows ?? [])
            .filter((ap) => String(ap.assignment_id) === String(a.id))
            .sort((x, y) => Number(x.position ?? 0) - Number(y.position ?? 0))
            .map((ap) => ({
            assignment_id: ap.assignment_id,
            problem_id: ap.problem_id,
            points: ap.points,
            position: ap.position,
            problem: problemMap.get(String(ap.problem_id)) ?? null,
        })),
    }));
    res.json({ assignments: enriched });
}));
router.post('/assignments', asyncHandler(async (req, res) => {
    const body = createAssignmentSchema.parse(req.body);
    const supabase = createUserSupabaseClient(req.accessToken);
    const { data: batch, error: batchErr } = await supabase
        .from('batches')
        .select('id')
        .eq('id', body.batchId)
        .maybeSingle();
    if (batchErr)
        throw new AppError(500, batchErr.message, 'DB_ERROR');
    if (!batch)
        throw new AppError(404, 'Referenced batch not found.', 'BATCH_NOT_FOUND');
    const { data, error } = await supabase
        .from('assignments')
        .insert({
        batch_id: body.batchId,
        title: body.title,
        description: body.description,
        ...(body.startsAt !== undefined ? { starts_at: body.startsAt } : {}),
        due_at: body.dueAt ?? null,
        is_published: body.isPublished,
        created_by: req.user.id,
    })
        .select()
        .single();
    if (error)
        throw new AppError(400, error.message, 'ASSIGNMENT_CREATE_FAILED');
    await recordAuditLog({
        actor: req.user,
        action: 'assignment.created',
        targetType: 'assignment',
        targetId: String(data.id),
        metadata: { batchId: body.batchId, isPublished: body.isPublished },
        ipAddress: req.ip,
    });
    res.status(201).json({ assignment: data });
}));
router.patch('/assignments/:assignmentId', asyncHandler(async (req, res) => {
    const assignmentId = z.string().uuid().parse(req.params.assignmentId);
    const body = updateAssignmentSchema.parse(req.body);
    const supabase = createUserSupabaseClient(req.accessToken);
    const updates = {};
    if (body.batchId !== undefined)
        updates.batch_id = body.batchId;
    if (body.title !== undefined)
        updates.title = body.title;
    if (body.description !== undefined)
        updates.description = body.description;
    if (body.startsAt !== undefined)
        updates.starts_at = body.startsAt;
    if (body.dueAt !== undefined)
        updates.due_at = body.dueAt;
    if (body.isPublished !== undefined)
        updates.is_published = body.isPublished;
    if (Object.keys(updates).length === 0) {
        throw new AppError(400, 'No assignment fields provided to update.', 'NO_UPDATES');
    }
    const { data, error } = await supabase
        .from('assignments')
        .update(updates)
        .eq('id', assignmentId)
        .select()
        .single();
    if (error)
        throw new AppError(400, error.message, 'ASSIGNMENT_UPDATE_FAILED');
    res.json({ assignment: data });
}));
router.put('/assignments/:assignmentId/problems', asyncHandler(async (req, res) => {
    const assignmentId = z.string().uuid().parse(req.params.assignmentId);
    const body = setAssignmentProblemsSchema.parse(req.body);
    let normalized;
    try {
        normalized = normalizeAssignmentProblems(body.problems);
    }
    catch (err) {
        throw new AppError(400, err.message, 'DUPLICATE_PROBLEM');
    }
    const supabase = createUserSupabaseClient(req.accessToken);
    const { data: existingAssignment } = await supabase
        .from('assignments')
        .select('id')
        .eq('id', assignmentId)
        .maybeSingle();
    if (!existingAssignment) {
        throw new AppError(404, 'Assignment not found.', 'ASSIGNMENT_NOT_FOUND');
    }
    const { error: delErr } = await supabase
        .from('assignment_problems')
        .delete()
        .eq('assignment_id', assignmentId);
    if (delErr)
        throw new AppError(400, delErr.message, 'ASSIGNMENT_PROBLEMS_UPDATE_FAILED');
    if (normalized.length > 0) {
        const { error: insErr } = await supabase.from('assignment_problems').insert(normalized.map((item) => ({
            assignment_id: assignmentId,
            problem_id: item.problemId,
            points: item.points,
            position: item.position,
        })));
        if (insErr)
            throw new AppError(400, insErr.message, 'ASSIGNMENT_PROBLEMS_UPDATE_FAILED');
    }
    await recordAuditLog({
        actor: req.user,
        action: 'assignment.problems_updated',
        targetType: 'assignment',
        targetId: assignmentId,
        metadata: { count: normalized.length },
        ipAddress: req.ip,
    });
    res.json({ assignmentId, problems: normalized });
}));
/**
 * MENTOR REQUEST REVIEW (`mentor_requests` + `mentor_students` — requires approved migration)
 */
router.get('/mentor-requests', asyncHandler(async (req, res) => {
    const supabase = createUserSupabaseClient(req.accessToken);
    const { data, error } = await supabase
        .from('mentor_requests')
        .select('*')
        .order('created_at', { ascending: false });
    if (error) {
        if (error.message.includes('mentor_requests')) {
            throw new AppError(503, 'Mentor request migration has not been applied to Supabase yet.', 'MENTOR_SCHEMA_NOT_APPLIED');
        }
        throw new AppError(500, error.message, 'DB_ERROR');
    }
    const { data: profiles } = await supabase.from('profiles').select('id, display_name, avatar_url, role');
    const profileMap = new Map((profiles ?? []).map((p) => [String(p.id), p]));
    const requests = (data ?? []).map((r) => ({
        ...r,
        student_name: String(profileMap.get(String(r.user_id))?.display_name ?? 'Student'),
    }));
    res.json({ requests });
}));
router.post('/mentor-requests/:requestId/review', asyncHandler(async (req, res) => {
    const requestId = z.string().uuid().parse(req.params.requestId);
    const body = reviewMentorRequestSchema.parse(req.body);
    const supabase = createUserSupabaseClient(req.accessToken);
    const { data: existing, error: fetchErr } = await supabase
        .from('mentor_requests')
        .select('*')
        .eq('id', requestId)
        .maybeSingle();
    if (fetchErr) {
        if (fetchErr.message.includes('mentor_requests')) {
            throw new AppError(503, 'Mentor request migration has not been applied to Supabase yet.', 'MENTOR_SCHEMA_NOT_APPLIED');
        }
        throw new AppError(500, fetchErr.message, 'DB_ERROR');
    }
    if (!existing)
        throw new AppError(404, 'Mentor request not found.', 'NOT_FOUND');
    const currentStatus = String(existing.status ?? 'pending');
    if (!canTransitionMentorRequest(currentStatus, body.decision)) {
        throw new AppError(409, `Mentor request is already ${currentStatus}.`, 'REQUEST_ALREADY_REVIEWED');
    }
    const { data: updated, error: updateErr } = await supabase
        .from('mentor_requests')
        .update({
        status: body.decision,
        reviewed_by: req.user.id,
        reviewer_note: body.reviewerNote ?? null,
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
    })
        .eq('id', requestId)
        .eq('status', 'pending')
        .select()
        .maybeSingle();
    if (updateErr)
        throw new AppError(400, updateErr.message, 'REVIEW_FAILED');
    if (!updated)
        throw new AppError(409, 'Mentor request was already reviewed.', 'REQUEST_ALREADY_REVIEWED');
    if (body.decision === 'approved') {
        const { error: roleErr } = await supabase
            .from('profiles')
            .update({ role: 'mentor' })
            .eq('id', existing.user_id);
        if (roleErr) {
            throw new AppError(500, `Request approved, but failed to assign mentor role: ${roleErr.message}`, 'ROLE_UPDATE_FAILED');
        }
    }
    await recordAuditLog({
        actor: req.user,
        action: `mentor_request.${body.decision}`,
        targetType: 'mentor_request',
        targetId: requestId,
        metadata: { targetUserId: existing.user_id },
        ipAddress: req.ip,
    });
    res.json({ request: updated });
}));
router.post('/mentor-students', asyncHandler(async (req, res) => {
    const body = z
        .object({
        mentorId: z.string().uuid(),
        studentId: z.string().uuid(),
    })
        .parse(req.body);
    if (body.mentorId === body.studentId) {
        throw new AppError(400, 'A mentor cannot be assigned to themselves.', 'INVALID_ASSIGNMENT');
    }
    const supabase = createUserSupabaseClient(req.accessToken);
    const { data, error } = await supabase
        .from('mentor_students')
        .upsert({
        mentor_id: body.mentorId,
        student_id: body.studentId,
        assigned_by: req.user.id,
    }, { onConflict: 'mentor_id,student_id' })
        .select()
        .single();
    if (error) {
        if (error.message.includes('mentor_students')) {
            throw new AppError(503, 'Mentor schema migration has not been applied to Supabase yet.', 'MENTOR_SCHEMA_NOT_APPLIED');
        }
        throw new AppError(400, error.message, 'ASSIGN_FAILED');
    }
    res.status(201).json({ assignment: data });
}));
/**
 * DAILY LEETCODE AUTOMATION CONTROLS (admin-only)
 */
router.get('/daily-challenge/status', asyncHandler(async (_req, res) => {
    const summary = await getDailyChallengeAdminSummary();
    res.json(summary);
}));
router.patch('/daily-challenge/config', asyncHandler(async (req, res) => {
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    const state = setDailyAutomationEnabled(enabled);
    await recordAuditLog({
        actor: req.user,
        action: enabled ? 'daily_challenge.enabled' : 'daily_challenge.disabled',
        targetType: 'daily_automation',
        metadata: { enabled },
        ipAddress: req.ip,
    });
    const summary = await getDailyChallengeAdminSummary();
    res.json({ ...summary, state });
}));
router.post('/daily-challenge/refresh', asyncHandler(async (req, res) => {
    const result = await syncDailyLeetCodeChallenge({
        manual: true,
        actorId: req.user.id,
        respectEnabledFlag: false,
    });
    await recordAuditLog({
        actor: req.user,
        action: `daily_challenge.refresh.${result.status}`,
        targetType: 'daily_automation',
        targetId: result.assignmentId,
        metadata: { dateIst: result.dateIst, status: result.status, message: result.message },
        ipAddress: req.ip,
    });
    const summary = await getDailyChallengeAdminSummary();
    if (result.status === 'error') {
        res.status(502).json({ result, summary, error: result.message });
        return;
    }
    res.json({ result, summary });
}));
export default router;
