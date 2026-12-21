import { z } from 'zod';
export const ALLOWED_SUBMISSION_STATUSES = new Set([
    'pending',
    'verified_solved',
    'not_solved',
    'unable_to_verify',
    'rejected',
]);
export const ALLOWED_PROGRESS_STATUSES = new Set([
    'pending',
    'verified_solved',
    'unable_to_verify',
    'rejected',
]);
/**
 * Maps an admin review action to the confirmed live database value for
 * `submissions.verification_status` and `student_progress.status`.
 * Never returns `"verified"` or `"completed"`.
 */
export function mapAdminDecisionToDbStatus(decision) {
    switch (decision) {
        case 'verified':
        case 'verified_solved':
            return 'verified_solved';
        case 'rejected':
            return 'rejected';
        case 'unable_to_verify':
            return 'unable_to_verify';
    }
}
/**
 * Determines whether a submission review transition should execute.
 * Prevents duplicate reviews, duplicate trigger invocations, and double-awarded points.
 */
export function planSubmissionReview(currentSubmissionStatus, currentProgressStatus, decision) {
    const nextStatus = mapAdminDecisionToDbStatus(decision);
    const current = String(currentSubmissionStatus ?? 'pending').toLowerCase();
    const progress = String(currentProgressStatus ?? '').toLowerCase();
    // Never allow re-verifying or overwriting an already verified_solved submission.
    if (current === 'verified_solved') {
        return {
            shouldUpdate: false,
            shouldSyncProgress: false,
            nextStatus: 'verified_solved',
            reason: 'Submission is already verified_solved; duplicate review skipped.',
        };
    }
    // Skip no-op duplicate reviews (e.g. rejecting an already rejected submission).
    if (current === nextStatus) {
        return {
            shouldUpdate: false,
            shouldSyncProgress: false,
            nextStatus,
            reason: `Submission is already ${nextStatus}; duplicate review skipped.`,
        };
    }
    // Only synchronize progress to verified_solved if it is not already verified_solved.
    const shouldSyncProgress = nextStatus === 'verified_solved' && progress !== 'verified_solved';
    return {
        shouldUpdate: true,
        shouldSyncProgress,
        nextStatus,
    };
}
/**
 * Validated schema for creating an assignment in the live `public.assignments` table.
 * `batch_id` is required (NOT NULL in live DB), and `is_published` defaults to false.
 */
export const createAssignmentSchema = z.object({
    batchId: z.string().uuid('A valid batchId UUID is required.'),
    title: z.string().trim().min(2, 'Assignment title is required.').max(200),
    description: z.string().trim().max(1500).optional().default(''),
    startsAt: z.string().datetime().optional(),
    dueAt: z.string().datetime().optional(),
    isPublished: z.boolean().optional().default(false),
});
/**
 * Derives valid `assignment_id` values for a `(student, problem)` pair from real DB rows.
 * Never invents an assignment ID.
 */
export function resolveTargetAssignmentIds(params) {
    const linkedSet = new Set(params.linkedAssignmentIds.filter(Boolean));
    if (linkedSet.size === 0)
        return [];
    if (params.explicitAssignmentId) {
        return linkedSet.has(params.explicitAssignmentId) ? [params.explicitAssignmentId] : [];
    }
    const batchSet = new Set([
        ...params.studentBatchIds.filter(Boolean),
        ...(params.globalBatchIds ?? []).filter(Boolean),
    ]);
    if (batchSet.size === 0)
        return [];
    return Array.from(linkedSet).filter((assignmentId) => {
        const assignment = params.assignmentsById.get(assignmentId);
        return Boolean(assignment?.batch_id && batchSet.has(String(assignment.batch_id)));
    });
}
