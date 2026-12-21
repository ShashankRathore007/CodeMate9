import assert from 'node:assert/strict';
import test from 'node:test';
import { computeAdaptiveRecommendation, selectTargetDifficulty, } from '../services/adaptiveMentor.service.js';
import { parseCodeforcesProblemUrl } from '../services/catalog.js';
test('selectTargetDifficulty steps down when student struggles regardless of year', () => {
    assert.equal(selectTargetDifficulty(4, 25, 4, 0), 'easy');
    assert.equal(selectTargetDifficulty(3, 55, 3, 1), 'easy');
});
test('selectTargetDifficulty increases difficulty as mastery improves', () => {
    assert.equal(selectTargetDifficulty(1, 80, 0, 3), 'medium');
    assert.equal(selectTargetDifficulty(3, 85, 0, 4), 'hard');
});
test('computeAdaptiveRecommendation avoids completed problems and attaches 1-2 videos', () => {
    const rec = computeAdaptiveRecommendation({
        academicYear: 1,
        totalSolved: 2,
        currentRating: 1000,
        skills: [
            {
                topic: 'Arrays',
                masteryScore: 30,
                problemsAttempted: 4,
                problemsSolved: 1,
                failedAttempts: 3,
            },
        ],
        completedProblemUrls: ['https://leetcode.com/problems/two-sum/'],
        recentRecommendationUrls: [],
    });
    assert.notEqual(rec.problem.url, 'https://leetcode.com/problems/two-sum/');
    assert.ok(rec.videos.length >= 1 && rec.videos.length <= 2);
    assert.equal(rec.recommendedDifficulty, 'easy');
    assert.ok(rec.weakTopics.includes('Arrays'));
});
test('parseCodeforcesProblemUrl extracts contestId and problem index', () => {
    assert.deepEqual(parseCodeforcesProblemUrl('https://codeforces.com/problemset/problem/4/A'), {
        contestId: 4,
        index: 'A',
    });
    assert.deepEqual(parseCodeforcesProblemUrl('https://codeforces.com/contest/580/problem/c'), {
        contestId: 580,
        index: 'C',
    });
    assert.equal(parseCodeforcesProblemUrl('https://leetcode.com/problems/two-sum/'), null);
});
