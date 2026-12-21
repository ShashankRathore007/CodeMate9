import assert from 'node:assert/strict';
import test from 'node:test';
import { canTransitionMentorRequest, createMentorRequestSchema, createProblemSchema, normalizeAssignmentProblems, normalizeSlug, reviewMentorRequestSchema, setAssignmentProblemsSchema, updateAssignmentSchema, } from '../services/featureWorkflows.service.js';
test('createProblemSchema validates required fields, slug format, and URL', () => {
    const valid = createProblemSchema.parse({
        title: 'Two Sum',
        platform: 'leetcode',
        problemUrl: 'https://leetcode.com/problems/two-sum/',
        slug: 'two-sum',
        difficulty: 'easy',
        topic: 'Arrays',
    });
    assert.equal(valid.slug, 'two-sum');
    assert.equal(createProblemSchema.safeParse({
        title: 'Two Sum',
        platform: 'leetcode',
        problemUrl: 'not-a-url',
        slug: 'two-sum',
        difficulty: 'easy',
        topic: 'Arrays',
    }).success, false);
    assert.equal(createProblemSchema.safeParse({
        title: 'Two Sum',
        platform: 'leetcode',
        problemUrl: 'https://leetcode.com/problems/two-sum/',
        slug: 'Bad Slug!',
        difficulty: 'easy',
        topic: 'Arrays',
    }).success, false);
    assert.equal(normalizeSlug('  Two Sum (Easy)! '), 'two-sum-easy');
});
test('normalizeAssignmentProblems assigns sequential positions and rejects duplicates', () => {
    const ordered = normalizeAssignmentProblems([
        { problemId: 'p2', points: 50, position: 2 },
        { problemId: 'p1', points: 25, position: 0 },
    ]);
    assert.deepEqual(ordered, [
        { problemId: 'p1', points: 25, position: 0 },
        { problemId: 'p2', points: 50, position: 1 },
    ]);
    assert.throws(() => normalizeAssignmentProblems([
        { problemId: 'p1', points: 25, position: 0 },
        { problemId: 'p1', points: 50, position: 1 },
    ]), /Duplicate problem/);
});
test('setAssignmentProblemsSchema enforces positive points and updateAssignmentSchema supports publishing', () => {
    assert.equal(setAssignmentProblemsSchema.safeParse({
        problems: [{ problemId: '11111111-1111-4111-8111-111111111111', points: 0, position: 0 }],
    }).success, false);
    const published = updateAssignmentSchema.parse({ isPublished: true });
    assert.equal(published.isPublished, true);
});
test('mentor request schemas validate goals, topics, and admin review transitions', () => {
    assert.equal(createMentorRequestSchema.safeParse({
        goals: 'hi',
        topics: ['Graphs'],
    }).success, false);
    assert.equal(createMentorRequestSchema.safeParse({
        goals: 'Prepare for coding interviews',
        topics: [],
    }).success, false);
    const validReq = createMentorRequestSchema.parse({
        goals: 'Improve DP and Graphs for placements',
        topics: ['Dynamic Programming', 'Graphs & BFS/DFS'],
        message: 'Available on weekends',
    });
    assert.equal(validReq.topics.length, 2);
    const approval = reviewMentorRequestSchema.parse({
        decision: 'approved',
        reviewerNote: 'Strong progress.',
    });
    assert.equal(approval.decision, 'approved');
    assert.equal(canTransitionMentorRequest('pending', 'approved'), true);
    assert.equal(canTransitionMentorRequest('pending', 'rejected'), true);
    assert.equal(canTransitionMentorRequest('approved', 'rejected'), false);
    assert.equal(canTransitionMentorRequest('rejected', 'approved'), false);
});
