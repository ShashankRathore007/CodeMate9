import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDailyAssignmentTitle, dailyPointsForDifficulty, fetchLeetCodeDailyChallengeWithRetry, getIstDateKey, getIstDayWindowUtc, msUntilNextIstMidnight, normalizeLeetCodeDifficulty, parseDailyDateFromTitle, } from '../services/dailyChallenge.service.js';
test('getIstDateKey converts UTC timestamps accurately to Asia/Kolkata date', () => {
    // 2026-12-20 18:29:59 UTC == 2026-12-20 23:59:59 IST
    assert.equal(getIstDateKey(new Date('2026-12-20T18:29:59Z')), '2026-12-20');
    // 2026-12-20 18:30:00 UTC == 2026-12-21 00:00:00 IST
    assert.equal(getIstDateKey(new Date('2026-12-20T18:30:00Z')), '2026-12-21');
});
test('getIstDayWindowUtc produces exact IST midnight-to-midnight UTC boundaries', () => {
    const win = getIstDayWindowUtc('2026-12-21');
    assert.equal(win.startsAt, '2026-12-20T18:30:00.000Z');
    assert.equal(win.dueAt, '2026-12-21T18:29:59.000Z');
});
test('msUntilNextIstMidnight computes exact delay to next 12:00 AM IST', () => {
    // At 2026-12-21 23:00:00 IST (17:30:00 UTC), next midnight is 1 hour (3,600,000 ms) away.
    const oneHourBefore = new Date('2026-12-21T17:30:00Z');
    assert.equal(msUntilNextIstMidnight(oneHourBefore), 3_600_000);
    // At 2026-12-21 00:00:00 IST (18:30:00 UTC prev day), next midnight is 24 hours away.
    const exactMidnight = new Date('2026-12-20T18:30:00Z');
    assert.equal(msUntilNextIstMidnight(exactMidnight), 86_400_000);
});
test('daily title builder, parser, and difficulty points work cleanly', () => {
    const title = buildDailyAssignmentTitle('2026-12-21');
    assert.equal(title, 'Daily Challenge — 2026-12-21');
    assert.equal(parseDailyDateFromTitle(title), '2026-12-21');
    assert.equal(parseDailyDateFromTitle('Unrelated Assignment'), null);
    assert.equal(normalizeLeetCodeDifficulty('Easy'), 'easy');
    assert.equal(normalizeLeetCodeDifficulty('HARD'), 'hard');
    assert.equal(normalizeLeetCodeDifficulty('Medium'), 'medium');
    assert.equal(dailyPointsForDifficulty('easy'), 25);
    assert.equal(dailyPointsForDifficulty('medium'), 50);
    assert.equal(dailyPointsForDifficulty('hard'), 100);
});
test('fetchLeetCodeDailyChallengeWithRetry retries transient failures and parses response', async () => {
    let calls = 0;
    const mockFetch = (async () => {
        calls += 1;
        if (calls === 1) {
            return new Response('temporary error', { status: 503 });
        }
        return new Response(JSON.stringify({
            data: {
                activeDailyCodingChallengeQuestion: {
                    date: '2026-12-21',
                    link: '/problems/two-sum/',
                    question: {
                        title: 'Two Sum',
                        titleSlug: 'two-sum',
                        difficulty: 'Easy',
                        frontendQuestionId: '1',
                        topicTags: [{ name: 'Array' }, { name: 'Hash Table' }],
                    },
                },
            },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    const q = await fetchLeetCodeDailyChallengeWithRetry({
        maxAttempts: 3,
        retryDelaysMs: [1, 1],
        fetchImpl: mockFetch,
    });
    assert.equal(calls, 2);
    assert.equal(q.title, 'Two Sum');
    assert.equal(q.slug, 'two-sum');
    assert.equal(q.difficulty, 'easy');
    assert.equal(q.points, 25);
    assert.deepEqual(q.topics, ['Array', 'Hash Table']);
    assert.equal(q.problemUrl, 'https://leetcode.com/problems/two-sum/');
});
test('fetchLeetCodeDailyChallengeWithRetry throws descriptive error after max attempts', async () => {
    let calls = 0;
    const failingFetch = (async () => {
        calls += 1;
        return new Response('down', { status: 500 });
    });
    await assert.rejects(() => fetchLeetCodeDailyChallengeWithRetry({
        maxAttempts: 2,
        retryDelaysMs: [1],
        fetchImpl: failingFetch,
    }), /Failed to fetch LeetCode Daily Challenge after 2 attempts/);
    assert.equal(calls, 2);
});
