/**
 * Notification helper.
 * Note: `notifications` table does not exist in the current live Supabase schema;
 * events are logged cleanly without failing requests.
 */
export async function createNotification(input) {
    console.info(`[Notification] -> ${input.userId}: ${input.title}`);
}
export async function notifyUsers(userIds, payload) {
    if (userIds.length === 0)
        return;
    console.info(`[Notification] -> ${userIds.length} user(s): ${payload.title}`);
}
export async function notifyAdmins(payload) {
    console.info(`[Notification] -> admins: ${payload.title}`);
}
