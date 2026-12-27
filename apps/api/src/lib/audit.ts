import type { TxClient } from '../db/client.js';

export interface AuditEntry {
  tenantId: string;
  actorUserId: string | null;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  reason?: string;
  before?: unknown;
  after?: unknown;
}

export async function recordAuditLog(tx: TxClient, entry: AuditEntry): Promise<void> {
  await tx.query(
    `INSERT INTO audit_logs (
       tenant_id, actor_user_id, actor_role, action, target_type, target_id,
       reason, before_json, after_json
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb)`,
    [
      entry.tenantId,
      entry.actorUserId,
      entry.actorRole,
      entry.action,
      entry.targetType,
      entry.targetId,
      entry.reason ?? '',
      entry.before !== undefined ? JSON.stringify(entry.before) : null,
      entry.after !== undefined ? JSON.stringify(entry.after) : null,
    ],
  );
}
