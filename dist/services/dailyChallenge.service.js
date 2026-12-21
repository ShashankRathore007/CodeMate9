import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { isSupabaseConfigured } from '../config/env.js';
import { createUserSupabaseClient, requireSupabase } from '../config/supabase.js';
export const DAILY_TIMEZONE = 'Asia/Kolkata';
export const DAILY_BATCH_NAME = 'Daily LeetCode Challenges';
export const DAILY_BATCH_DESCRIPTION = 'Global daily LeetCode coding challenge batch automatically maintained by CodeMate (12:00 AM IST).';
export const DAILY_ASSIGNMENT_PREFIX = 'Daily Challenge — ';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATE_FILE_PATH = path.resolve(__dirname, '../../.daily-automation-state.json');
const DEFAULT_STATE = {
    enabled: true,
    lastRunAt: null,
    lastStatus: 'idle',
    lastError: null,
    lastDateIst: null,
    lastProblemTitle: null,
    lastProblemSlug: null,
};
const leetcodeResponseSchema = z.object({
    data: z.object({
        activeDailyCodingChallengeQuestion: z.object({
            date: z.string().min(8),
            link: z.string().min(1),
            question: z.object({
                title: z.string().min(1),
                titleSlug: z.string().min(1),
                difficulty: z.string().min(1),
                frontendQuestionId: z.string().optional(),
                topicTags: z
                    .array(z.object({
                    name: z.string().min(1),
                    slug: z.string().optional(),
                }))
                    .default([]),
            }),
        }),
    }),
});
/**
 * Returns the calendar date key (`YYYY-MM-DD`) in Asia/Kolkata (IST).
 */
export function getIstDateKey(date = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: DAILY_TIMEZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(date);
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    return `${year}-${month}-${day}`;
}
/**
 * Converts an IST calendar date (`YYYY-MM-DD`) into UTC ISO start/end boundaries
 * covering 00:00:00 IST through 23:59:59 IST.
 */
export function getIstDayWindowUtc(dateKey) {
    const start = new Date(`${dateKey}T00:00:00+05:30`);
    const end = new Date(`${dateKey}T23:59:59+05:30`);
    return {
        startsAt: start.toISOString(),
        dueAt: end.toISOString(),
    };
}
/**
 * Computes exact milliseconds until the next 12:00:00 AM IST (Asia/Kolkata).
 */
export function msUntilNextIstMidnight(now = new Date()) {
    const todayIst = getIstDateKey(now);
    const startOfTodayIst = new Date(`${todayIst}T00:00:00+05:30`).getTime();
    const nextMidnightIst = startOfTodayIst + 86_400_000;
    const delta = nextMidnightIst - now.getTime();
    return delta > 0 ? delta : 86_400_000;
}
export function getNextIstMidnightIso(now = new Date()) {
    return new Date(now.getTime() + msUntilNextIstMidnight(now)).toISOString();
}
export function buildDailyAssignmentTitle(dateKey) {
    return `${DAILY_ASSIGNMENT_PREFIX}${dateKey}`;
}
export function parseDailyDateFromTitle(title) {
    const m = String(title ?? '').match(/(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : null;
}
export function normalizeLeetCodeDifficulty(raw) {
    const lower = raw.trim().toLowerCase();
    if (lower === 'easy')
        return 'easy';
    if (lower === 'hard')
        return 'hard';
    return 'medium';
}
export function dailyPointsForDifficulty(difficulty) {
    if (difficulty === 'easy')
        return 25;
    if (difficulty === 'hard')
        return 100;
    return 50;
}
export function getDailyAutomationState() {
    try {
        if (!fs.existsSync(STATE_FILE_PATH))
            return { ...DEFAULT_STATE };
        const raw = JSON.parse(fs.readFileSync(STATE_FILE_PATH, 'utf8'));
        return {
            ...DEFAULT_STATE,
            ...raw,
            enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
        };
    }
    catch {
        return { ...DEFAULT_STATE };
    }
}
function saveDailyAutomationState(state) {
    try {
        fs.writeFileSync(STATE_FILE_PATH, JSON.stringify(state, null, 2), 'utf8');
    }
    catch (err) {
        console.error('[DailyChallenge] Failed to persist automation state:', err.message);
    }
}
export function setDailyAutomationEnabled(enabled) {
    const next = {
        ...getDailyAutomationState(),
        enabled,
    };
    saveDailyAutomationState(next);
    if (enabled) {
        scheduleNextMidnightRun();
    }
    else {
        stopDailyChallengeScheduler();
    }
    return next;
}
function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
/**
 * Fetches today's official LeetCode Daily Coding Challenge via GraphQL with retry backoff.
 */
export async function fetchLeetCodeDailyChallengeWithRetry(options = {}) {
    const maxAttempts = options.maxAttempts ?? 3;
    const retryDelaysMs = options.retryDelaysMs ?? [1000, 3000, 6000];
    const fetchFn = options.fetchImpl ?? fetch;
    const query = {
        query: 'query questionOfToday { activeDailyCodingChallengeQuestion { date link question { difficulty frontendQuestionId: questionFrontendId title titleSlug topicTags { name slug } } } }',
    };
    let lastError = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        try {
            const res = await fetchFn('https://leetcode.com/graphql', {
                method: 'POST',
                signal: controller.signal,
                headers: {
                    'Content-Type': 'application/json',
                    Referer: 'https://leetcode.com/problemset/all/',
                    'User-Agent': 'Mozilla/5.0 CodeMateDailyBot/1.0',
                },
                body: JSON.stringify(query),
            });
            if (!res.ok) {
                throw new Error(`LeetCode GraphQL HTTP ${res.status}`);
            }
            const json = await res.json();
            const parsed = leetcodeResponseSchema.parse(json);
            const daily = parsed.data.activeDailyCodingChallengeQuestion;
            const q = daily.question;
            const difficulty = normalizeLeetCodeDifficulty(q.difficulty);
            const topics = q.topicTags.map((t) => t.name.trim()).filter(Boolean);
            const relativeLink = daily.link.startsWith('/') ? daily.link : `/${daily.link}`;
            return {
                date: daily.date,
                title: q.title.trim(),
                slug: q.titleSlug.trim().toLowerCase(),
                problemUrl: `https://leetcode.com${relativeLink}`,
                difficulty,
                topics,
                topicLabel: topics.length > 0 ? topics.join(', ') : 'DSA',
                points: dailyPointsForDifficulty(difficulty),
                frontendQuestionId: q.frontendQuestionId,
            };
        }
        catch (err) {
            lastError = err;
            if (attempt < maxAttempts) {
                const waitMs = retryDelaysMs[attempt - 1] ?? 3000;
                await delay(waitMs);
            }
        }
        finally {
            clearTimeout(timer);
        }
    }
    throw new Error(`Failed to fetch LeetCode Daily Challenge after ${maxAttempts} attempts: ${lastError?.message ?? 'unknown error'}`);
}
/**
 * Ensures the dedicated global system batch for Daily LeetCode Challenges exists.
 */
async function ensureDailyBatchId(actorId) {
    const supabase = requireSupabase();
    const { data: existing, error: findErr } = await supabase
        .from('batches')
        .select('id')
        .eq('name', DAILY_BATCH_NAME)
        .maybeSingle();
    if (findErr)
        throw new Error(`Failed to check daily batch: ${findErr.message}`);
    if (existing?.id)
        return String(existing.id);
    const { data: created, error: createErr } = await supabase
        .from('batches')
        .insert({
        name: DAILY_BATCH_NAME,
        description: DAILY_BATCH_DESCRIPTION,
        is_active: true,
        ...(actorId ? { created_by: actorId } : {}),
    })
        .select('id')
        .single();
    if (createErr || !created?.id) {
        throw new Error(`Failed to create daily batch: ${createErr?.message ?? 'unknown error'}`);
    }
    return String(created.id);
}
let inFlightSync = null;
/**
 * Idempotently fetches and saves today's official LeetCode Daily Challenge into existing
 * Supabase tables (`batches`, `problems`, `assignments`, `assignment_problems`).
 * Prevents duplicate problems (by slug) and duplicate daily assignments (by IST date title).
 */
export async function syncDailyLeetCodeChallenge(options = {}) {
    if (inFlightSync)
        return inFlightSync;
    inFlightSync = (async () => {
        const dateIst = getIstDateKey();
        const state = getDailyAutomationState();
        if (options.respectEnabledFlag && !state.enabled) {
            return {
                status: 'disabled',
                dateIst,
                message: 'Daily LeetCode automation is currently disabled.',
            };
        }
        if (!isSupabaseConfigured) {
            const msg = 'Supabase is not configured in server/.env.';
            saveDailyAutomationState({
                ...state,
                lastRunAt: new Date().toISOString(),
                lastStatus: 'error',
                lastError: msg,
                lastDateIst: dateIst,
            });
            return { status: 'error', dateIst, message: msg };
        }
        try {
            const supabase = requireSupabase();
            const batchId = await ensureDailyBatchId(options.actorId);
            const assignmentTitle = buildDailyAssignmentTitle(dateIst);
            // Check for an existing daily assignment for this IST date (duplicate prevention).
            const { data: existingAssignment, error: findAsgErr } = await supabase
                .from('assignments')
                .select('id, title')
                .eq('batch_id', batchId)
                .eq('title', assignmentTitle)
                .maybeSingle();
            if (findAsgErr)
                throw new Error(`Failed checking daily assignment: ${findAsgErr.message}`);
            if (existingAssignment?.id) {
                const { data: existingLink } = await supabase
                    .from('assignment_problems')
                    .select('problem_id')
                    .eq('assignment_id', existingAssignment.id)
                    .maybeSingle();
                if (existingLink?.problem_id) {
                    const { data: existingProb } = await supabase
                        .from('problems')
                        .select('id, title, slug, problem_url, difficulty, topic')
                        .eq('id', existingLink.problem_id)
                        .maybeSingle();
                    saveDailyAutomationState({
                        ...state,
                        lastRunAt: new Date().toISOString(),
                        lastStatus: 'skipped',
                        lastError: null,
                        lastDateIst: dateIst,
                        lastProblemTitle: existingProb ? String(existingProb.title) : state.lastProblemTitle,
                        lastProblemSlug: existingProb ? String(existingProb.slug) : state.lastProblemSlug,
                    });
                    return {
                        status: 'duplicate',
                        dateIst,
                        batchId,
                        assignmentId: String(existingAssignment.id),
                        problemId: String(existingLink.problem_id),
                        message: `Daily challenge for ${dateIst} (IST) is already saved.`,
                    };
                }
            }
            // Fetch official LeetCode Daily Challenge (with automatic retries).
            const lc = await fetchLeetCodeDailyChallengeWithRetry();
            // Step 1: Reuse existing problem by slug + platform to prevent duplicates.
            let problemId;
            const { data: existingProblem, error: findProbErr } = await supabase
                .from('problems')
                .select('id')
                .eq('platform', 'leetcode')
                .eq('slug', lc.slug)
                .maybeSingle();
            if (findProbErr)
                throw new Error(`Failed checking problem duplicates: ${findProbErr.message}`);
            if (existingProblem?.id) {
                problemId = String(existingProblem.id);
            }
            else {
                const { data: insertedProblem, error: insProbErr } = await supabase
                    .from('problems')
                    .insert({
                    title: lc.title,
                    slug: lc.slug,
                    platform: 'leetcode',
                    problem_url: lc.problemUrl,
                    difficulty: lc.difficulty,
                    topic: lc.topicLabel,
                    ...(options.actorId ? { created_by: options.actorId } : {}),
                })
                    .select('id')
                    .single();
                if (insProbErr || !insertedProblem?.id) {
                    throw new Error(`Failed inserting daily problem: ${insProbErr?.message ?? 'unknown error'}`);
                }
                problemId = String(insertedProblem.id);
            }
            // Step 2: Create daily assignment if not already present.
            const window = getIstDayWindowUtc(dateIst);
            let assignmentId;
            if (existingAssignment?.id) {
                assignmentId = String(existingAssignment.id);
            }
            else {
                const { data: insertedAsg, error: insAsgErr } = await supabase
                    .from('assignments')
                    .insert({
                    batch_id: batchId,
                    title: assignmentTitle,
                    description: `Official LeetCode Daily Challenge for ${dateIst} (IST) · ${lc.title} · Topics: ${lc.topicLabel}`,
                    starts_at: window.startsAt,
                    due_at: window.dueAt,
                    is_published: true,
                    ...(options.actorId ? { created_by: options.actorId } : {}),
                })
                    .select('id')
                    .single();
                if (insAsgErr || !insertedAsg?.id) {
                    throw new Error(`Failed inserting daily assignment: ${insAsgErr?.message ?? 'unknown error'}`);
                }
                assignmentId = String(insertedAsg.id);
            }
            // Step 3: Link problem to assignment (idempotent upsert).
            const { error: linkErr } = await supabase.from('assignment_problems').upsert({
                assignment_id: assignmentId,
                problem_id: problemId,
                points: lc.points,
                position: 0,
            }, { onConflict: 'assignment_id,problem_id' });
            if (linkErr) {
                throw new Error(`Failed linking daily problem to assignment: ${linkErr.message}`);
            }
            saveDailyAutomationState({
                ...state,
                lastRunAt: new Date().toISOString(),
                lastStatus: 'success',
                lastError: null,
                lastDateIst: dateIst,
                lastProblemTitle: lc.title,
                lastProblemSlug: lc.slug,
            });
            return {
                status: 'inserted',
                dateIst,
                batchId,
                assignmentId,
                problemId,
                problem: lc,
                message: `Added LeetCode Daily Challenge for ${dateIst} (IST): "${lc.title}".`,
            };
        }
        catch (err) {
            const msg = err.message;
            saveDailyAutomationState({
                ...getDailyAutomationState(),
                lastRunAt: new Date().toISOString(),
                lastStatus: 'error',
                lastError: msg,
                lastDateIst: dateIst,
            });
            console.error('[DailyChallenge] Sync error:', msg);
            return { status: 'error', dateIst, message: msg };
        }
        finally {
            inFlightSync = null;
        }
    })();
    return inFlightSync;
}
/**
 * Returns today's and previous daily LeetCode challenges along with the caller's own
 * submission/progress status (caller's rows are fetched via RLS-enforced user client).
 */
export async function listDailyChallengesForUser(userId, accessToken) {
    const todayDateIst = getIstDateKey();
    const adminClient = requireSupabase();
    const userClient = createUserSupabaseClient(accessToken);
    const { data: dailyBatch } = await adminClient
        .from('batches')
        .select('id')
        .eq('name', DAILY_BATCH_NAME)
        .maybeSingle();
    if (!dailyBatch?.id) {
        return { todayDateIst, today: null, previous: [], items: [] };
    }
    const { data: assignments } = await adminClient
        .from('assignments')
        .select('id, title, description, starts_at, due_at, is_published')
        .eq('batch_id', dailyBatch.id)
        .eq('is_published', true)
        .order('starts_at', { ascending: false })
        .limit(60);
    if (!assignments || assignments.length === 0) {
        return { todayDateIst, today: null, previous: [], items: [] };
    }
    const assignmentIds = assignments.map((a) => String(a.id));
    const { data: links } = await adminClient
        .from('assignment_problems')
        .select('assignment_id, problem_id, points, position')
        .in('assignment_id', assignmentIds);
    const problemIds = Array.from(new Set((links ?? []).map((l) => String(l.problem_id))));
    const [problemsRes, progressRes, submissionsRes] = await Promise.all([
        problemIds.length > 0
            ? adminClient.from('problems').select('*').in('id', problemIds)
            : Promise.resolve({ data: [] }),
        userClient
            .from('student_progress')
            .select('assignment_id, problem_id, status, points_awarded')
            .eq('user_id', userId)
            .in('assignment_id', assignmentIds),
        problemIds.length > 0
            ? userClient
                .from('submissions')
                .select('problem_id, verification_status, submission_url, submitted_at')
                .eq('user_id', userId)
                .in('problem_id', problemIds)
                .order('submitted_at', { ascending: false })
            : Promise.resolve({ data: [] }),
    ]);
    const problemMap = new Map((problemsRes.data ?? []).map((p) => [String(p.id), p]));
    const linkByAssignment = new Map((links ?? []).map((l) => [String(l.assignment_id), l]));
    const progressByKey = new Map((progressRes.data ?? []).map((sp) => [
        `${String(sp.assignment_id)}:${String(sp.problem_id)}`,
        sp,
    ]));
    const latestSubByProblem = new Map();
    for (const s of submissionsRes.data ?? []) {
        const pid = String(s.problem_id);
        if (!latestSubByProblem.has(pid)) {
            latestSubByProblem.set(pid, s);
        }
    }
    const items = [];
    for (const a of assignments) {
        const aid = String(a.id);
        const link = linkByAssignment.get(aid);
        if (!link)
            continue;
        const pid = String(link.problem_id);
        const prob = problemMap.get(pid);
        if (!prob)
            continue;
        const dateIst = parseDailyDateFromTitle(String(a.title)) ?? getIstDateKey(new Date(String(a.starts_at)));
        const topicLabel = String(prob.topic ?? 'DSA');
        const topics = topicLabel
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean);
        const diff = normalizeLeetCodeDifficulty(String(prob.difficulty ?? 'medium'));
        const prog = progressByKey.get(`${aid}:${pid}`);
        const sub = latestSubByProblem.get(pid);
        const rawProg = String(prog?.status ?? 'pending').toLowerCase();
        const progressStatus = rawProg === 'verified_solved' || rawProg === 'unable_to_verify' || rawProg === 'rejected'
            ? rawProg
            : 'pending';
        const rawSub = sub ? String(sub.verification_status ?? 'pending').toLowerCase() : null;
        const submissionStatus = rawSub === 'pending' ||
            rawSub === 'verified_solved' ||
            rawSub === 'not_solved' ||
            rawSub === 'unable_to_verify' ||
            rawSub === 'rejected'
            ? rawSub
            : null;
        items.push({
            id: `${aid}:${pid}`,
            assignmentId: aid,
            problemId: pid,
            dateIst,
            title: String(prob.title ?? 'LeetCode Daily Challenge'),
            slug: String(prob.slug ?? ''),
            platform: 'leetcode',
            problemUrl: String(prob.problem_url ?? 'https://leetcode.com/problemset/'),
            difficulty: diff,
            topics,
            topicLabel,
            points: Number(link.points ?? dailyPointsForDifficulty(diff)),
            startsAt: String(a.starts_at),
            dueAt: a.due_at ? String(a.due_at) : null,
            isToday: dateIst === todayDateIst,
            progressStatus,
            submissionStatus,
            submissionUrl: sub?.submission_url ? String(sub.submission_url) : null,
            pointsAwarded: Number(prog?.points_awarded ?? 0),
        });
    }
    items.sort((x, y) => y.dateIst.localeCompare(x.dateIst));
    const today = items.find((i) => i.isToday) ?? null;
    const previous = items.filter((i) => !i.isToday);
    return { todayDateIst, today, previous, items };
}
export async function getDailyChallengeAdminSummary() {
    const state = getDailyAutomationState();
    const todayDateIst = getIstDateKey();
    const nextRunAt = getNextIstMidnightIso();
    let totalDailyChallenges = 0;
    let todayChallenge = null;
    if (isSupabaseConfigured) {
        const supabase = requireSupabase();
        const { data: batch } = await supabase
            .from('batches')
            .select('id')
            .eq('name', DAILY_BATCH_NAME)
            .maybeSingle();
        if (batch?.id) {
            const { data: assignments, count } = await supabase
                .from('assignments')
                .select('id, title', { count: 'exact' })
                .eq('batch_id', batch.id);
            totalDailyChallenges = count ?? 0;
            const todayAsg = (assignments ?? []).find((a) => String(a.title) === buildDailyAssignmentTitle(todayDateIst));
            if (todayAsg?.id) {
                const { data: link } = await supabase
                    .from('assignment_problems')
                    .select('problem_id, points')
                    .eq('assignment_id', todayAsg.id)
                    .maybeSingle();
                if (link?.problem_id) {
                    const { data: prob } = await supabase
                        .from('problems')
                        .select('id, title, slug, difficulty, topic, problem_url')
                        .eq('id', link.problem_id)
                        .maybeSingle();
                    if (prob) {
                        todayChallenge = {
                            assignmentId: String(todayAsg.id),
                            problemId: String(prob.id),
                            title: String(prob.title),
                            slug: String(prob.slug),
                            difficulty: String(prob.difficulty ?? 'medium'),
                            topic: String(prob.topic ?? 'DSA'),
                            problemUrl: String(prob.problem_url),
                            points: Number(link.points ?? 50),
                        };
                    }
                }
            }
        }
    }
    return {
        timezone: DAILY_TIMEZONE,
        schedule: 'Daily at 12:00 AM IST (00:00 Asia/Kolkata)',
        todayDateIst,
        nextRunAt,
        totalDailyChallenges,
        todayChallenge,
        state,
    };
}
let midnightTimer = null;
function scheduleNextMidnightRun() {
    stopDailyChallengeScheduler();
    const state = getDailyAutomationState();
    if (!state.enabled || !isSupabaseConfigured)
        return;
    const waitMs = msUntilNextIstMidnight();
    midnightTimer = setTimeout(async () => {
        console.log(`[DailyChallenge] Running scheduled 12:00 AM IST sync (${getIstDateKey()})...`);
        await syncDailyLeetCodeChallenge({ respectEnabledFlag: true });
        scheduleNextMidnightRun();
    }, waitMs);
    // Do not hold Node event loop open in tests/CLI.
    if (typeof midnightTimer.unref === 'function') {
        midnightTimer.unref();
    }
}
export function startDailyChallengeScheduler() {
    if (!isSupabaseConfigured)
        return;
    const state = getDailyAutomationState();
    if (!state.enabled) {
        console.log('[DailyChallenge] Automation is DISABLED by admin setting.');
        return;
    }
    console.log(`[DailyChallenge] Scheduler active (12:00 AM ${DAILY_TIMEZONE}). Next run at ${getNextIstMidnightIso()}.`);
    scheduleNextMidnightRun();
    // Catch up immediately on server boot if today's IST challenge is missing.
    void syncDailyLeetCodeChallenge({ respectEnabledFlag: true }).then((res) => {
        if (res.status === 'inserted') {
            console.log(`[DailyChallenge] Startup sync: ${res.message}`);
        }
        else if (res.status === 'error') {
            console.error(`[DailyChallenge] Startup sync error: ${res.message}`);
        }
    });
}
export function stopDailyChallengeScheduler() {
    if (midnightTimer) {
        clearTimeout(midnightTimer);
        midnightTimer = null;
    }
}
