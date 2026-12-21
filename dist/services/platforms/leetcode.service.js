export function getLeetCodeProfileUrl(username) {
    return `https://leetcode.com/u/${encodeURIComponent(username.trim())}/`;
}
export async function checkLeetCodeProblemStatus(username, _problemSlug) {
    return {
        available: false,
        status: 'unable_to_verify',
        reason: 'LeetCode does not expose a universally supported public API for full submission-history verification. Please submit your Accepted submission link/proof for admin verification.',
        profileUrl: getLeetCodeProfileUrl(username),
    };
}
export function getLeetCodeOwnershipInstructions(verificationCode) {
    return `Add "${verificationCode}" to your LeetCode profile Summary (or request manual verification by a mentor/admin). Automated ownership checks are limited because LeetCode does not offer an official OAuth API.`;
}
