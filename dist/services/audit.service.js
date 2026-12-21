/**
 * Records audit events to structured server logs.
 * Note: `audit_logs` table does not exist in the current live Supabase schema.
 */
export async function recordAuditLog(entry) {
    console.info(JSON.stringify({
        type: 'audit',
        timestamp: new Date().toISOString(),
        actorId: entry.actor?.id ?? null,
        actorRole: entry.actor?.roles?.join(',') ?? 'system',
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId ?? null,
        metadata: entry.metadata ?? {},
    }));
}
