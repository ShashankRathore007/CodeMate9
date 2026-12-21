import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load server/.env first, then fall back to root .env
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
const envSchema = z.object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    CORS_ORIGINS: z.string().default('http://localhost:5173'),
    SUPABASE_URL: z.string().url().optional().or(z.literal('')),
    SUPABASE_ANON_KEY: z.string().optional().default(''),
    SUPABASE_SERVICE_ROLE_KEY: z.string().optional().default(''),
    AI_PROVIDER: z.enum(['gemini', 'openai', 'anthropic', 'disabled']).default('disabled'),
    AI_API_KEY: z.string().optional().default(''),
    AI_MODEL: z.string().optional().default(''),
    AI_MAX_TOKENS: z.coerce.number().int().min(100).max(8000).default(1200),
    AI_TEMPERATURE: z.coerce.number().min(0).max(2).default(0.4),
    CODEFORCES_API_BASE: z.string().url().default('https://codeforces.com/api'),
    CONTEST_CACHE_TTL_MINUTES: z.coerce.number().int().min(5).max(1440).default(30),
    YOUTUBE_API_KEY: z.string().optional().default(''),
    INITIAL_ADMIN_EMAIL: z.string().email().optional().or(z.literal('')),
    INITIAL_ADMIN_PASSWORD: z.string().optional().default(''),
    INITIAL_ADMIN_NAME: z.string().optional().default('CodeMate Administrator'),
    INITIAL_ADMIN_COLLEGE: z.string().optional().default('CodeMate Institute'),
});
const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
    console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
    process.exit(1);
}
export const env = parsed.data;
export const allowedCorsOrigins = env.CORS_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean);
export const isSupabaseConfigured = Boolean(env.SUPABASE_URL && env.SUPABASE_ANON_KEY && env.SUPABASE_SERVICE_ROLE_KEY);
export const isAiConfigured = Boolean(env.AI_PROVIDER !== 'disabled' && env.AI_API_KEY);
export function getDefaultAiModel() {
    if (env.AI_MODEL)
        return env.AI_MODEL;
    switch (env.AI_PROVIDER) {
        case 'gemini':
            return 'gemini-2.5-flash';
        case 'openai':
            return 'gpt-4o-mini';
        case 'anthropic':
            return 'claude-3-5-sonnet-latest';
        default:
            return 'adaptive-engine-v1';
    }
}
