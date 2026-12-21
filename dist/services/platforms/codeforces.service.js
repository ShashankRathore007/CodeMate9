import { env } from '../../config/env.js';
async function cfFetch(path) {
    const url = `${env.CODEFORCES_API_BASE}${path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
        const res = await fetch(url, {
            signal: controller.signal,
            headers: { Accept: 'application/json' },
        });
        if (!res.ok) {
            throw new Error(`Codeforces API HTTP ${res.status}`);
        }
        const payload = (await res.json());
        if (payload.status !== 'OK' || payload.result === undefined) {
            throw new Error(payload.comment || 'Codeforces API returned non-OK status');
        }
        return payload.result;
    }
    finally {
        clearTimeout(timer);
    }
}
export async function getCodeforcesUser(handle) {
    const users = await cfFetch(`/user.info?handles=${encodeURIComponent(handle)}`);
    if (!users.length) {
        throw new Error(`Codeforces user "${handle}" not found.`);
    }
    return users[0];
}
export async function getCodeforcesSubmissions(handle, count = 200) {
    return cfFetch(`/user.status?handle=${encodeURIComponent(handle)}&from=1&count=${count}`);
}
export async function getCodeforcesUpcomingContests() {
    const contests = await cfFetch('/contest.list?gym=false');
    return contests.filter((c) => c.phase === 'BEFORE' || c.phase === 'CODING');
}
/**
 * Checks whether a student has verified ownership by placing their CodeMate verification code
 * temporarily in their Codeforces profile firstName, lastName, or organization field.
 */
export async function verifyCodeforcesOwnership(handle, verificationCode) {
    const user = await getCodeforcesUser(handle);
    const fields = [user.firstName, user.lastName, user.organization]
        .filter(Boolean)
        .map((f) => f.trim());
    const matched = fields.some((f) => f.includes(verificationCode));
    return {
        verified: matched,
        user,
        reason: matched
            ? undefined
            : `Add "${verificationCode}" to your Codeforces profile First Name or Organization, then click Verify Ownership again.`,
    };
}
/**
 * Checks for an Accepted ('OK') submission on Codeforces matching contestId + index.
 */
export async function checkCodeforcesProblemSolved(handle, contestId, index) {
    const submissions = await getCodeforcesSubmissions(handle, 500);
    const matching = submissions.filter((s) => (s.contestId ?? s.problem.contestId) === contestId &&
        s.problem.index.toUpperCase() === index.toUpperCase());
    const accepted = matching.find((s) => s.verdict === 'OK');
    if (accepted) {
        return {
            solved: true,
            submissionId: accepted.id,
            submittedAt: new Date(accepted.creationTimeSeconds * 1000).toISOString(),
            language: accepted.programmingLanguage,
            submissionUrl: `https://codeforces.com/contest/${contestId}/submission/${accepted.id}`,
            attempts: matching.length,
        };
    }
    return {
        solved: false,
        attempts: matching.length,
    };
}
