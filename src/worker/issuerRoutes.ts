/**
 * Issuer Verification Network: organisation portal routes.
 *
 *   GET    /api/data/issuer/orgs/:orgId                       profiles, keys, activity (members)
 *   POST   /api/data/issuer/orgs/:orgId/profiles              create a draft profile (owner, analyst)
 *   PUT    /api/data/issuer/orgs/:orgId/profiles/:id          edit the draft (owner, analyst)
 *   POST   /api/data/issuer/orgs/:orgId/profiles/:id/submit   send for ChekueIT review (owner)
 *   DELETE /api/data/issuer/orgs/:orgId/profiles/:id          delete (owner)
 *   POST   /api/data/issuer/orgs/:orgId/keys                  register a PUBLIC key (owner)
 *   PATCH  /api/data/issuer/orgs/:orgId/keys/:id              retire, use again or revoke (owner)
 *
 * Editing never changes what verification uses: the engine reads the last
 * admin-approved snapshot (issuer_profiles.approved_definition).
 * Testing a draft against a sample runs through POST /api/analyze/document
 * with issuerTestProfileId (index.ts), so it shares that route's checks.
 */
import crypto from 'node:crypto';
import { Hono } from 'hono';
import { importJWK } from 'jose';
import { db } from '../server/db.ts';
import { CLOSED_STATUSES, CLOSED_TEXT } from '../server/org.ts';
import { ProfileValidationError, emptyDefinition, validateDefinition } from '../server/issuer/profile.ts';
import type { IssuerDefinition, IssuerProfileRow, IssuerSigningKeyRow } from '../types/issuer.ts';
import { optionalAuth, requireFeature, requireUser, type Caller, type DataEnv } from './dataRoutes.ts';

export const issuerData = new Hono<DataEnv>();
issuerData.use('*', optionalAuth, requireUser, requireFeature('organization'));

const ID = /^[a-zA-Z0-9_-]{1,128}$/;
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

export type OrgRole = 'owner' | 'analyst' | 'viewer';

/** The caller's role in the organisation. Platform admins have none unless they belong to it. */
export async function orgRole(orgId: string, me: Caller): Promise<{ role: OrgRole | null; status: string | null; name: string | null; paused?: OrgRole }> {
  if (!ID.test(orgId)) return { role: null, status: null, name: null };
  const sql = db();
  const rows = await sql`
    SELECT o.owner_id, o.verification_status, COALESCE(o.display_name, o.name) AS name, m.member_role, m.suspended_at
    FROM organizations o LEFT JOIN organization_members m ON m.org_id = o.id AND m.user_id = ${me.uid}
    WHERE o.id = ${orgId}`;
  const r = rows[0];
  if (!r) return { role: null, status: null, name: null };
  const role: OrgRole | null =
    r.owner_id === me.uid ? 'owner' : ((r.member_role as OrgRole | null) ?? null);
  const org = { status: String(r.verification_status), name: String(r.name) };
  // A paused member has no role at all, so every route treats them as an outsider.
  return r.suspended_at && role !== 'owner' ? { ...org, role: null, paused: role ?? undefined } : { ...org, role };
}

async function audit(me: Caller, orgId: string, action: string, targetType: string, targetId: string, details: string) {
  await db()`INSERT INTO audit_logs (id, actor_id, actor_email, action, target_type, target_id, details, org_id)
    VALUES (${`log_${crypto.randomBytes(10).toString('hex')}`}, ${me.uid}, ${me.email.slice(0, 254)}, ${action},
            ${targetType}, ${targetId.slice(0, 128)}, ${details.slice(0, 600) || '-'}, ${orgId})`;
}

export function profileOut(r: Record<string, unknown>): IssuerProfileRow {
  const definition = { ...emptyDefinition(), ...((r.definition as IssuerDefinition) ?? {}) };
  // Same key order as the draft, so the two can be compared as text.
  const approved = r.approved_definition ? { ...emptyDefinition(), ...(r.approved_definition as IssuerDefinition) } : null;
  const approvedName = approved && String(r.approved_name ?? r.name);
  const approvedCategory = approved && String(r.approved_document_category ?? r.document_category);
  return {
    id: String(r.id),
    orgId: String(r.org_id),
    ...(r.org_name ? { organizationName: String(r.org_name) } : {}),
    name: String(r.name),
    documentCategory: String(r.document_category),
    definition,
    status: r.status as IssuerProfileRow['status'],
    approvedDefinition: approved,
    approvedDocumentCategory: approvedCategory,
    isLive: approved != null && r.status !== 'suspended',
    approvedVersion: Number(r.approved_version ?? 0),
    approvedAtIso: iso(r.approved_at),
    reviewReason: (r.review_reason as string | null) ?? null,
    submittedAtIso: iso(r.submitted_at),
    updatedAtIso: iso(r.updated_at)!,
    hasUnapprovedChanges: approved != null && (approvedName !== r.name || approvedCategory !== r.document_category || JSON.stringify(approved) !== JSON.stringify(definition)),
  };
}

function keyOut(r: Record<string, unknown>): IssuerSigningKeyRow {
  return {
    id: String(r.id),
    kid: String(r.kid),
    alg: r.alg as IssuerSigningKeyRow['alg'],
    fingerprint: String(r.fingerprint),
    label: (r.label as string | null) ?? null,
    status: r.status as IssuerSigningKeyRow['status'],
    revokeReason: (r.revoke_reason as string | null) ?? null,
    createdAtIso: iso(r.created_at)!,
    publicJwk: r.public_jwk as Record<string, string>,
  };
}

function readProfileBody(b: Record<string, unknown>): { name: string; documentCategory: string; definition: IssuerDefinition } {
  const name = typeof b.name === 'string' ? b.name.trim().replace(/\s+/g, ' ') : '';
  const documentCategory = typeof b.documentCategory === 'string' ? b.documentCategory.trim().replace(/\s+/g, ' ') : '';
  if (name.length < 3 || name.length > 120) throw new ProfileValidationError('Profile name must be 3–120 characters.', 'name');
  if (documentCategory.length < 2 || documentCategory.length > 80) {
    throw new ProfileValidationError('Document type must be 2–80 characters.', 'documentCategory');
  }
  return { name, documentCategory, definition: validateDefinition(b.definition) };
}

// A suspended organisation can be looked at, not changed.
issuerData.use('/orgs/:orgId/*', async (c, next) => {
  if (c.req.method === 'GET') return next();
  const a = await orgRole(c.req.param('orgId') ?? '', c.get('caller')!);
  if (a.role && CLOSED_STATUSES.includes(a.status!)) return c.json({ error: CLOSED_TEXT, code: 'org_suspended' }, 403);
  return next();
});

issuerData.get('/orgs/:orgId', async (c) => {
  const me = c.get('caller')!;
  const orgId = c.req.param('orgId');
  const access = await orgRole(orgId, me);
  if (!access.role) return c.json({ error: 'Not found.' }, 404);
  const sql = db();
  const [profiles, keys, byResult, recent, daily] = await Promise.all([
    sql`SELECT * FROM issuer_profiles WHERE org_id = ${orgId} ORDER BY created_at DESC LIMIT 50`,
    sql`SELECT * FROM issuer_signing_keys WHERE org_id = ${orgId} ORDER BY created_at DESC LIMIT 50`,
    sql`SELECT result, count(*)::int AS n FROM issuer_verification_events
        WHERE org_id = ${orgId} AND channel <> 'test' AND created_at > now() - interval '30 days' GROUP BY result`,
    sql`SELECT e.id, e.result, e.channel, e.created_at, p.name AS profile_name FROM issuer_verification_events e
        LEFT JOIN issuer_profiles p ON p.id = e.profile_id WHERE e.org_id = ${orgId} ORDER BY e.created_at DESC LIMIT 25`,
    sql`SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, count(*)::int AS n FROM issuer_verification_events
        WHERE org_id = ${orgId} AND channel <> 'test' AND created_at > now() - interval '14 days' GROUP BY 1 ORDER BY 1`,
  ]);
  return c.json({
    organization: { id: orgId, name: access.name, verificationStatus: access.status, role: CLOSED_STATUSES.includes(access.status!) ? 'viewer' : access.role },
    profiles: profiles.map(profileOut),
    keys: keys.map(keyOut),
    activity: {
      last30Days: Object.fromEntries(byResult.map((r) => [r.result, r.n])),
      daily: daily.map((r) => ({ day: r.day, count: r.n })),
      recent: recent.map((r) => ({ id: String(r.id), result: r.result, channel: r.channel, profileName: r.profile_name ?? null, createdAtIso: iso(r.created_at) })),
    },
  });
});

issuerData.post('/orgs/:orgId/profiles', async (c) => {
  const me = c.get('caller')!;
  const orgId = c.req.param('orgId');
  const access = await orgRole(orgId, me);
  if (access.role !== 'owner' && access.role !== 'analyst') return c.json({ error: 'Only the owner or an analyst can create profiles.' }, 403);
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  let p;
  try {
    p = readProfileBody(b);
  } catch (e) {
    if (e instanceof ProfileValidationError) return c.json({ error: e.message, field: e.field }, 400);
    throw e;
  }
  const id = `ipf_${crypto.randomBytes(10).toString('hex')}`;
  const [row] = await db()`
    INSERT INTO issuer_profiles (id, org_id, name, document_category, definition, created_by)
    VALUES (${id}, ${orgId}, ${p.name}, ${p.documentCategory}, ${JSON.stringify(p.definition)}::jsonb, ${me.uid}) RETURNING *`;
  await audit(me, orgId, 'ISSUER_PROFILE_CREATED', 'issuerProfile', id, `Created issuer profile "${p.name}" for org ${orgId}.`);
  return c.json({ profile: profileOut(row) });
});

issuerData.put('/orgs/:orgId/profiles/:id', async (c) => {
  const me = c.get('caller')!;
  const { orgId, id } = c.req.param();
  const access = await orgRole(orgId, me);
  if (access.role !== 'owner' && access.role !== 'analyst') return c.json({ error: 'Only the owner or an analyst can edit profiles.' }, 403);
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  let p;
  try {
    p = readProfileBody(b);
  } catch (e) {
    if (e instanceof ProfileValidationError) return c.json({ error: e.message, field: e.field }, 400);
    throw e;
  }
  // An edit is a draft; the approved copy stays in use until the next approval.
  const [row] = await db()`
    UPDATE issuer_profiles SET name = ${p.name}, document_category = ${p.documentCategory},
      definition = ${JSON.stringify(p.definition)}::jsonb,
      status = CASE WHEN status = 'suspended' THEN 'suspended' WHEN approved_definition = ${JSON.stringify(p.definition)}::jsonb
        AND COALESCE(approved_name, name) = ${p.name} AND COALESCE(approved_document_category, document_category) = ${p.documentCategory} THEN 'approved' ELSE 'draft' END,
      updated_at = now()
    WHERE id = ${id} AND org_id = ${orgId} RETURNING *`;
  if (!row) return c.json({ error: 'Not found.' }, 404);
  await audit(me, orgId, 'ISSUER_PROFILE_UPDATED', 'issuerProfile', id, `Edited issuer profile "${p.name}" (draft).`);
  return c.json({ profile: profileOut(row) });
});

issuerData.post('/orgs/:orgId/profiles/:id/submit', async (c) => {
  const me = c.get('caller')!;
  const { orgId, id } = c.req.param();
  const access = await orgRole(orgId, me);
  if (access.role !== 'owner') return c.json({ error: 'Only the organisation owner can submit profiles for review.' }, 403);
  if (access.status !== 'verified') {
    return c.json({ error: 'ChekueIT must approve your organisation before its verification profiles can be reviewed.' }, 409);
  }
  const sql = db();
  const [cur] = await sql`SELECT definition FROM issuer_profiles WHERE id = ${id} AND org_id = ${orgId}`;
  if (!cur) return c.json({ error: 'Not found.' }, 404);
  try {
    validateDefinition(cur.definition);
  } catch (e) {
    if (e instanceof ProfileValidationError) return c.json({ error: `Fix the profile first: ${e.message}`, field: e.field }, 400);
    throw e;
  }
  const [row] = await sql`
    UPDATE issuer_profiles SET status = 'submitted', submitted_at = now(), updated_at = now()
    WHERE id = ${id} AND org_id = ${orgId} AND status IN ('draft', 'rejected', 'approved') RETURNING *`;
  if (!row) return c.json({ error: 'This profile cannot be submitted in its current state.' }, 409);
  await audit(me, orgId, 'ISSUER_PROFILE_SUBMITTED', 'issuerProfile', id, `Submitted issuer profile "${row.name}" for review.`);
  return c.json({ profile: profileOut(row) });
});

issuerData.delete('/orgs/:orgId/profiles/:id', async (c) => {
  const me = c.get('caller')!;
  const { orgId, id } = c.req.param();
  if ((await orgRole(orgId, me)).role !== 'owner') return c.json({ error: 'Only the organisation owner can delete profiles.' }, 403);
  const rows = await db()`DELETE FROM issuer_profiles WHERE id = ${id} AND org_id = ${orgId} RETURNING name`;
  if (!rows.length) return c.json({ error: 'Not found.' }, 404);
  await audit(me, orgId, 'ISSUER_PROFILE_DELETED', 'issuerProfile', id, `Deleted issuer profile "${rows[0].name}".`);
  return c.json({ ok: true });
});

const B64URL_32 = /^[A-Za-z0-9_-]{43}$/;

/** Accepts a PUBLIC JWK only. Returns the canonical members (RFC 7638 order). */
function publicJwkFrom(raw: unknown): { alg: 'EdDSA' | 'ES256'; jwk: Record<string, string> } {
  const j = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if ('d' in j || 'p' in j || 'q' in j) {
    throw new ProfileValidationError('That is a PRIVATE key. Never share it: register only the public key.', 'publicJwk');
  }
  if (j.kty === 'OKP' && j.crv === 'Ed25519' && typeof j.x === 'string' && B64URL_32.test(j.x)) {
    return { alg: 'EdDSA', jwk: { crv: 'Ed25519', kty: 'OKP', x: j.x } };
  }
  if (j.kty === 'EC' && j.crv === 'P-256' && typeof j.x === 'string' && typeof j.y === 'string' && B64URL_32.test(j.x) && B64URL_32.test(j.y)) {
    return { alg: 'ES256', jwk: { crv: 'P-256', kty: 'EC', x: j.x, y: j.y } };
  }
  throw new ProfileValidationError('Supported keys: Ed25519 (OKP) or P-256 (EC) public keys in JWK format.', 'publicJwk');
}

issuerData.post('/orgs/:orgId/keys', async (c) => {
  const me = c.get('caller')!;
  const orgId = c.req.param('orgId');
  const access = await orgRole(orgId, me);
  if (access.role !== 'owner') return c.json({ error: 'Only the organisation owner can register signing keys.' }, 403);
  if (access.status !== 'verified') return c.json({ error: 'Signing keys can be registered once ChekueIT has approved your organisation.' }, 409);
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  let parsed;
  try {
    parsed = publicJwkFrom(b.publicJwk);
    await importJWK(parsed.jwk, parsed.alg);
  } catch (e) {
    if (e instanceof ProfileValidationError) return c.json({ error: e.message, field: e.field }, 400);
    return c.json({ error: 'This key could not be read.', field: 'publicJwk' }, 400);
  }
  const label = typeof b.label === 'string' ? b.label.trim().slice(0, 80) || null : null;
  const kid = typeof b.kid === 'string' && b.kid.trim() ? b.kid.trim() : `${orgId.slice(-6)}-${crypto.randomBytes(4).toString('hex')}`;
  if (!/^[A-Za-z0-9._-]{4,64}$/.test(kid)) return c.json({ error: 'Key IDs use 4–64 letters, digits, dots, dashes or underscores.', field: 'kid' }, 400);
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify(parsed.jwk)).digest('hex');
  const id = `isk_${crypto.randomBytes(10).toString('hex')}`;
  const sql = db();
  const [dupe] = await sql`SELECT 1 FROM issuer_signing_keys WHERE fingerprint = ${fingerprint} OR kid = ${kid}`;
  if (dupe) return c.json({ error: 'This key or key ID is already registered.' }, 409);
  const [row] = await sql`
    INSERT INTO issuer_signing_keys (id, org_id, kid, alg, public_jwk, fingerprint, label, created_by)
    VALUES (${id}, ${orgId}, ${kid}, ${parsed.alg}, ${JSON.stringify(parsed.jwk)}::jsonb, ${fingerprint}, ${label}, ${me.uid}) RETURNING *`;
  await audit(me, orgId, 'ISSUER_KEY_REGISTERED', 'issuerSigningKey', id, `Registered public signing key ${kid} (${parsed.alg}).`);
  return c.json({ key: keyOut(row) });
});

issuerData.patch('/orgs/:orgId/keys/:id', async (c) => {
  const me = c.get('caller')!;
  const { orgId, id } = c.req.param();
  if ((await orgRole(orgId, me)).role !== 'owner') return c.json({ error: 'Only the organisation owner can change signing keys.' }, 403);
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const to = (['active', 'retired', 'revoked'] as const).find((s) => s === b.status);
  if (!to) return c.json({ error: 'Choose active, retired or revoked.', field: 'status' }, 400);
  const reason = typeof b.reason === 'string' ? b.reason.trim().replace(/\s+/g, ' ').slice(0, 300) : '';
  if (to === 'revoked' && reason.length < 5) return c.json({ error: 'A reason of at least 5 characters is required.', field: 'reason' }, 400);
  // Revoked is final. A key that was only retired can be used again.
  const [row] = await db()`UPDATE issuer_signing_keys SET status = ${to},
      retired_at = CASE ${to}::text WHEN 'retired' THEN now() WHEN 'active' THEN NULL ELSE retired_at END,
      revoked_at = CASE WHEN ${to}::text = 'revoked' THEN now() END,
      revoke_reason = ${to === 'revoked' ? reason : null}
    WHERE id = ${id} AND org_id = ${orgId} AND status <> 'revoked' AND status <> ${to} RETURNING *`;
  if (!row) return c.json({ error: 'This key was already changed. Reload the page.' }, 409);
  const [action, text] = {
    active: ['ISSUER_KEY_REACTIVATED', `Put signing key ${row.kid} back in use.`],
    retired: ['ISSUER_KEY_RETIRED', `Retired signing key ${row.kid}. Codes it signed stay valid.`],
    revoked: ['ISSUER_KEY_REVOKED', `Revoked signing key ${row.kid}: ${reason}`],
  }[to];
  await audit(me, orgId, action, 'issuerSigningKey', id, text);
  return c.json({ key: keyOut(row) });
});
