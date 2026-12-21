/**
 * Secure server-side initial admin provisioning script.
 *
 * Usage:
 *   Set INITIAL_ADMIN_EMAIL, INITIAL_ADMIN_PASSWORD, INITIAL_ADMIN_NAME,
 *   SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in server/.env, then run:
 *   npm run provision:admin
 *
 * Aligned with the live `public.profiles` schema (`display_name`, `role`).
 */
import { env, isSupabaseConfigured } from '../config/env.js';
import { requireSupabase } from '../config/supabase.js';
async function main() {
    if (!isSupabaseConfigured) {
        console.error('Error: Supabase is not configured. Check server/.env.');
        process.exit(1);
    }
    if (!env.INITIAL_ADMIN_EMAIL || !env.INITIAL_ADMIN_PASSWORD || env.INITIAL_ADMIN_PASSWORD.length < 10) {
        console.error('Error: Set INITIAL_ADMIN_EMAIL and a strong INITIAL_ADMIN_PASSWORD (min 10 chars) in server/.env.');
        process.exit(1);
    }
    const supabase = requireSupabase();
    const email = env.INITIAL_ADMIN_EMAIL.toLowerCase();
    const { data: listData, error: listErr } = await supabase.auth.admin.listUsers();
    if (listErr) {
        console.error('Failed to list auth users:', listErr.message);
        process.exit(1);
    }
    const existingUser = listData.users.find((u) => u.email?.toLowerCase() === email);
    let userId = existingUser?.id;
    if (!userId) {
        const { data: created, error } = await supabase.auth.admin.createUser({
            email,
            password: env.INITIAL_ADMIN_PASSWORD,
            email_confirm: true,
            user_metadata: {
                display_name: env.INITIAL_ADMIN_NAME,
            },
        });
        if (error || !created?.user) {
            console.error('Failed to create admin user:', error?.message);
            process.exit(1);
        }
        userId = created.user.id;
    }
    const { error: profileErr } = await supabase.from('profiles').upsert({
        id: userId,
        display_name: env.INITIAL_ADMIN_NAME,
        role: 'admin',
    }, { onConflict: 'id' });
    if (profileErr) {
        console.error('Failed to upsert admin profile:', profileErr.message);
        process.exit(1);
    }
    console.log(`Initial administrator provisioned successfully: ${email} (${userId})`);
}
main().catch((err) => {
    console.error('Provisioning failed:', err);
    process.exit(1);
});
