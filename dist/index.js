import { createApp } from './app.js';
import { env, isAiConfigured, isSupabaseConfigured } from './config/env.js';
import { startDailyChallengeScheduler } from './services/dailyChallenge.service.js';
const app = createApp();
app.listen(env.PORT, () => {
    console.log(`[CodeMate API] Listening on http://localhost:${env.PORT}`);
    console.log(`[CodeMate API] Supabase: ${isSupabaseConfigured ? 'CONNECTED' : 'NOT CONFIGURED (set server/.env)'}`);
    console.log(`[CodeMate API] AI Provider: ${isAiConfigured ? env.AI_PROVIDER.toUpperCase() : 'RULE-BASED FALLBACK (AI_API_KEY unset)'}`);
    startDailyChallengeScheduler();
});
