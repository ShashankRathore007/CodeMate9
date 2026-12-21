import assert from 'node:assert/strict';
import test from 'node:test';
import { ALLOWED_PROGRESS_STATUSES, ALLOWED_SUBMISSION_STATUSES, createAssignmentSchema, mapAdminDecisionToDbStatus, planSubmissionReview, resolveTargetAssignmentIds, } from '../services/submissionReview.service.js';
test('mapAdminDecisionToDbStatus maps verified to verified_solved and never emits raw verified', () => {
    assert.equal(mapAdminDecisionToDbStatus('verified'), 'verified_solved');
    assert.equal(mapAdminDecisionToDbStatus('verified_solved'), 'verified_solved');
    assert.equal(mapAdminDecisionToDbStatus('rejected'), 'rejected');
    assert.equal(mapAdminDecisionToDbStatus('unable_to_verify'), 'unable_to_verify');
    assert.equal(ALLOWED_SUBMISSION_STATUSES.has('verified'), false);
    assert.equal(ALLOWED_PROGRESS_STATUSES.has('completed'), false);
    assert.equal(ALLOWED_SUBMISSION_STATUSES.has('verified_solved'), true);
    assert.equal(ALLOWED_PROGRESS_STATUSES.has('verified_solved'), true);
});
test('planSubmissionReview approves pending submission once and syncs progress', () => {
    const plan = planSubmissionReview('pending', 'pending', 'verified');
    assert.equal(plan.shouldUpdate, true);
    assert.equal(plan.nextStatus, 'verified_solved');
    assert.equal(plan.shouldSyncProgress, true);
});
test('planSubmissionReview skips duplicate approval to avoid double points', () => {
    const plan = planSubmissionReview('verified_solved', 'verified_solved', 'verified');
    assert.equal(plan.shouldUpdate, false);
    assert.equal(plan.shouldSyncProgress, false);
    assert.equal(plan.nextStatus, 'verified_solved');
});
test('planSubmissionReview does not double-sync progress if already verified_solved', () => {
    const plan = planSubmissionReview('pending', 'verified_solved', 'verified');
    assert.equal(plan.shouldUpdate, true);
    assert.equal(plan.nextStatus, 'verified_solved');
    assert.equal(plan.shouldSyncProgress, false);
});
test('planSubmissionReview rejects pending submission and skips duplicate rejection', () => {
    const first = planSubmissionReview('pending', 'pending', 'rejected');
    assert.equal(first.shouldUpdate, true);
    assert.equal(first.nextStatus, 'rejected');
    assert.equal(first.shouldSyncProgress, false);
    const duplicate = planSubmissionReview('rejected', 'rejected', 'rejected');
    assert.equal(duplicate.shouldUpdate, false);
    assert.equal(duplicate.shouldSyncProgress, false);
});
test('planSubmissionReview refuses to downgrade an already verified_solved submission', () => {
    const downgrade = planSubmissionReview('verified_solved', 'verified_solved', 'rejected');
    assert.equal(downgrade.shouldUpdate, false);
    assert.equal(downgrade.shouldSyncProgress, false);
    assert.equal(downgrade.nextStatus, 'verified_solved');
});
test('resolveTargetAssignmentIds derives only real student-batch assignment links', () => {
    const assignmentsById = new Map([
        ['asg-1', { batch_id: 'batch-a' }],
        ['asg-2', { batch_id: 'batch-b' }],
    ]);
    // Only returns assignment in student's batch
    const derived = resolveTargetAssignmentIds({
        linkedAssignmentIds: ['asg-1', 'asg-2'],
        studentBatchIds: ['batch-a'],
        assignmentsById,
    });
    assert.deepEqual(derived, ['asg-1']);
    // Returns empty array when student has no matching batch (never invents an ID)
    const none = resolveTargetAssignmentIds({
        linkedAssignmentIds: ['asg-2'],
        studentBatchIds: ['batch-a'],
        assignmentsById,
    });
    assert.deepEqual(none, []);
    // Honors valid explicit assignmentId and rejects unlinked one
    const explicitValid = resolveTargetAssignmentIds({
        linkedAssignmentIds: ['asg-1', 'asg-2'],
        studentBatchIds: [],
        assignmentsById,
        explicitAssignmentId: 'asg-2',
    });
    assert.deepEqual(explicitValid, ['asg-2']);
    const explicitInvalid = resolveTargetAssignmentIds({
        linkedAssignmentIds: ['asg-1'],
        studentBatchIds: ['batch-a'],
        assignmentsById,
        explicitAssignmentId: 'asg-999',
    });
    assert.deepEqual(explicitInvalid, []);
});
test('createAssignmentSchema requires batchId and supports isPublished', () => {
    const missingBatch = createAssignmentSchema.safeParse({
        title: 'Week 1 Arrays',
    });
    assert.equal(missingBatch.success, false);
    const invalidBatch = createAssignmentSchema.safeParse({
        batchId: 'not-a-uuid',
        title: 'Week 1 Arrays',
    });
    assert.equal(invalidBatch.success, false);
    const defaultDraft = createAssignmentSchema.parse({
        batchId: '11111111-1111-4111-8111-111111111111',
        title: 'Week 1 Arrays',
    });
    assert.equal(defaultDraft.isPublished, false);
    const published = createAssignmentSchema.parse({
        batchId: '11111111-1111-4111-8111-111111111111',
        title: 'Week 1 Arrays',
        isPublished: true,
    });
    assert.equal(published.isPublished, true);
});
