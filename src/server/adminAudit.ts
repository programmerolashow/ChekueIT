/** The staff audit trail (admin_audit_logs, append-only). */
import crypto from 'node:crypto';
import { db } from './db.ts';

export type Outcome = 'success' | 'denied' | 'failed';
export interface AuditEntry {
  actor: { id: string; email: string; role: string };
  ip: string | null;
  action: string;
  targetType: string;
  targetId: string;
  reason?: string | null;
  metadata?: Record<string, unknown>;
  result?: Outcome;
}

const values = (e: AuditEntry) => {
  const sql = db();
  return sql`${`aal_${crypto.randomBytes(8).toString('hex')}`}, ${e.actor.id}, ${e.actor.email.slice(0, 254)}, ${e.actor.role},
    ${e.action.slice(0, 100)}, ${e.targetType.slice(0, 60)}, ${e.targetId.slice(0, 128) || '-'},
    ${e.reason ? e.reason.slice(0, 1000) : null}, ${JSON.stringify(e.metadata ?? {})}::jsonb, ${e.ip}, ${e.result ?? 'success'}`;
};

/** An entry on its own: refusals, views, and work done by another company. */
export const auditEntry = (e: AuditEntry) => db()`
  INSERT INTO admin_audit_logs (id, actor_id, actor_email, actor_role, action, target_type, target_id, reason, metadata, ip, result)
  VALUES (${values(e)})`;

/**
 * A change and its entry in one statement: both are saved or neither is, and a
 * change that touched no row leaves no entry. `change` is one INSERT, UPDATE or
 * DELETE with RETURNING; its rows come back. `fromRow` adds returned columns to
 * the entry's metadata: { userId: 'user_id' }.
 */
export const auditedChange = (change: ReturnType<ReturnType<typeof db>>, e: AuditEntry, fromRow: Record<string, string> = {}) => db()`
  WITH changed AS (${change}),
  entry (id, actor_id, actor_email, actor_role, action, target_type, target_id, reason, metadata, ip, result) AS (VALUES (${values(e)})),
  logged AS (
    INSERT INTO admin_audit_logs (id, actor_id, actor_email, actor_role, action, target_type, target_id, reason, metadata, ip, result)
    SELECT e.id, e.actor_id, e.actor_email, e.actor_role, e.action, e.target_type, e.target_id, e.reason,
      e.metadata || COALESCE((SELECT jsonb_object_agg(m.key, to_jsonb(r) -> m.value) FROM jsonb_each_text(${JSON.stringify(fromRow)}::jsonb) m), '{}'::jsonb), e.ip, e.result
    FROM entry e CROSS JOIN (SELECT * FROM changed LIMIT 1) r)
  SELECT * FROM changed`;
