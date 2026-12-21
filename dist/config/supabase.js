import { createClient } from '@supabase/supabase-js';
import { env, isSupabaseConfigured } from './env.js';
/**
 * Service-role Supabase client for privileged server-side operations ONLY.
 * Never expose this client or SUPABASE_SERVICE_ROLE_KEY to the frontend.
 * Always verify caller authentication, approval status, and RBAC in Express middleware first.
 */
export const supabaseAdmin = isSupabaseConfigured
    ? createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
        auth: {
            autoRefreshToken: false,
            persistSession: false,
        },
    })
    : null;
/**
 * Anon Supabase client used exclusively to validate user JWT tokens safely.
 */
export const supabaseAnon = isSupabaseConfigured
    ? createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
        auth: {
            autoRefreshToken: false,
            persistSession: false,
        },
    })
    : null;
export function requireSupabase() {
    if (!supabaseAdmin) {
        const err = new Error('Supabase is not configured. Set SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in server/.env.');
        err.statusCode = 503;
        err.code = 'SUPABASE_NOT_CONFIGURED';
        throw err;
    }
    return supabaseAdmin;
}
/**
 * User-scoped Supabase client using the anon/publishable key + caller JWT.
 * Ensures PostgreSQL Row Level Security (RLS) is actively enforced on every query.
 */
export function createUserSupabaseClient(accessToken) {
    if (!isSupabaseConfigured || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
        const err = new Error('Supabase is not configured. Set SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in server/.env.');
        err.statusCode = 503;
        err.code = 'SUPABASE_NOT_CONFIGURED';
        throw err;
    }
    return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
        auth: {
            autoRefreshToken: false,
            persistSession: false,
        },
        global: {
            headers: {
                Authorization: `Bearer ${accessToken}`,
            },
        },
    });
}
