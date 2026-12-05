/**
 * App data API (replaces direct browser access to Firestore). Every route
 * authenticates the Neon Auth JWT and enforces, server-side, the ownership
 * rules firestore.rules used to enforce. The browser never talks to Postgres.
 */
import crypto from 'node:crypto';
import { Hono, type MiddlewareHandler } from 'hono';
import { db } from '../server/db.ts';
import { verifyNeonAuthToken, type AuthUser } from '../server/neonAuth.ts';
import { verifyReportSignature } from '../server/reportIntegrity.ts';
import { getSettings } from '../server/settings.ts';
import { hasGlobalDataAccess, isAdminRole, permissionsFor, type AdminRole } from '../server/rbac.ts';

type Role = 'user' | 'business' | 'admin';
/** isAdmin = platform-wide data access (SUPER_ADMIN / ADMIN). adminRole drives /api/admin permissions. */
export type Caller = { uid: string; email: string; name: string; isAdmin: boolean; adminRole: AdminRole | null };
export type DataEnv = { Variables: { authUser?: AuthUser; caller?: Caller } };

const ID = /^[a-zA-Z0-9_-]{1,128}$/;
const SHARE_ID = /^[a-zA-Z0-9_-]{16,128}$/;
const HASH = /^[0-9a-f]{64}$/;
const TYPES = ['document', 'qr', 'url'];
const CLASSIFICATIONS = ['Low Risk', 'Moderate Risk', 'Elevated Risk', 'High Risk', 'Critical Risk'];
const STATUSES = ['VERIFIED', 'SAFE INDICATORS', 'SUSPICIOUS', 'HIGH RISK', 'UNVERIFIED', 'ANALYSIS FAILED'];

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}
function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}
function iso(v: unknown): string {
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'string') return new Date(v).toISOString();
  return new Date().toISOString();
}
function len(s: string, min: number, max: number): boolean {
  return s.length >= min && s.length <= max;
}

/**
 * Admin role for a user id (never an email: emails can change hands).
 * Also returns account status so suspended users are refused everywhere.
 */
export async function loadAccess(uid: string): Promise<{ adminRole: AdminRole | null; suspended: boolean; suspendedReason: string | null }> {
  const sql = db();
  const [r] = await sql`
    SELECT (SELECT role FROM admin_roles WHERE user_id = ${uid}) AS role,
           (SELECT status FROM app_users WHERE id = ${uid}) AS status,
           (SELECT suspended_reason FROM app_users WHERE id = ${uid}) AS reason`;
  return {
    adminRole: isAdminRole(r?.role) ? r.role : null,
    suspended: r?.status === 'suspended',
    suspendedReason: (r?.reason as string | null) ?? null,
  };
}

/** True when the uid holds an admin role (used by non-data routes, e.g. provider probes). */
export async function isAdminUser(uid: string): Promise<boolean> {
  return (await loadAccess(uid)).adminRole !== null;
}

/** Returns orgId when the caller may attach data to it (member or admin), else null. */
async function permittedOrgId(caller: Caller, raw: unknown): Promise<string | null> {
  const orgId = str(raw, 128);
  if (!orgId || !ID.test(orgId)) return null;
  if (caller.isAdmin) return orgId;
  const sql = db();
  const rows = await sql`SELECT 1 FROM organization_members WHERE org_id = ${orgId} AND user_id = ${caller.uid}`;
  return rows.length ? orgId : null;
}

async function audit(caller: Caller, action: string, targetType: string, targetId: string, details: string) {
  const sql = db();
  await sql`INSERT INTO audit_logs (id, actor_id, actor_email, action, target_type, target_id, details)
    VALUES (${makeId('log')}, ${caller.uid}, ${caller.email.slice(0, 254)}, ${action.slice(0, 100)},
            ${targetType.slice(0, 60)}, ${targetId.slice(0, 128)}, ${details.slice(0, 600) || '-'})`;
}

/** Sets authUser when a valid Neon Auth bearer token is present (guests allowed). */
export const optionalAuth: MiddlewareHandler<DataEnv> = async (c, next) => {
  const h = c.req.header('authorization');
  if (h?.startsWith('Bearer ') && !h.startsWith('Bearer chk_')) {
    const token = h.slice(7).trim();
    if (token) {
      try {
        c.set('authUser', await verifyNeonAuthToken(token));
      } catch {
        // invalid/expired token: treated as guest
      }
    }
  }
  await next();
};

/** Requires a signed-in user with a verified email (same bar as firestore.rules isVerifiedUser). */
export const requireUser: MiddlewareHandler<DataEnv> = async (c, next) => {
  const u = c.get('authUser');
  if (!u) return c.json({ error: 'Sign in required.' }, 401);
  if (u.emailVerified !== true || !u.email) {
    return c.json({ error: 'Your email address must be verified to use this feature.' }, 403);
  }
  const email = u.email.toLowerCase();
  const access = await loadAccess(u.uid);
  if (access.suspended) {
    return c.json(
      {
        error: `This account is suspended${access.suspendedReason ? `: ${access.suspendedReason}` : '.'} Contact support if you believe this is a mistake.`,
        code: 'account_suspended',
      },
      403
    );
  }
  c.set('caller', {
    uid: u.uid,
    email,
    name: u.name || email,
    isAdmin: hasGlobalDataAccess(access.adminRole),
    adminRole: access.adminRole,
  });
  await next();
};

export const data = new Hono<DataEnv>();
data.use('*', optionalAuth);

// ─── Profile ────────────────────────────────────────────────────────────────

function profileOut(r: Record<string, unknown>, me: Caller) {
  return {
    uid: r.id,
    email: r.email,
    displayName: r.display_name,
    role: (me.adminRole ? 'admin' : r.role === 'business' ? 'business' : 'user') as Role,
    adminRole: me.adminRole,
    permissions: permissionsFor(me.adminRole),
    orgId: r.org_id || '',
    retentionDays: Number(r.retention_days),
  };
}

data.post('/me/sync', requireUser, async (c) => {
  const me = c.get('caller')!;
  const sql = db();
  if (!me.adminRole) {
    const settings = await getSettings();
    if (!settings.registrations_open) {
      const existing = await sql`SELECT 1 FROM app_users WHERE id = ${me.uid}`;
      if (!existing.length) {
        return c.json({ error: 'New registrations are currently closed.', code: 'registrations_closed' }, 403);
      }
    }
  }
  const [row] = await sql`
    INSERT INTO app_users (id, email, display_name, role)
    VALUES (${me.uid}, ${me.email}, ${(me.name || 'ChekueIT User').slice(0, 120)}, ${me.adminRole ? 'admin' : 'user'})
    ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, last_seen_at = now()
    RETURNING *`;
  return c.json({ profile: profileOut(row, me) });
});

data.patch('/me', requireUser, async (c) => {
  const me = c.get('caller')!;
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const sql = db();
  const changed: string[] = [];

  let displayName: string | null = null;
  if (body.displayName !== undefined) {
    displayName = str(body.displayName, 120);
    if (!displayName) return c.json({ error: 'Display name is required.' }, 400);
    changed.push('displayName');
  }
  let role: string | null = null;
  if (body.role !== undefined) {
    if (body.role !== 'user' && body.role !== 'business') return c.json({ error: 'Invalid role.' }, 400);
    role = body.role;
    changed.push('role');
  }
  let retention: number | null = null;
  if (body.retentionDays !== undefined) {
    retention = Number(body.retentionDays);
    if (!Number.isInteger(retention) || retention < 1 || retention > 3650) {
      return c.json({ error: 'Retention must be 1-3650 days.' }, 400);
    }
    changed.push('retentionDays');
  }
  let orgId: string | null = null;
  if (body.orgId !== undefined) {
    orgId = str(body.orgId, 128);
    if (orgId) {
      const ok = await sql`SELECT 1 FROM organization_members WHERE org_id = ${orgId} AND user_id = ${me.uid}`;
      if (!ok.length && !me.isAdmin) return c.json({ error: 'You are not a member of that organization.' }, 403);
    }
    changed.push('orgId');
  }

  await sql`UPDATE app_users SET
      display_name = COALESCE(${displayName}, display_name),
      role = COALESCE(${role}, role),
      retention_days = COALESCE(${retention}, retention_days),
      updated_at = now()
    WHERE id = ${me.uid}`;
  if (orgId !== null) {
    await sql`UPDATE app_users SET org_id = ${orgId || null} WHERE id = ${me.uid}`;
  }

  if (body.audit === true && changed.length) {
    await audit(me, 'USER_SETTINGS_UPDATED', 'userProfile', me.uid, `Updated account preferences (${changed.join(', ')}).`);
  }
  return c.json({ ok: true });
});

// ─── Audit logs ─────────────────────────────────────────────────────────────

// Clients may only record session events about themselves. Everything else
// (verifications, keys, orgs, alerts) is audited server-side by the route that
// performs the action, so entries cannot be forged.
const CLIENT_AUDIT_EVENTS: Record<string, string> = {
  USER_LOGIN: 'Authenticated session established via Neon Auth.',
  USER_LOGOUT: 'User signed out of authenticated ChekueIT session.',
};

data.post('/audit-logs', requireUser, async (c) => {
  const me = c.get('caller')!;
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = str(b.action, 100);
  const details = CLIENT_AUDIT_EVENTS[action];
  if (!details) return c.json({ error: 'Unsupported audit event.' }, 400);
  await audit(me, action, 'userSession', me.uid, details);
  return c.json({ ok: true });
});

data.get('/audit-logs', requireUser, async (c) => {
  const me = c.get('caller')!;
  const requested = Number(c.req.query('limit'));
  const lim = Math.min(Number.isInteger(requested) && requested > 0 ? requested : me.isAdmin ? 250 : 60, 500);
  const sql = db();
  const rows = me.isAdmin
    ? await sql`SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ${lim}`
    : await sql`SELECT * FROM audit_logs WHERE actor_id = ${me.uid} ORDER BY created_at DESC LIMIT ${lim}`;
  return c.json({
    logs: rows.map((r) => ({
      id: r.id,
      actorUid: r.actor_id,
      actorEmail: r.actor_email,
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id,
      details: r.details,
      createdAtIso: iso(r.created_at),
    })),
  });
});

// ─── Verifications ──────────────────────────────────────────────────────────

function verificationOut(r: Record<string, unknown>) {
  return {
    id: r.id,
    referenceId: r.reference_id,
    ownerUid: r.owner_id,
    orgId: r.org_id || undefined,
    type: r.type,
    subjectTitle: r.subject_title,
    riskScore: Number(r.risk_score),
    riskClassification: r.risk_classification,
    verificationStatus: r.verification_status,
    summary: r.summary,
    reportPayload: r.report_payload,
    createdAtIso: iso(r.created_at),
  };
}

data.get('/verifications', requireUser, async (c) => {
  const me = c.get('caller')!;
  const sql = db();
  const rows = me.isAdmin
    ? await sql`SELECT * FROM verifications ORDER BY created_at DESC LIMIT 100`
    : await sql`SELECT * FROM verifications WHERE owner_id = ${me.uid} ORDER BY created_at DESC LIMIT 100`;
  return c.json({ verifications: rows.map(verificationOut) });
});

data.post('/verifications', requireUser, async (c) => {
  const me = c.get('caller')!;
  const b = (await c.req.json().catch(() => ({}))) as {
    type?: string;
    subjectTitle?: string;
    orgId?: string;
    report?: Record<string, unknown>;
  };
  const r = b.report;
  if (!r || typeof r !== 'object' || !TYPES.includes(String(b.type))) {
    return c.json({ error: 'A verification type and report are required.' }, 400);
  }
  // Only reports produced (and signed) by the analysis endpoints may enter
  // history; otherwise a client could fabricate results and security alerts.
  if (!verifyReportSignature(r)) {
    return c.json({ error: 'Report signature is missing or invalid. Run the check again.' }, 400);
  }
  const orgId = await permittedOrgId(me, b.orgId);
  const referenceId = str(r.referenceId, 64);
  const subjectTitle = str(b.subjectTitle, 240) || 'Verification Report';
  const summary = str(r.summary, 2000) || '-';
  const riskScore = Number(r.riskScore);
  if (
    !len(referenceId, 4, 64) ||
    !(riskScore >= 0 && riskScore <= 100) ||
    !CLASSIFICATIONS.includes(String(r.riskClassification)) ||
    !STATUSES.includes(String(r.verificationStatus))
  ) {
    return c.json({ error: 'Report payload is invalid.' }, 400);
  }
  const id = makeId('ver');
  const sql = db();
  const [row] = await sql`
    INSERT INTO verifications (id, reference_id, owner_id, org_id, type, subject_title, risk_score,
      risk_classification, verification_status, summary, report_payload)
    VALUES (${id}, ${referenceId}, ${me.uid}, ${orgId}, ${b.type}, ${subjectTitle}, ${riskScore},
      ${r.riskClassification}, ${r.verificationStatus}, ${summary}, ${JSON.stringify(r)}::jsonb)
    RETURNING *`;

  const type = String(b.type).toUpperCase();
  await audit(me, `VERIFY_${type}`, 'verification', id,
    `${referenceId}: ${r.verificationStatus} (${riskScore}/100) for ${subjectTitle.slice(0, 100)}`);
  if (r.verificationStatus === 'HIGH RISK' || riskScore >= 60) {
    await audit(me, 'SECURITY_ALERT_TRIGGERED', 'securityAlert', id,
      `[${r.riskClassification}] ${referenceId} (${riskScore}/100) flagged on ${type} scan: ${subjectTitle.slice(0, 120)}`);
  }
  return c.json({ verification: verificationOut(row) });
});

data.delete('/verifications/:id', requireUser, async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  if (!ID.test(id)) return c.json({ error: 'Invalid id.' }, 400);
  const sql = db();
  const rows = me.isAdmin
    ? await sql`DELETE FROM verifications WHERE id = ${id} RETURNING id`
    : await sql`DELETE FROM verifications WHERE id = ${id} AND owner_id = ${me.uid} RETURNING id`;
  if (!rows.length) return c.json({ error: 'Not found.' }, 404);
  return c.json({ ok: true });
});

// ─── Organizations & authoritative records ──────────────────────────────────

export const ORG_TYPES = [
  'business', 'company', 'financial_institution', 'recruitment_agency',
  'professional_body', 'government', 'educational_institution', 'other',
];

export function orgOut(r: Record<string, unknown>) {
  return {
    id: r.id,
    name: r.name,
    officialDomain: r.official_domain,
    sector: r.sector,
    orgType: r.org_type,
    verificationStatus: r.verification_status,
    website: r.website || undefined,
    contactEmail: r.contact_email || undefined,
    reviewReason: r.review_reason || undefined,
    reviewedAtIso: r.reviewed_at ? iso(r.reviewed_at) : undefined,
    ownerUid: r.owner_id,
    createdAtIso: iso(r.created_at),
  };
}

data.get('/organizations', requireUser, async (c) => {
  const me = c.get('caller')!;
  const sql = db();
  const rows = me.isAdmin
    ? await sql`SELECT * FROM organizations ORDER BY created_at DESC LIMIT 50`
    : await sql`SELECT * FROM organizations WHERE owner_id = ${me.uid} ORDER BY created_at DESC LIMIT 25`;
  return c.json({ organizations: rows.map(orgOut) });
});

data.post('/organizations', requireUser, async (c) => {
  const me = c.get('caller')!;
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const name = str(b.name, 140);
  const domain = str(b.officialDomain, 253).toLowerCase();
  const sector = str(b.sector, 80);
  if (!len(name, 2, 140) || !len(domain, 3, 253) || !len(sector, 2, 80)) {
    return c.json({ error: 'Name, official domain and sector are required.' }, 400);
  }
  if (!/^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) {
    return c.json({ error: 'Official domain must be a valid domain name, e.g. unilorin.edu.ng.' }, 400);
  }
  const orgType = ORG_TYPES.includes(String(b.orgType)) ? String(b.orgType) : 'business';
  const website = str(b.website, 253) || null;
  const contactEmail = str(b.contactEmail, 254).toLowerCase() || null;
  if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
    return c.json({ error: 'Contact email is invalid.' }, 400);
  }
  const id = makeId('org');
  const sql = db();
  // New organisations are 'pending' until a platform admin verifies them; only
  // verified issuers can register records that confirm documents.
  const [rows] = await sql.transaction([
    sql`INSERT INTO organizations (id, name, official_domain, sector, owner_id, org_type, website, contact_email)
        VALUES (${id}, ${name}, ${domain}, ${sector}, ${me.uid}, ${orgType}, ${website}, ${contactEmail}) RETURNING *`,
    sql`INSERT INTO organization_members (org_id, user_id, email, member_role) VALUES (${id}, ${me.uid}, ${me.email}, 'owner')`,
    sql`UPDATE app_users SET org_id = ${id}, role = CASE WHEN role = 'admin' THEN role ELSE 'business' END, updated_at = now()
        WHERE id = ${me.uid}`,
  ]);
  await audit(me, 'ORG_CREATED', 'organization', id, `Submitted organization "${name}" (${domain}) for verification.`);
  return c.json({ organization: orgOut(rows[0]) });
});

async function orgAccess(orgId: string, me: Caller): Promise<{ member: boolean; owner: boolean }> {
  if (me.isAdmin) return { member: true, owner: true };
  const sql = db();
  const rows = await sql`
    SELECT o.owner_id, m.user_id FROM organizations o
    LEFT JOIN organization_members m ON m.org_id = o.id AND m.user_id = ${me.uid}
    WHERE o.id = ${orgId}`;
  if (!rows.length) return { member: false, owner: false };
  const owner = rows[0].owner_id === me.uid;
  return { owner, member: owner || Boolean(rows[0].user_id) };
}

function recordOut(r: Record<string, unknown>) {
  return {
    id: r.id,
    orgId: r.org_id,
    referenceNumber: r.reference_number,
    sha256Hash: r.sha256_hash,
    documentCategory: r.document_category,
    recipientName: r.recipient_name,
    issuedDate: r.issued_date,
    status: r.status,
    createdByUid: r.created_by,
    createdAtIso: iso(r.created_at),
  };
}

data.get('/organizations/:orgId/records', requireUser, async (c) => {
  const me = c.get('caller')!;
  const orgId = c.req.param('orgId');
  if (!ID.test(orgId)) return c.json({ error: 'Invalid id.' }, 400);
  if (!(await orgAccess(orgId, me)).member) return c.json({ error: 'Forbidden.' }, 403);
  const sql = db();
  const rows = me.isAdmin
    ? await sql`SELECT * FROM authoritative_records WHERE org_id = ${orgId} ORDER BY created_at DESC LIMIT 100`
    : await sql`SELECT * FROM authoritative_records WHERE org_id = ${orgId} AND created_by = ${me.uid}
                ORDER BY created_at DESC LIMIT 100`;
  return c.json({ records: rows.map(recordOut) });
});

data.post('/organizations/:orgId/records', requireUser, async (c) => {
  const me = c.get('caller')!;
  const orgId = c.req.param('orgId');
  if (!ID.test(orgId)) return c.json({ error: 'Invalid id.' }, 400);
  if (!(await orgAccess(orgId, me)).member) return c.json({ error: 'Forbidden.' }, 403);
  {
    const sqlCheck = db();
    const [org] = await sqlCheck`SELECT verification_status FROM organizations WHERE id = ${orgId}`;
    if (org?.verification_status !== 'verified') {
      return c.json(
        { error: 'This organisation has not been verified by ChekueIT yet. Records can be registered once verification is approved.' },
        403
      );
    }
  }
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const ref = str(b.referenceNumber, 128);
  const hash = str(b.sha256Hash, 64).toLowerCase();
  const cat = str(b.documentCategory, 100);
  const recipient = str(b.recipientName, 140);
  const issued = str(b.issuedDate, 40);
  if (!len(ref, 2, 128) || !HASH.test(hash) || !len(cat, 2, 100) || !recipient || !len(issued, 4, 40)) {
    return c.json({ error: 'Record fields are invalid (SHA-256 must be 64 hex characters).' }, 400);
  }
  const id = makeId('rec');
  const sql = db();
  const [row] = await sql`
    INSERT INTO authoritative_records (id, org_id, reference_number, sha256_hash, document_category,
      recipient_name, issued_date, created_by)
    VALUES (${id}, ${orgId}, ${ref}, ${hash}, ${cat}, ${recipient}, ${issued}, ${me.uid})
    ON CONFLICT (org_id, sha256_hash) DO NOTHING RETURNING *`;
  if (!row) return c.json({ error: 'This document hash is already registered for this organisation.' }, 409);
  await audit(me, 'AUTHORITATIVE_RECORD_REGISTERED', 'authoritativeRecord', id, `Registered authoritative ${cat} (${ref}).`);
  return c.json({ record: recordOut(row) });
});

data.patch('/organizations/:orgId/records/:recordId', requireUser, async (c) => {
  const me = c.get('caller')!;
  const { orgId, recordId } = c.req.param();
  if (!ID.test(orgId) || !ID.test(recordId)) return c.json({ error: 'Invalid id.' }, 400);
  if (!(await orgAccess(orgId, me)).owner) return c.json({ error: 'Only the organization owner can change records.' }, 403);
  const b = (await c.req.json().catch(() => ({}))) as { status?: string };
  if (b.status !== 'active' && b.status !== 'revoked') return c.json({ error: 'Invalid status.' }, 400);
  const sql = db();
  const rows = await sql`UPDATE authoritative_records SET status = ${b.status}
    WHERE id = ${recordId} AND org_id = ${orgId} RETURNING reference_number`;
  if (!rows.length) return c.json({ error: 'Not found.' }, 404);
  await audit(
    me,
    b.status === 'revoked' ? 'AUTHORITATIVE_RECORD_REVOKED' : 'AUTHORITATIVE_RECORD_RESTORED',
    'authoritativeRecord',
    recordId,
    `${b.status === 'revoked' ? 'Revoked' : 'Restored'} authoritative record ${rows[0].reference_number} in org ${orgId}.`
  );
  return c.json({ ok: true });
});

// ─── Developer API keys ─────────────────────────────────────────────────────

function keyOut(r: Record<string, unknown>) {
  return {
    id: r.id,
    ownerUid: r.owner_id,
    orgId: r.org_id || undefined,
    name: r.name,
    keyPrefix: r.key_prefix,
    status: r.status,
    usageCount: Number(r.usage_count),
    createdAtIso: iso(r.created_at),
    lastUsedAtIso: r.last_used_at ? iso(r.last_used_at) : null,
  };
}

data.get('/api-keys', requireUser, async (c) => {
  const me = c.get('caller')!;
  const sql = db();
  const rows = me.isAdmin
    ? await sql`SELECT * FROM api_keys ORDER BY created_at DESC LIMIT 200`
    : await sql`SELECT * FROM api_keys WHERE owner_id = ${me.uid} ORDER BY created_at DESC LIMIT 200`;
  return c.json({ keys: rows.map(keyOut) });
});

// The raw secret is generated here and returned once; only its SHA-256 is stored.
data.post('/api-keys', requireUser, async (c) => {
  const me = c.get('caller')!;
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const name = str(b.name, 100);
  if (!len(name, 2, 100)) return c.json({ error: 'Key name must be 2-100 characters.' }, 400);
  const rawSecret = `chk_live_${crypto.randomBytes(24).toString('hex')}`;
  const keyPrefix = rawSecret.slice(0, 15);
  const keyHash = crypto.createHash('sha256').update(rawSecret).digest('hex');
  const id = makeId('key');
  const orgId = await permittedOrgId(me, b.orgId);
  const sql = db();
  const [row] = await sql`
    INSERT INTO api_keys (id, owner_id, org_id, name, key_prefix, key_hash)
    VALUES (${id}, ${me.uid}, ${orgId}, ${name}, ${keyPrefix}, ${keyHash}) RETURNING *`;
  await audit(me, 'API_KEY_CREATED', 'apiKey', id, `Issued API key "${name}" (${keyPrefix}...).`);
  return c.json({ record: keyOut(row), rawSecret });
});

data.post('/api-keys/:id/revoke', requireUser, async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  if (!ID.test(id)) return c.json({ error: 'Invalid id.' }, 400);
  const sql = db();
  const rows = me.isAdmin
    ? await sql`UPDATE api_keys SET status = 'revoked' WHERE id = ${id} RETURNING name`
    : await sql`UPDATE api_keys SET status = 'revoked' WHERE id = ${id} AND owner_id = ${me.uid} RETURNING name`;
  if (!rows.length) return c.json({ error: 'Not found.' }, 404);
  await audit(me, 'API_KEY_REVOKED', 'apiKey', id, `Revoked API key "${rows[0].name}".`);
  return c.json({ ok: true });
});

// ─── Shared reports (public read) ───────────────────────────────────────────

data.get('/shared/:id', async (c) => {
  const id = c.req.param('id').trim();
  if (!SHARE_ID.test(id)) return c.json({ report: null });
  const sql = db();
  const [r] = await sql`SELECT * FROM shared_reports WHERE id = ${id}`;
  if (!r) return c.json({ report: null });
  return c.json({
    report: {
      id,
      referenceId: r.reference_id,
      ownerUid: 'shared',
      type: r.type,
      subjectTitle: r.subject_title,
      riskScore: Number(r.risk_score),
      riskClassification: r.risk_classification,
      verificationStatus: r.verification_status,
      summary: r.summary,
      reportPayload: r.report_payload,
      sharedIntegrity: r.integrity === 'server_signed' ? 'server_signed' : 'legacy_unverified',
      createdAtIso: r.original_created_at || iso(r.created_at),
    },
  });
});

// ─── Feedback (guests allowed) ──────────────────────────────────────────────

data.post('/feedback', async (c) => {
  const u = c.get('authUser');
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const category = String(b.category);
  const priority = String(b.severityOrPriority);
  const subject = str(b.subject, 140);
  const message = str(b.message, 2000);
  const page = str(b.pageContext, 60) || 'dashboard';
  const email = str(b.contactEmail, 254) || null;
  if (
    !['feature_request', 'bug_report'].includes(category) ||
    !['low', 'medium', 'high'].includes(priority) ||
    !len(subject, 3, 140) ||
    !len(message, 10, 2000)
  ) {
    return c.json({ error: 'Feedback fields are invalid.' }, 400);
  }
  const id = makeId('fbk');
  const sql = db();
  await sql`INSERT INTO feedback (id, submitter_id, contact_email, category, severity_or_priority, subject, message, page_context)
    VALUES (${id}, ${u?.uid ?? 'guest'}, ${email}, ${category}, ${priority}, ${subject}, ${message}, ${page})`;
  if (u?.email) {
    await audit(
      { uid: u.uid, email: u.email.toLowerCase(), name: u.name || '', isAdmin: false, adminRole: null },
      'FEEDBACK_SUBMITTED', 'feedback', id, `[${category}] (${priority}) ${subject}`
    ).catch(() => {});
  }
  return c.json({ id });
});
