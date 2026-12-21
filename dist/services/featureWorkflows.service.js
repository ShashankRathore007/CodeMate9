import { z } from 'zod';
export const createProblemSchema = z.object({
    title: z.string().trim().min(2, 'Problem title is required.').max(200),
    platform: z.enum(['leetcode', 'codeforces', 'codechef', 'atcoder', 'custom']).default('leetcode'),
    problemUrl: z.string().trim().url('A valid problem URL is required.').max(500),
    slug: z
        .string()
        .trim()
        .min(2, 'Problem slug is required.')
        .max(160)
        .regex(/^[a-z0-9-]+$/, 'Slug must contain only lowercase letters, numbers, and hyphens.'),
    difficulty: z.enum(['easy', 'medium', 'hard']),
    topic: z.string().trim().min(2, 'Topic is required.').max(120),
});
export const assignmentProblemItemSchema = z.object({
    problemId: z.string().uuid('Valid problemId UUID is required.'),
    points: z.coerce.number().int().min(1, 'Points must be at least 1.').max(10000),
    position: z.coerce.number().int().min(0),
});
export const setAssignmentProblemsSchema = z.object({
    problems: z.array(assignmentProblemItemSchema).max(100),
});
export const updateAssignmentSchema = z.object({
    batchId: z.string().uuid().optional(),
    title: z.string().trim().min(2).max(200).optional(),
    description: z.string().trim().max(1500).optional(),
    startsAt: z.string().datetime().optional(),
    dueAt: z.string().datetime().nullable().optional(),
    isPublished: z.boolean().optional(),
});
export const createMentorRequestSchema = z.object({
    goals: z.string().trim().min(5, 'Please describe your mentorship goals (min 5 characters).').max(1000),
    topics: z.array(z.string().trim().min(1).max(80)).min(1, 'Select at least one topic.').max(12),
    message: z.string().trim().max(1500).optional().default(''),
});
export const reviewMentorRequestSchema = z.object({
    decision: z.enum(['approved', 'rejected']),
    reviewerNote: z.string().trim().max(500).optional(),
});
export function normalizeSlug(raw) {
    return raw
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}
/**
 * Normalizes and validates assignment problem ordering:
 * - Rejects duplicate problem IDs.
 * - Assigns dense sequential 0-based positions preserving supplied order.
 */
export function normalizeAssignmentProblems(items) {
    const seen = new Set();
    const sorted = [...items].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    const result = [];
    for (const item of sorted) {
        if (seen.has(item.problemId)) {
            throw new Error(`Duplicate problem in assignment: ${item.problemId}`);
        }
        seen.add(item.problemId);
        result.push({
            problemId: item.problemId,
            points: item.points,
            position: result.length,
        });
    }
    return result;
}
/**
 * Validates mentor request status transitions so already-decided requests
 * cannot be overwritten arbitrarily.
 */
export function canTransitionMentorRequest(currentStatus, decision) {
    return currentStatus === 'pending' && (decision === 'approved' || decision === 'rejected');
}
