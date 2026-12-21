import { getDefaultAiModel, isAiConfigured } from '../config/env.js';
import { generateLlmJson, safeParseJson } from './aiProvider.service.js';
import { getVideosForTopic, PROBLEM_CATALOG } from './catalog.js';
const YEAR_TOPICS = {
    1: ['Programming Fundamentals', 'Loops & Patterns', 'Arrays', 'Strings', 'Basic Mathematics'],
    2: ['Binary Search', 'Sorting', 'Recursion & Backtracking', 'Hashing', 'Linked Lists', 'Stacks & Queues'],
    3: ['Trees & BST', 'Graphs', 'Dynamic Programming', 'Advanced DSA', 'Competitive Programming'],
    4: ['Advanced Problem Solving', 'Interview Preparation', 'Competitive Programming Mastery', 'Advanced Algorithms'],
};
export function selectTargetDifficulty(academicYear, topicMastery, failedAttempts, solvedCount) {
    // Never rely solely on academic year — factor in actual mastery and struggle signals.
    if (failedAttempts >= 3 || topicMastery < 30) {
        return 'easy';
    }
    if (topicMastery >= 75 && solvedCount >= 2) {
        return academicYear >= 2 ? 'hard' : 'medium';
    }
    if (academicYear === 1 && topicMastery < 65) {
        return 'easy';
    }
    if (topicMastery >= 45 || (academicYear >= 3 && failedAttempts < 2)) {
        return 'medium';
    }
    return 'easy';
}
/**
 * Pure adaptive selection engine (testable independently of DB/LLM).
 * Identifies weak topics, avoids completed/recently-recommended problems,
 * pulls in prerequisite topics when struggling, and attaches 1–2 educational videos.
 */
export function computeAdaptiveRecommendation(input) {
    const yearTopics = YEAR_TOPICS[input.academicYear] ?? YEAR_TOPICS[1];
    const excludedUrls = new Set([
        ...input.completedProblemUrls.map((u) => u.toLowerCase()),
        ...input.recentRecommendationUrls.map((u) => u.toLowerCase()),
    ]);
    // Rank topics combining existing skill gaps and year curriculum topics
    const skillMap = new Map(input.skills.map((s) => [s.topic.toLowerCase(), s]));
    const weakCandidates = input.skills
        .filter((s) => s.masteryScore < 60 || s.failedAttempts >= 2)
        .sort((a, b) => a.masteryScore - b.masteryScore - (a.failedAttempts - b.failedAttempts) * 5);
    const weakTopics = weakCandidates.length > 0
        ? weakCandidates.slice(0, 3).map((s) => s.topic)
        : yearTopics.filter((t) => {
            const sk = skillMap.get(t.toLowerCase());
            return !sk || sk.masteryScore < 70;
        }).slice(0, 3);
    const chosenTopic = weakTopics[0] ?? yearTopics[0];
    const chosenSkill = skillMap.get(chosenTopic.toLowerCase());
    const targetDifficulty = selectTargetDifficulty(input.academicYear, chosenSkill?.masteryScore ?? 20, chosenSkill?.failedAttempts ?? 0, chosenSkill?.problemsSolved ?? 0);
    const isStruggling = (chosenSkill?.failedAttempts ?? 0) >= 3;
    // Candidate problems not already completed or recently recommended
    const available = PROBLEM_CATALOG.filter((p) => !excludedUrls.has(p.url.toLowerCase()));
    const pool = available.length > 0 ? available : PROBLEM_CATALOG;
    // If struggling badly, prefer an easier prerequisite problem first
    let selectedProblem;
    if (isStruggling) {
        const topicSample = PROBLEM_CATALOG.find((p) => p.topic.toLowerCase() === chosenTopic.toLowerCase());
        const prereqs = topicSample?.prerequisites ?? [];
        selectedProblem = pool.find((p) => prereqs.includes(p.topic) && p.difficulty === 'easy');
    }
    // Exact topic + difficulty match
    if (!selectedProblem) {
        selectedProblem = pool.find((p) => p.topic.toLowerCase() === chosenTopic.toLowerCase() && p.difficulty === targetDifficulty);
    }
    // Same topic, any difficulty
    if (!selectedProblem) {
        selectedProblem = pool.find((p) => p.topic.toLowerCase() === chosenTopic.toLowerCase());
    }
    // Fallback to student's academic year & difficulty
    if (!selectedProblem) {
        selectedProblem =
            pool.find((p) => p.academicYears.includes(input.academicYear) && p.difficulty === targetDifficulty) ??
                pool.find((p) => p.academicYears.includes(input.academicYear)) ??
                pool[0];
    }
    const prerequisiteTopics = selectedProblem.prerequisites;
    const videos = getVideosForTopic(selectedProblem.topic, 2);
    const reasoningParts = [
        `Selected **${selectedProblem.title}** (${selectedProblem.platform}, ${selectedProblem.difficulty}) for **${selectedProblem.topic}**.`,
    ];
    if (chosenSkill) {
        reasoningParts.push(`Your current mastery in ${chosenTopic} is ${chosenSkill.masteryScore}/100 (${chosenSkill.problemsSolved} solved, ${chosenSkill.failedAttempts} failed attempts).`);
    }
    else {
        reasoningParts.push(`You have not yet recorded verified practice in ${chosenTopic}, which is a core Year ${input.academicYear} topic.`);
    }
    if (isStruggling && prerequisiteTopics.length > 0) {
        reasoningParts.push(`Because of repeated failed attempts, difficulty was stepped down and prerequisite concepts (${prerequisiteTopics.join(', ')}) were prioritized.`);
    }
    return {
        weakTopics: weakTopics.length > 0 ? weakTopics : [selectedProblem.topic],
        recommendedTopic: selectedProblem.topic,
        recommendedDifficulty: selectedProblem.difficulty,
        problem: selectedProblem,
        prerequisiteTopics,
        videos,
        reasoning: reasoningParts.join(' '),
    };
}
export async function generateAdaptiveRecommendation(input) {
    const base = computeAdaptiveRecommendation(input);
    if (!isAiConfigured) {
        return {
            ...base,
            source: 'rule_based_fallback',
            provider: 'rule_based',
            model: 'adaptive-engine-v1',
        };
    }
    const llm = await generateLlmJson('You are CodeMate AI Mentor, an encouraging DSA and competitive programming coach for college students. Return strictly valid JSON with keys: "reasoning" (2-3 concise sentences explaining why this problem and video sequence fit the student\'s actual performance) and "prerequisiteTips" (array of 1-2 short study tips). Do not change the problem URL or fabricate solved history.', JSON.stringify({
        academicYear: input.academicYear,
        totalSolved: input.totalSolved,
        currentRating: input.currentRating,
        weakTopics: base.weakTopics,
        selectedProblem: {
            title: base.problem.title,
            topic: base.problem.topic,
            difficulty: base.problem.difficulty,
            platform: base.problem.platform,
        },
        prerequisites: base.prerequisiteTopics,
        recentSkills: input.skills.slice(0, 6),
    }));
    if (!llm) {
        return {
            ...base,
            source: 'rule_based_fallback',
            provider: 'rule_based',
            model: 'adaptive-engine-v1',
        };
    }
    const parsed = safeParseJson(llm.text);
    return {
        ...base,
        reasoning: parsed?.reasoning?.trim() || base.reasoning,
        source: 'ai',
        provider: llm.provider,
        model: llm.model,
    };
}
export async function generateSolutionFeedback(params) {
    const videos = getVideosForTopic(params.topic, 2);
    const easierProblem = PROBLEM_CATALOG.find((p) => p.topic.toLowerCase() === params.topic.toLowerCase() &&
        p.difficulty === 'easy' &&
        p.title.toLowerCase() !== params.problemTitle.toLowerCase()) ??
        PROBLEM_CATALOG.find((p) => p.difficulty === 'easy' && p.title.toLowerCase() !== params.problemTitle.toLowerCase());
    if (isAiConfigured) {
        const llm = await generateLlmJson(`You are CodeMate AI Coding Mentor. Respond in strict JSON matching this shape:
{
  "summary": string,
  "optimalApproach": string (only if outcome=="solved" or requestFullSolution==true),
  "timeComplexity": string (optional),
  "spaceComplexity": string (optional),
  "alternatives": string[] (optional),
  "improvements": string[] (optional),
  "progressiveHints": string[] (3 progressive hints without giving away the complete code when outcome!="solved" and !requestFullSolution),
  "conceptExplanation": string (optional),
  "prerequisiteConcepts": string[] (optional)
}
Encourage independent problem-solving. Do NOT reveal the complete solution if outcome is "failed" or "struggling" unless requestFullSolution is true.`, JSON.stringify(params));
        if (llm) {
            const parsed = safeParseJson(llm.text);
            if (parsed?.summary) {
                return {
                    outcome: params.outcome,
                    summary: parsed.summary,
                    optimalApproach: parsed.optimalApproach,
                    timeComplexity: parsed.timeComplexity,
                    spaceComplexity: parsed.spaceComplexity,
                    alternatives: parsed.alternatives,
                    improvements: parsed.improvements,
                    progressiveHints: parsed.progressiveHints,
                    conceptExplanation: parsed.conceptExplanation,
                    prerequisiteConcepts: parsed.prerequisiteConcepts,
                    easierRecommendation: params.outcome === 'struggling' && easierProblem
                        ? {
                            title: easierProblem.title,
                            platform: easierProblem.platform,
                            difficulty: easierProblem.difficulty,
                            url: easierProblem.url,
                            topic: easierProblem.topic,
                        }
                        : undefined,
                    additionalVideos: params.outcome === 'struggling' ? videos : undefined,
                    source: 'ai',
                    provider: llm.provider,
                    model: llm.model,
                };
            }
        }
    }
    // Honest rule-based fallback when no external LLM key is configured
    const note = 'Structured coaching generated by CodeMate’s local adaptive engine (configure AI_PROVIDER and AI_API_KEY in server/.env to enable live LLM feedback).';
    if (params.outcome === 'solved') {
        return {
            outcome: 'solved',
            summary: `Great job completing ${params.problemTitle}! Review the complexity trade-offs below to lock in the pattern for ${params.topic}.`,
            optimalApproach: `Identify the core invariant for ${params.topic}. Compare whether a hash table, two-pointer pass, or sorted scan minimizes repeated work.`,
            timeComplexity: 'Aim to evaluate whether your solution is O(n) or O(n log n) vs brute-force O(n²).',
            spaceComplexity: 'Check if auxiliary data structures can be reduced to O(1) extra space where feasible.',
            alternatives: [
                'Compare brute-force vs optimized approach and document edge cases.',
                'Trace a dry-run on empty, single-element, and maximum-constraint inputs.',
            ],
            improvements: [
                'Note the key pattern takeaway in your submission notes for future revision.',
                'Try solving the next difficulty tier in this topic.',
            ],
            source: 'rule_based_fallback',
            provider: 'rule_based',
            model: getDefaultAiModel(),
            note,
        };
    }
    if (params.outcome === 'struggling' || params.attemptCount >= 3) {
        return {
            outcome: 'struggling',
            summary: `After ${params.attemptCount} attempts on ${params.problemTitle}, let's step back, reinforce the prerequisite intuition for ${params.topic}, and try a targeted warm-up first.`,
            progressiveHints: [
                `Re-read the problem constraints first — they usually hint at the intended time complexity for ${params.topic}.`,
                'Solve a tiny example (size 3–4) by hand and write down the exact decision made at each step.',
                'Check whether a prerequisite pattern (such as loops, hashing, or recursion base cases) is causing repeated mistakes.',
            ],
            conceptExplanation: `Break ${params.topic} problems into: (1) state/invariant, (2) transition or update rule, and (3) boundary conditions.`,
            prerequisiteConcepts: easierProblem?.prerequisites ?? ['Programming Fundamentals'],
            easierRecommendation: easierProblem
                ? {
                    title: easierProblem.title,
                    platform: easierProblem.platform,
                    difficulty: easierProblem.difficulty,
                    url: easierProblem.url,
                    topic: easierProblem.topic,
                }
                : undefined,
            additionalVideos: videos,
            source: 'rule_based_fallback',
            provider: 'rule_based',
            model: getDefaultAiModel(),
            note,
        };
    }
    return {
        outcome: 'failed',
        summary: `Keep going on ${params.problemTitle}! Here are progressive hints to guide you without spoiling the solution.`,
        progressiveHints: [
            `Hint 1 (Observation): Identify the bottleneck in a straightforward brute-force approach for ${params.topic}.`,
            'Hint 2 (Data structure): Ask which lookup or ordering operation happens most frequently and pick a structure suited for it.',
            'Hint 3 (Edge cases): Double-check off-by-one boundaries, duplicate values, integer overflow, and empty inputs.',
        ],
        conceptExplanation: `Most failed attempts on ${params.difficulty} ${params.topic} problems stem from either an unhandled edge case or choosing a state representation that misses an invariant.`,
        prerequisiteConcepts: easierProblem?.prerequisites ?? [],
        source: 'rule_based_fallback',
        provider: 'rule_based',
        model: getDefaultAiModel(),
        note,
    };
}
