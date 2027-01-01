/**
 * The organisation's security page: what its team checked and what came of it,
 * who checked the organisation's own documents, and what changed in its account.
 * Only checks the team may see are counted: shared ones and saved link batches.
 * Days follow Lagos time and both ends are included.
 */
import { countLinks, type LinkCounts } from '../shared/linkBatch.ts';
import { db } from './db.ts';

/** Changes worth a look: who can get in, what they can do, and what the public is told. */
export const SECURITY_ACTIONS = [
  'ORG_MEMBER_JOINED', 'ORG_MEMBER_INVITED', 'ORG_MEMBER_PAUSED', 'ORG_MEMBER_RESUMED', 'ORG_MEMBER_ROLE_CHANGED', 'ORG_MEMBER_LEFT', 'ORG_MEMBER_REMOVED',
  'ORG_TRANSFER_OFFERED', 'ORG_TRANSFER_ACCEPTED', 'ORG_TRANSFER_DECLINED', 'ORG_TRANSFER_CANCELLED', 'ORG_PUBLIC_CHECK_ENABLED', 'ORG_PUBLIC_CHECK_DISABLED',
  'ORG_RECORDS_EXPORTED', 'ORG_QR_CODE_WITHDRAWN', 'ORG_QR_CODE_RESTORED', 'ORG_WEBSITE_PROVED', 'ORG_WEBSITE_PROOF_LOST', 'ORG_LOGO_SENT', 'ORG_LOGO_REMOVED',
  'ISSUER_KEY_REGISTERED', 'ISSUER_KEY_RETIRED', 'ISSUER_KEY_REACTIVATED', 'ISSUER_KEY_REVOKED', 'API_KEY_CREATED', 'API_KEY_ROTATED', 'API_KEY_REVOKED',
];

export interface SecurityOverview {
  from: string;
  to: string;
  /** Changes older than this many days are not in the plan. null = no limit. */
  activityDays: number | null;
  checks: { url: LinkCounts; qr: LinkCounts; document: LinkCounts };
  days: Array<{ day: string; checks: number; risky: number }>;
  /** Checks anybody made of this organisation's documents. */
  ownDocuments: { confirmed: number; unclear: number; problem: number };
  flagged: Array<{ title: string; type: 'url' | 'qr' | 'document'; outcome: 'dangerous' | 'suspicious'; checkedBy: string | null; createdAtIso: string }>;
  events: Array<{ id: string; actorEmail: string; action: string; details: string; createdAtIso: string }>;
  team: Array<{ email: string; checks: number; changes: number }>;
}

const iso = (v: unknown) => new Date(v as string).toISOString();

export async function securityOverview(orgId: string, from: string, to: string, activityDays: number | null): Promise<SecurityOverview> {
  const sql = db();
  const start = sql`${from}::date::timestamp AT TIME ZONE 'Africa/Lagos'`;
  const end = sql`(${to}::date + 1)::timestamp AT TIME ZONE 'Africa/Lagos'`;
  // A batch link that is also a shared check is one check.
  const checks = sql`
    SELECT 'url' AS type, i.url AS title, i.status, i.verification_status AS result, i.risk_classification AS risk, b.created_by AS uid, COALESCE(i.finished_at, b.created_at) AS at
      FROM link_batches b JOIN link_batch_items i ON i.batch_id = b.id WHERE b.org_id = ${orgId}
    UNION ALL
    SELECT v.type, v.subject_title, 'done', v.verification_status, v.risk_classification, v.owner_id, v.created_at
      FROM verifications v JOIN organization_members m ON m.org_id = v.org_id AND m.user_id = v.owner_id
      WHERE v.org_id = ${orgId} AND v.created_at >= m.share_checks_since
        AND NOT EXISTS (SELECT 1 FROM link_batches b JOIN link_batch_items i ON i.batch_id = b.id WHERE b.org_id = ${orgId} AND i.verification_id = v.id)`;
  const dangerous = sql`(x.status = 'done' AND (x.result = 'HIGH RISK' OR x.risk IN ('High Risk', 'Critical Risk')))`;
  const risky = sql`(${dangerous} OR (x.status = 'done' AND x.result = 'SUSPICIOUS'))`;
  const logged = sql`org_id = ${orgId} AND created_at >= ${start} AND created_at < ${end} AND (${activityDays}::int IS NULL OR created_at > now() - make_interval(days => ${activityDays}::int)) AND actor_id <> 'chekueit'`;
  const [groups, days, flagged, own, events, team] = await Promise.all([
    sql`SELECT x.type, x.status, x.result, x.risk, count(*)::int AS n FROM (${checks}) x WHERE x.at >= ${start} AND x.at < ${end} GROUP BY 1, 2, 3, 4`,
    sql`SELECT to_char(d, 'YYYY-MM-DD') AS day, count(x.at)::int AS checks, count(x.at) FILTER (WHERE ${risky})::int AS risky
      FROM generate_series(${from}::date, ${to}::date, interval '1 day') d
      LEFT JOIN (SELECT * FROM (${checks}) y WHERE y.at >= ${start} AND y.at < ${end}) x ON (x.at AT TIME ZONE 'Africa/Lagos')::date = d::date GROUP BY d ORDER BY d`,
    sql`SELECT x.title, x.type, x.at, u.email, ${dangerous} AS dangerous FROM (${checks}) x LEFT JOIN app_users u ON u.id = x.uid
      WHERE x.at >= ${start} AND x.at < ${end} AND ${risky} ORDER BY x.at DESC LIMIT 20`,
    sql`SELECT result, count(*)::int AS n FROM issuer_verification_events WHERE org_id = ${orgId} AND channel <> 'test' AND created_at >= ${start} AND created_at < ${end} GROUP BY 1`,
    sql`SELECT id, actor_email, action, details, created_at FROM audit_logs WHERE ${logged} AND action = ANY(${SECURITY_ACTIONS}::text[]) ORDER BY created_at DESC LIMIT 20`,
    sql`SELECT m.email, COALESCE(k.n, 0) AS checks, COALESCE(l.n, 0) AS changes FROM organization_members m
      LEFT JOIN (SELECT x.uid, count(*)::int AS n FROM (${checks}) x WHERE x.at >= ${start} AND x.at < ${end} GROUP BY 1) k ON k.uid = m.user_id
      LEFT JOIN (SELECT actor_id, count(*)::int AS n FROM audit_logs WHERE ${logged} GROUP BY 1) l ON l.actor_id = m.user_id
      WHERE m.org_id = ${orgId} ORDER BY 2 DESC, 3 DESC, 1 LIMIT 50`,
  ]);
  const of = (type: string) => countLinks(groups.filter((g) => g.type === type).map((g) => ({ status: String(g.status), verificationStatus: g.result as string | null, riskClassification: g.risk as string | null, n: Number(g.n) })));
  const mine = (...results: string[]) => own.filter((r) => results.includes(String(r.result))).reduce((n, r) => n + Number(r.n), 0);
  return {
    from, to, activityDays,
    checks: { url: of('url'), qr: of('qr'), document: of('document') },
    days: days.map((d) => ({ day: String(d.day), checks: Number(d.checks), risky: Number(d.risky) })),
    ownDocuments: { confirmed: mine('issuer_confirmed', 'signature_valid'), unclear: mine('pattern_matched', 'inconclusive'), problem: mine('suspicious_indicators', 'tampering_detected', 'issuer_verification_failed') },
    flagged: flagged.map((f) => ({ title: String(f.title), type: f.type as 'url', outcome: f.dangerous ? 'dangerous' : 'suspicious', checkedBy: (f.email as string | null) ?? null, createdAtIso: iso(f.at) })),
    events: events.map((e) => ({ id: String(e.id), actorEmail: String(e.actor_email), action: String(e.action), details: String(e.details), createdAtIso: iso(e.created_at) })),
    team: team.map((m) => ({ email: String(m.email), checks: Number(m.checks), changes: Number(m.changes) })),
  };
}
