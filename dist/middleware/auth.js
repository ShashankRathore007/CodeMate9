import { createUserSupabaseClient, supabaseAnon } from '../config/supabase.js';
import { AppError } from './errorHandler.js';
function extractBearerToken(req) {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer '))
        return null;
    const token = header.slice('Bearer '.length).trim();
    return token || null;
}
/**
 * Verifies the caller's Supabase JWT and loads their live row from `public.profiles`.
 * Aligned with the existing live schema (`profiles.display_name`, `profiles.role`).
 */
export async function authenticate(req, _res, next) {
    try {
        const token = extractBearerToken(req);
        if (!token) {
            throw new AppError(401, 'Authentication required', 'UNAUTHENTICATED');
        }
        if (!supabaseAnon) {
            throw new AppError(503, 'Supabase authentication is not configured', 'SUPABASE_NOT_CONFIGURED');
        }
        const { data: userData, error: authError } = await supabaseAnon.auth.getUser(token);
        if (authError || !userData?.user) {
            throw new AppError(401, 'Invalid or expired session token', 'INVALID_TOKEN');
        }
        const supabase = createUserSupabaseClient(token);
        const userId = userData.user.id;
        const { data: profile, error: profileError } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', userId)
            .single();
        if (profileError || !profile) {
            throw new AppError(403, 'User profile not found. Access denied.', 'PROFILE_NOT_FOUND');
        }
        const rawProfile = profile;
        const rawRole = rawProfile.role;
        const roles = rawRole === 'admin' ? ['admin'] : rawRole === 'mentor' ? ['mentor'] : ['student'];
        // Only enforce account_status when the column exists in the live schema.
        const hasAccountStatus = 'account_status' in rawProfile;
        const rawStatus = hasAccountStatus
            ? rawProfile.account_status
            : 'approved';
        const context = {
            id: String(rawProfile.id),
            email: String(rawProfile.email ?? userData.user.email ?? ''),
            fullName: String(rawProfile.display_name ?? userData.user.email?.split('@')[0] ?? 'Student'),
            academicYear: Number(rawProfile.academic_year ?? 1),
            branch: '',
            collegeName: String(rawProfile.college_name ?? ''),
            status: rawStatus,
            roles,
            mentorId: null,
        };
        req.user = context;
        req.accessToken = token;
        next();
    }
    catch (err) {
        next(err);
    }
}
/**
 * Enforces account approval status when `account_status` is present on `profiles`.
 */
export function requireApproved(req, _res, next) {
    if (!req.user) {
        next(new AppError(401, 'Authentication required', 'UNAUTHENTICATED'));
        return;
    }
    switch (req.user.status) {
        case 'approved':
            next();
            return;
        case 'pending':
            next(new AppError(403, 'Your account is pending administrator approval.', 'ACCOUNT_PENDING'));
            return;
        case 'rejected':
            next(new AppError(403, 'Your access request was rejected by an administrator.', 'ACCOUNT_REJECTED'));
            return;
        case 'suspended':
            next(new AppError(403, 'Your account has been suspended. Contact an administrator.', 'ACCOUNT_SUSPENDED'));
            return;
        default:
            next(new AppError(403, 'Account not authorized.', 'ACCOUNT_NOT_AUTHORIZED'));
    }
}
export function requireRole(...allowedRoles) {
    return (req, _res, next) => {
        if (!req.user) {
            next(new AppError(401, 'Authentication required', 'UNAUTHENTICATED'));
            return;
        }
        if (req.user.status !== 'approved') {
            next(new AppError(403, 'Approved account required.', 'ACCOUNT_NOT_APPROVED'));
            return;
        }
        const hasRole = req.user.roles.some((r) => allowedRoles.includes(r));
        if (!hasRole) {
            next(new AppError(403, 'Insufficient permissions for this resource.', 'FORBIDDEN'));
            return;
        }
        next();
    };
}
/**
 * Mentor role permissions are not yet enabled in the live database schema.
 * Only administrators or the student themselves may access student data.
 */
export async function assertMentorCanAccessStudent(actor, studentId) {
    if (actor.roles.includes('admin') || actor.id === studentId)
        return;
    throw new AppError(403, 'You are not authorized to access this student.', 'FORBIDDEN');
}
