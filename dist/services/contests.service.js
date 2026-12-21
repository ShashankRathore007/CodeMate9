import { env } from '../config/env.js';
import { getCodeforcesUpcomingContests } from './platforms/codeforces.service.js';
let cachedContests = [];
let cachedSources = [];
let lastFetchedAt = null;
/**
 * Fetches upcoming/live contests from official public APIs with in-memory TTL caching.
 * Note: `contests` table does not exist in the current live Supabase schema.
 */
export async function refreshContestsFromSources() {
    const sources = [];
    const contests = [];
    try {
        const cfContests = await getCodeforcesUpcomingContests();
        const rows = cfContests
            .filter((c) => c.startTimeSeconds)
            .slice(0, 40)
            .map((c) => {
            const start = new Date(c.startTimeSeconds * 1000);
            const end = new Date((c.startTimeSeconds + c.durationSeconds) * 1000);
            return {
                id: `cf-${c.id}`,
                externalId: String(c.id),
                platform: 'codeforces',
                name: c.name,
                startTime: start.toISOString(),
                endTime: end.toISOString(),
                durationSeconds: c.durationSeconds,
                url: `https://codeforces.com/contest/${c.id}`,
                status: c.phase === 'CODING' ? 'live' : 'upcoming',
                sourceStatus: 'live',
            };
        });
        contests.push(...rows);
        sources.push({
            platform: 'codeforces',
            sourceStatus: 'live',
            message: `Synced ${rows.length} upcoming/live Codeforces contests.`,
        });
    }
    catch (err) {
        sources.push({
            platform: 'codeforces',
            sourceStatus: 'unavailable',
            message: `Could not reach Codeforces API: ${err.message}.`,
        });
    }
    sources.push({
        platform: 'leetcode',
        sourceStatus: 'unavailable',
        message: 'No official public API feed configured. Visit https://leetcode.com/contest/',
    }, {
        platform: 'codechef',
        sourceStatus: 'unavailable',
        message: 'No official public API feed configured. Visit https://www.codechef.com/contests',
    }, {
        platform: 'atcoder',
        sourceStatus: 'unavailable',
        message: 'No official public API feed configured. Visit https://atcoder.jp/contests/',
    });
    cachedContests = contests;
    cachedSources = sources;
    lastFetchedAt = new Date().toISOString();
    return { contests, syncedCount: contests.length, sources };
}
export function getCachedContests() {
    return { contests: cachedContests, sources: cachedSources, lastFetchedAt };
}
export function shouldRefreshContests(ts) {
    if (!ts)
        return true;
    const ageMinutes = (Date.now() - new Date(ts).getTime()) / 60000;
    return ageMinutes >= env.CONTEST_CACHE_TTL_MINUTES;
}
