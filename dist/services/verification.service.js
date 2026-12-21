import { createUserSupabaseClient } from '../config/supabase.js';
import { parseCodeforcesProblemUrl } from './catalog.js';
import { checkCodeforcesProblemSolved } from './platforms/codeforces.service.js';
import { checkLeetCodeProblemStatus } from './platforms/leetcode.service.js';
import { resolveTargetAssignmentIds } from './submissionReview.service.js';
/**
 * Attempts automated verification using supported platform APIs against the live
 * `problems`, `leetcode_accounts`, `submissions`, and `student_progress` tables.
 * Uses ONLY confirmed DB status values:
 * - submissions.verification_status: pending | verified_solved | not_solved | unable_to_verify | rejected
 * - student_progress.status: pending | verified_solved | unable_to_verify | rejected
 */
export async function attemptAutomaticVerification(studentId, problemId, accessToken, codeforcesHandle, explicitAssignmentId) {
    const supabase = createUserSupabaseClient(accessToken);
    const [{ data: problem, error: pErr }, { data: lcAccount }, { data: apRows }, { data: memberRows }] = await Promise.all([
        supabase.from('problems').select('*').eq('id', problemId).single(),
        supabase
            .from('leetcode_accounts')
            .select('user_id, username, profile_url, verification_status')
            .eq('user_id', studentId)
            .maybeSingle(),
        supabase
            .from('assignment_problems')
            .select('assignment_id')
            .eq('problem_id', problemId),
        supabase
            .from('batch_members')
            .select('batch_id')
            .eq('user_id', studentId),
    ]);
    if (pErr || !problem) {
        throw new Error('Problem not found.');
    }
    const linkedIds = (apRows ?? []).map((r) => String(r.assignment_id));
    const studentBatchIds = (memberRows ?? []).map((r) => String(r.batch_id));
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
    const targetAssignmentIds = resolveTargetAssignmentIds({
        linkedAssignmentIds: linkedIds,
        studentBatchIds,
        assignmentsById,
        explicitAssignmentId,
    });
    if (targetAssignmentIds.length > 0) {
        const { data: existingProgressRows } = await supabase
            .from('student_progress')
            .select('assignment_id, status')
            .eq('user_id', studentId)
            .eq('problem_id', problemId)
            .in('assignment_id', targetAssignmentIds);
        const alreadyVerified = (existingProgressRows ?? []).length === targetAssignmentIds.length &&
            (existingProgressRows ?? []).every((r) => String(r.status ?? '').toLowerCase() === 'verified_solved');
        if (alreadyVerified) {
            return {
                verificationStatus: 'verified_solved',
                method: 'manual_proof',
                message: 'This problem is already verified_solved.',
                evidence: {},
            };
        }
    }
    const rawProblem = problem;
    const platform = String(rawProblem.platform ?? 'leetcode').toLowerCase();
    const problemUrl = String(rawProblem.url ?? rawProblem.problem_url ?? rawProblem.link ?? '');
    const problemSlug = String(rawProblem.slug ?? rawProblem.title ?? '');
    let outcome;
    if (platform === 'codeforces') {
        if (!codeforcesHandle) {
            outcome = {
                verificationStatus: 'unable_to_verify',
                method: 'codeforces_api',
                message: 'Provide your Codeforces handle or submit manual proof for admin review.',
                evidence: {},
            };
        }
        else {
            const cfId = parseCodeforcesProblemUrl(problemUrl);
            if (!cfId) {
                outcome = {
                    verificationStatus: 'unable_to_verify',
                    method: 'codeforces_api',
                    message: 'Could not parse Codeforces contest/problem ID from URL. Submit proof for admin review.',
                    evidence: { problemUrl },
                };
            }
            else {
                try {
                    const check = await checkCodeforcesProblemSolved(codeforcesHandle, cfId.contestId, cfId.index);
                    if (check.solved) {
                        outcome = {
                            verificationStatus: 'verified_solved',
                            method: 'codeforces_api',
                            message: `Accepted submission confirmed on Codeforces (Submission #${check.submissionId}).`,
                            evidence: { ...check, handle: codeforcesHandle },
                        };
                    }
                    else {
                        outcome = {
                            verificationStatus: 'not_solved',
                            method: 'codeforces_api',
                            message: check.attempts > 0
                                ? `Found ${check.attempts} attempt(s) on Codeforces, but no Accepted (OK) verdict yet.`
                                : 'No matching submission detected on Codeforces yet.',
                            evidence: { ...check, handle: codeforcesHandle },
                        };
                    }
                }
                catch (err) {
                    outcome = {
                        verificationStatus: 'unable_to_verify',
                        method: 'codeforces_api',
                        message: `Codeforces API temporarily unavailable: ${err.message}. Submit manual proof for admin review.`,
                        evidence: { error: err.message },
                    };
                }
            }
        }
    }
    else if (platform === 'leetcode') {
        if (!lcAccount?.username) {
            outcome = {
                verificationStatus: 'unable_to_verify',
                method: 'leetcode_api',
                message: 'Link your LeetCode username on your profile and submit your Accepted submission link/proof for admin review.',
                evidence: {},
            };
        }
        else {
            const lc = await checkLeetCodeProblemStatus(lcAccount.username, problemSlug);
            outcome = {
                verificationStatus: lc.status,
                method: 'leetcode_api',
                message: lc.reason,
                evidence: { profileUrl: lc.profileUrl, available: lc.available },
            };
        }
    }
    else {
        outcome = {
            verificationStatus: 'unable_to_verify',
            method: 'manual_proof',
            message: `Automatic verification is not available for ${platform}. Please submit your submission URL or proof for admin review.`,
            evidence: { platform },
        };
    }
    // Persist into `submissions` using `verification_status` (confirmed DB enum/CHECK values).
    await supabase.from('submissions').insert({
        user_id: studentId,
        problem_id: problemId,
        verification_status: outcome.verificationStatus,
        submission_url: outcome.evidence.submissionUrl ?? null,
    });
    // Update `student_progress` to `verified_solved` ONLY for real linked assignment_id(s)
    // if the live DB trigger didn't already set them. Never invent an assignment_id.
    if (outcome.verificationStatus === 'verified_solved' && targetAssignmentIds.length > 0) {
        const { data: afterTriggerRows } = await supabase
            .from('student_progress')
            .select('assignment_id, status')
            .eq('user_id', studentId)
            .eq('problem_id', problemId)
            .in('assignment_id', targetAssignmentIds);
        const afterMap = new Map((afterTriggerRows ?? []).map((r) => [
            String(r.assignment_id),
            String(r.status ?? '').toLowerCase(),
        ]));
        for (const assignmentId of targetAssignmentIds) {
            if (afterMap.get(assignmentId) === 'verified_solved')
                continue;
            await supabase.from('student_progress').upsert({
                user_id: studentId,
                assignment_id: assignmentId,
                problem_id: problemId,
                status: 'verified_solved',
            }, { onConflict: 'user_id,assignment_id,problem_id' });
        }
    }
    return outcome;
}
