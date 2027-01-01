/**
 * Organisation workspace API (/api/data/org/*). Roles are checked on every
 * route with orgCan(); a caller who is not a member gets 404, so ids of other
 * organisations reveal nothing.
 */
import crypto from 'node:crypto';
import { Hono, type Context } from 'hono';
import { db } from '../server/db.ts';
import { linkOrigin } from '../shared/site.ts';
import { sendEmail } from '../server/email.ts';
import { organizationInviteEmail } from '../server/emailTemplates.ts';
import { notifyUser } from '../server/notifications.ts';
import { CLOSED_STATUSES, CLOSED_TEXT, LOCKED_FIELDS, LOCKED_STATUSES, REPLY_STATUSES, orgCan, validateRecord, type OrgAction, type OrgRole, type RecordInput } from '../server/org.ts';
import { securityOverview } from '../server/orgSecurity.ts';
import { addCodeRoutes } from './orgCodeRoutes.ts';
import { addLogoRoutes } from './orgLogoRoutes.ts';
import { appUsageFor, usageWindow, userSubject } from '../server/usage.ts';
import { isReportOf } from '../server/urlAnalyzer.ts';
import { toCsv } from '../shared/csv.ts';
import { countLinks } from '../shared/linkBatch.ts';
import { optionalAuth, orgOut, requireUser, verificationOut, type Caller, type DataEnv } from './dataRoutes.ts';
import { orgRole } from './issuerRoutes.ts';

export const orgData = new Hono<DataEnv>();
orgData.use('*', optionalAuth, requireUser);

const ID = /^[a-zA-Z0-9_-]{1,128}$/;
const DOMAIN = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Team size when a plan sets none, and the most invites a day. */
const MAX_TEAM = 50;
const MAX_IMPORT = 200;
const MAX_BATCH = 50;
const PAGE = 50;

const newId = (prefix: string) => `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const body = async (c: Context) => ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
const likeText = (s: string) => `%${s.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

export async function orgAudit(me: Caller, orgId: string, action: string, targetType: string, targetId: string, details: string) {
  await db()`INSERT INTO audit_logs (id, actor_id, actor_email, action, target_type, target_id, details, org_id)
    VALUES (${newId('log')}, ${me.uid}, ${me.email.slice(0, 254)}, ${action}, ${targetType}, ${targetId.slice(0, 128)}, ${details.slice(0, 600) || '-'}, ${orgId})`;
}

type Access = { orgId: string; role: OrgRole; status: string; name: string; me: Caller };

/**
 * The organisation's own limits, from its owner's plan. An owner on another
 * kind of plan gets the free organisation limits.
 */
async function orgLimits(orgId: string): Promise<{ members: number; activityDays: number | null; planName: string }> {
  const [r] = await db()`
    SELECT p.name, p.max_members, p.activity_days FROM organizations o
    JOIN api_plans own ON own.id = effective_plan_id(o.owner_id)
    JOIN api_plans p ON p.id = CASE WHEN own.audience = 'organization' THEN own.id ELSE (SELECT id FROM api_plans WHERE audience = 'organization' AND is_default) END
    WHERE o.id = ${orgId}`;
  return { members: r?.max_members == null ? MAX_TEAM : Number(r.max_members), activityDays: r?.activity_days == null ? null : Number(r.activity_days), planName: String(r?.name ?? 'Free') };
}

/** Resolves the caller's role or returns the response that refuses them. */
async function access(c: Context<DataEnv>, action: OrgAction): Promise<Access | Response> {
  const me = c.get('caller')!;
  const orgId = c.req.param('orgId') ?? '';
  const found = await orgRole(orgId, me);
  // Leaving the team and stopping to share one's own checks stay possible: that is about the person.
  const own = c.req.path.endsWith(`/members/${me.uid}`) || c.req.path.endsWith('/sharing');
  const a = found.paused && own && c.req.method !== 'GET' ? { ...found, role: found.paused } : found;
  if (!a.role) return c.json({ error: 'Organisation not found.' }, 404);
  if (!orgCan(a.role, action)) {
    const need = orgCan('analyst', action) ? 'the owner or an analyst' : 'the owner';
    return c.json({ error: `Only ${need} of this organisation can do this.`, code: 'org_role' }, 403);
  }
  const closed = CLOSED_STATUSES.includes(a.status!);
  if (c.req.method !== 'GET' && !own && closed && !c.req.path.endsWith('/reinstatement')) return c.json({ error: CLOSED_TEXT, code: 'org_suspended' }, 403);
  // Everyone is a viewer then, so the pages offer nothing that would be refused.
  return { orgId, role: closed ? 'viewer' : a.role, status: a.status!, name: a.name!, me };
}

addCodeRoutes(orgData, { access, orgAudit });
addLogoRoutes(orgData, { access, orgAudit });

// ─── Invites addressed to me ────────────────────────────────────────────────

orgData.get('/invites', async (c) => {
  const me = c.get('caller')!;
  const rows = await db()`
    SELECT i.id, i.member_role, i.expires_at, COALESCE(o.display_name, o.name) AS org_name, o.verification_status, u.display_name AS inviter
    FROM organization_invites i JOIN organizations o ON o.id = i.org_id LEFT JOIN app_users u ON u.id = i.invited_by
    WHERE i.email = ${me.email} AND i.status = 'pending' AND i.expires_at > now() ORDER BY i.created_at DESC LIMIT 20`;
  return c.json({
    invites: rows.map((r) => ({
      id: r.id,
      role: r.member_role,
      organizationName: r.org_name,
      organizationVerified: r.verification_status === 'verified',
      invitedBy: r.inviter ?? null,
      expiresAtIso: iso(r.expires_at),
    })),
  });
});

orgData.post('/invites/:id/:answer{accept|decline}', async (c) => {
  const me = c.get('caller')!;
  const accept = c.req.param('answer') === 'accept';
  const sql = db();
  const full = () => c.json({ error: 'This team is full on its current plan. Ask the owner to upgrade or make room.', code: 'plan_limit' }, 409);
  let seats = 0;
  if (accept) {
    // The plan may have changed since the invite was sent.
    const [i] = await sql`SELECT i.org_id, o.verification_status, (SELECT count(*)::int FROM organization_members m WHERE m.org_id = i.org_id) AS members
      FROM organization_invites i JOIN organizations o ON o.id = i.org_id WHERE i.id = ${c.req.param('id')} AND i.email = ${me.email} AND i.status = 'pending'`;
    if (i && CLOSED_STATUSES.includes(String(i.verification_status))) return c.json({ error: 'This organisation is suspended, so nobody can join it now.', code: 'org_suspended' }, 409);
    if (i) seats = (await orgLimits(String(i.org_id))).members;
    if (i && Number(i.members) >= seats) return full();
  }
  // One statement: the invite is used once, and membership appears only with it.
  const rows = accept
    ? (await sql.transaction([
        // Two people taking the last place wait for each other here.
        sql`SELECT pg_advisory_xact_lock(hashtextextended('org-team:' || org_id, 0)) FROM organization_invites WHERE id = ${c.req.param('id')} AND email = ${me.email}`,
        sql`
        WITH used AS (
          UPDATE organization_invites i SET status = 'accepted', responded_at = now()
          WHERE id = ${c.req.param('id')} AND email = ${me.email} AND status = 'pending' AND expires_at > now()
            AND (SELECT count(*) FROM organization_members m WHERE m.org_id = i.org_id) < ${seats}
          RETURNING org_id, member_role, invited_by),
        joined AS (
          INSERT INTO organization_members (org_id, user_id, email, member_role)
          SELECT org_id, ${me.uid}, ${me.email}, member_role FROM used
          ON CONFLICT (org_id, user_id) DO NOTHING RETURNING org_id),
        linked AS (
          UPDATE app_users SET org_id = (SELECT org_id FROM used) WHERE id = ${me.uid} AND org_id IS NULL AND EXISTS (SELECT 1 FROM used) RETURNING id)
        SELECT u.org_id, u.member_role, u.invited_by, o.name FROM used u JOIN organizations o ON o.id = u.org_id`,
      ]))[1]!
    : await sql`
        UPDATE organization_invites i SET status = 'declined', responded_at = now() FROM organizations o
        WHERE i.id = ${c.req.param('id')} AND i.email = ${me.email} AND i.status = 'pending' AND o.id = i.org_id
        RETURNING i.org_id, i.member_role, i.invited_by, o.name`;
  const r = rows[0];
  if (!r) {
    const [open] = accept ? await sql`SELECT 1 FROM organization_invites WHERE id = ${c.req.param('id')} AND email = ${me.email} AND status = 'pending' AND expires_at > now()` : [];
    return open ? full() : c.json({ error: 'This invite has expired or was already used.' }, 404);
  }
  const did = accept ? 'joined' : 'declined to join';
  await orgAudit(me, String(r.org_id), accept ? 'ORG_MEMBER_JOINED' : 'ORG_INVITE_DECLINED', 'organization', String(r.org_id), `${me.email} ${did} as ${r.member_role}.`);
  await notifyUser(String(r.invited_by), { kind: 'organization', title: `Invite ${accept ? 'accepted' : 'declined'}`, body: `${me.email} ${did} ${r.name}.`, page: 'organization' });
  return c.json({ ok: true, orgId: r.org_id });
});

// ─── Home ───────────────────────────────────────────────────────────────────

orgData.get('/:orgId/home', async (c) => {
  const a = await access(c, 'read');
  if (a instanceof Response) return a;
  const sql = db();
  const [[org], [n], recent] = await Promise.all([
    sql`SELECT * FROM organizations WHERE id = ${a.orgId}`,
    sql`SELECT
      (SELECT count(*)::int FROM authoritative_records WHERE org_id = ${a.orgId} AND status = 'active') AS active_records,
      (SELECT count(*)::int FROM authoritative_records WHERE org_id = ${a.orgId} AND status = 'revoked') AS revoked_records,
      (SELECT count(*)::int FROM organization_members WHERE org_id = ${a.orgId}) AS members,
      (SELECT count(*)::int FROM organization_invites WHERE org_id = ${a.orgId} AND status = 'pending' AND expires_at > now()) AS invites,
      (SELECT count(*)::int FROM issuer_profiles WHERE org_id = ${a.orgId}) AS profiles,
      (SELECT count(*)::int FROM issuer_profiles WHERE org_id = ${a.orgId} AND status <> 'suspended' AND approved_definition IS NOT NULL) AS live_profiles,
      (SELECT count(*)::int FROM issuer_signing_keys WHERE org_id = ${a.orgId} AND status = 'active') AS signing_keys,
      (SELECT count(*)::int FROM issuer_verification_events WHERE org_id = ${a.orgId} AND channel <> 'test' AND created_at > now() - interval '30 days') AS checks_30d,
      (SELECT count(*)::int FROM link_batches WHERE org_id = ${a.orgId}) AS batches`,
    sql`SELECT id, actor_email, action, details, created_at FROM audit_logs WHERE org_id = ${a.orgId} ORDER BY created_at DESC LIMIT 6`,
  ]);
  return c.json({
    organization: { ...orgOut(org), role: a.role },
    counts: {
      activeRecords: n.active_records, revokedRecords: n.revoked_records, members: n.members, pendingInvites: n.invites,
      profiles: n.profiles, liveProfiles: n.live_profiles, signingKeys: n.signing_keys, documentChecks30d: n.checks_30d, linkBatches: n.batches,
    },
    recent: recent.map(activityOut),
  });
});

// ─── Team ───────────────────────────────────────────────────────────────────

orgData.get('/:orgId/team', async (c) => {
  const a = await access(c, 'read');
  if (a instanceof Response) return a;
  const sql = db();
  const [[org], members, invites, [transfer]] = await Promise.all([
    sql`SELECT o.owner_id, p.audience FROM organizations o LEFT JOIN api_plans p ON p.id = effective_plan_id(o.owner_id) WHERE o.id = ${a.orgId}`,
    sql`SELECT m.user_id, m.email, m.member_role, m.added_at, m.share_checks_since, m.suspended_at, u.display_name FROM organization_members m
        LEFT JOIN app_users u ON u.id = m.user_id WHERE m.org_id = ${a.orgId}
        ORDER BY CASE m.member_role WHEN 'owner' THEN 0 WHEN 'analyst' THEN 1 ELSE 2 END, m.added_at`,
    sql`SELECT id, email, member_role, created_at, expires_at FROM organization_invites
        WHERE org_id = ${a.orgId} AND status = 'pending' AND expires_at > now() ORDER BY created_at DESC`,
    sql`SELECT to_user, expires_at FROM organization_transfers WHERE org_id = ${a.orgId} AND status = 'pending' AND expires_at > now()`,
  ]);
  const [{ period }, limits] = await Promise.all([usageWindow(String(org.owner_id)), orgLimits(a.orgId)]);
  const [plan, spent] = await Promise.all([
    appUsageFor(String(org.owner_id)),
    // Who used how many is for the owner, who pays for them.
    a.role === 'owner'
      ? sql`SELECT user_id, count(*)::int AS n FROM usage_events
            WHERE user_id = ANY(${members.map((m) => m.user_id)}) AND subject = ${userSubject(String(org.owner_id))} AND period = ${period} AND status <> 'refunded' GROUP BY user_id`
      : null,
  ]);
  const used = new Map((spent ?? []).map((r) => [r.user_id, Number(r.n)]));
  return c.json({
    role: a.role,
    myUserId: a.me.uid,
    limit: limits.members,
    checks: { shared: org.audience === 'organization', planName: plan.planName, used: plan.used, limit: plan.limit, resetsAtIso: plan.resetsAtIso },
    members: members.map((m) => ({
      userId: m.user_id, email: m.email, name: m.display_name ?? null, role: m.member_role, addedAtIso: iso(m.added_at), sharesChecks: Boolean(m.share_checks_since), pausedAtIso: iso(m.suspended_at),
      checksUsed: spent ? used.get(m.user_id) ?? 0 : null,
    })),
    transfer: transfer ? { toUserId: transfer.to_user, expiresAtIso: iso(transfer.expires_at) } : null,
    invites: invites.map((i) => ({ id: i.id, email: i.email, role: i.member_role, createdAtIso: iso(i.created_at), expiresAtIso: iso(i.expires_at) })),
  });
});

orgData.post('/:orgId/invites', async (c) => {
  const a = await access(c, 'manage_team');
  if (a instanceof Response) return a;
  const b = await body(c);
  const email = str(b.email, 254).toLowerCase();
  const role = b.role === 'analyst' || b.role === 'viewer' ? b.role : null;
  if (!EMAIL.test(email)) return c.json({ error: 'Enter a valid email address.', field: 'email' }, 400);
  if (!role) return c.json({ error: 'Choose a role: analyst or viewer.', field: 'role' }, 400);
  const sql = db();
  const [n] = await sql`SELECT
    EXISTS (SELECT 1 FROM organization_members m LEFT JOIN app_users u ON u.id = m.user_id WHERE m.org_id = ${a.orgId} AND (lower(m.email) = ${email} OR lower(u.email) = ${email})) AS member,
    (SELECT count(*)::int FROM organization_members WHERE org_id = ${a.orgId})
      + (SELECT count(*)::int FROM organization_invites WHERE org_id = ${a.orgId} AND status = 'pending' AND expires_at > now()) AS seats,
    (SELECT count(*)::int FROM organization_invites WHERE org_id = ${a.orgId} AND created_at > now() - interval '1 day') AS today`;
  if (n.member) return c.json({ error: 'This person is already in the team.', field: 'email' }, 409);
  const limits = await orgLimits(a.orgId);
  const full = () => c.json({ error: `The ${limits.planName} plan allows ${limits.members} people in a team, including pending invites. Upgrade to add more.`, code: 'plan_limit' }, 409);
  if (n.seats >= limits.members) return full();
  // Each invite can send an email, so a day's total is capped.
  if (n.today >= MAX_TEAM) return c.json({ error: 'Too many invites today. Try again tomorrow.' }, 429);
  const id = newId('inv');
  // Counted again behind one lock, so several invites at once cannot pass the limits above.
  const [, , made, [room]] = await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(hashtextextended('org-team:' || ${a.orgId}, 0))`,
    sql`UPDATE organization_invites SET status = 'cancelled', responded_at = now() WHERE org_id = ${a.orgId} AND email = ${email} AND status = 'pending' AND expires_at <= now()`,
    sql`INSERT INTO organization_invites (id, org_id, email, member_role, invited_by)
        SELECT ${id}, ${a.orgId}, ${email}, ${role}, ${a.me.uid}
        WHERE (SELECT count(*) FROM organization_members WHERE org_id = ${a.orgId}) + (SELECT count(*) FROM organization_invites WHERE org_id = ${a.orgId} AND status = 'pending' AND expires_at > now()) < ${limits.members}
          AND (SELECT count(*) FROM organization_invites WHERE org_id = ${a.orgId} AND created_at > now() - interval '1 day') < ${MAX_TEAM}
        ON CONFLICT (org_id, email) WHERE status = 'pending' DO NOTHING RETURNING id`,
    sql`SELECT EXISTS (SELECT 1 FROM organization_invites WHERE org_id = ${a.orgId} AND email = ${email} AND status = 'pending') AS invited`,
  ]);
  if (!made.length && !room!.invited) return full();
  if (!made.length) return c.json({ error: 'This person already has a pending invite.', field: 'email' }, 409);
  await orgAudit(a.me, a.orgId, 'ORG_MEMBER_INVITED', 'organization', a.orgId, `Invited ${email} as ${role}.`);
  const mail = await sendEmail({
    dedupeKey: `org_invite:${id}`, kind: 'org_invite', userId: null, to: email,
    ...organizationInviteEmail({ organizationName: a.name, inviterName: a.me.name, role, appUrl: linkOrigin(c.req.url) }),
  }).catch(() => ({ status: 'failed' as const }));
  const [existing] = await sql`SELECT id FROM app_users WHERE lower(email) = ${email} LIMIT 1`;
  if (existing) {
    await notifyUser(String(existing.id), { kind: 'organization', title: `You're invited to ${a.name}`.slice(0, 120), body: `${a.me.name} invited you to join as ${role}. Accept or decline at the top of the page.`, page: 'dashboard', dedupeKey: `org_invite:${id}` });
  }
  return c.json({ id, emailSent: mail.status === 'sent' }, 201);
});

orgData.delete('/:orgId/invites/:id', async (c) => {
  const a = await access(c, 'manage_team');
  if (a instanceof Response) return a;
  const [r] = await db()`UPDATE organization_invites SET status = 'cancelled', responded_at = now()
    WHERE id = ${c.req.param('id')} AND org_id = ${a.orgId} AND status = 'pending' RETURNING email`;
  if (!r) return c.json({ error: 'This invite is no longer pending.' }, 404);
  await orgAudit(a.me, a.orgId, 'ORG_INVITE_CANCELLED', 'organization', a.orgId, `Cancelled the invite for ${r.email}.`);
  return c.json({ ok: true });
});

orgData.patch('/:orgId/members/:userId', async (c) => {
  const a = await access(c, 'manage_team');
  if (a instanceof Response) return a;
  const b = await body(c);
  const userId = c.req.param('userId');
  if (typeof b.paused === 'boolean') {
    // Nothing of theirs is removed: their role, keys and work are there when they come back.
    const [m] = await db()`UPDATE organization_members SET suspended_at = CASE WHEN ${b.paused} THEN COALESCE(suspended_at, now()) END
      WHERE org_id = ${a.orgId} AND user_id = ${userId} AND member_role <> 'owner' RETURNING email`;
    if (!m) return c.json({ error: 'The owner cannot be paused.' }, 409);
    if (b.paused) await db()`UPDATE organization_transfers SET status = 'cancelled', responded_at = now() WHERE org_id = ${a.orgId} AND to_user = ${userId} AND status = 'pending'`;
    await orgAudit(a.me, a.orgId, b.paused ? 'ORG_MEMBER_PAUSED' : 'ORG_MEMBER_RESUMED', 'organization', a.orgId, b.paused ? `Paused ${m.email}.` : `Gave ${m.email} access again.`);
    await notifyUser(userId, b.paused
      ? { kind: 'organization', title: 'Your access to a team is paused', body: `You cannot open ${a.name} until its owner gives you access again.`, page: 'dashboard' }
      : { kind: 'organization', title: 'You can use your team again', body: `The owner of ${a.name} gave you access again.`, page: 'organization' });
    return c.json({ ok: true });
  }
  const role = b.role;
  if (role !== 'analyst' && role !== 'viewer') return c.json({ error: 'Choose a role: analyst or viewer.' }, 400);
  const [r] = await db()`UPDATE organization_members m SET member_role = ${role} FROM organizations o
    WHERE m.org_id = ${a.orgId} AND m.user_id = ${c.req.param('userId')} AND o.id = m.org_id AND o.owner_id <> m.user_id AND m.member_role <> 'owner' RETURNING m.email`;
  if (!r) return c.json({ error: "The owner's role cannot be changed." }, 409);
  await orgAudit(a.me, a.orgId, 'ORG_MEMBER_ROLE_CHANGED', 'organization', a.orgId, `Changed ${r.email} to ${role}.`);
  return c.json({ ok: true });
});

// ─── Handing the organisation to another member ─────────────────────────────

/** The owner offers; nothing changes until the other person accepts. */
orgData.post('/:orgId/transfer', async (c) => {
  const a = await access(c, 'manage_team');
  if (a instanceof Response) return a;
  const b = await body(c);
  const to = str(b.userId, 128);
  if (str(b.confirmName, 140).toLowerCase() !== a.name.toLowerCase()) return c.json({ error: 'Type the name of the organisation to confirm.', field: 'confirmName' }, 400);
  const id = newId('trf');
  const sql = db();
  const [, made] = await sql.transaction([
    sql`UPDATE organization_transfers SET status = 'cancelled', responded_at = now() WHERE org_id = ${a.orgId} AND status = 'pending' AND expires_at <= now()`,
    sql`INSERT INTO organization_transfers (id, org_id, from_user, to_user)
        SELECT ${id}, m.org_id, ${a.me.uid}, m.user_id FROM organization_members m JOIN app_users u ON u.id = m.user_id
        WHERE m.org_id = ${a.orgId} AND m.user_id = ${to} AND m.member_role <> 'owner' AND m.suspended_at IS NULL AND u.status = 'active'
        ON CONFLICT (org_id) WHERE status = 'pending' DO NOTHING RETURNING (SELECT email FROM organization_members x WHERE x.org_id = ${a.orgId} AND x.user_id = ${to}) AS email`,
  ]);
  if (!made!.length) return c.json({ error: 'Choose an active member of the team. Only one offer can be open at a time.' }, 409);
  await orgAudit(a.me, a.orgId, 'ORG_TRANSFER_OFFERED', 'organization', a.orgId, `Offered the ownership to ${made![0].email}.`);
  await notifyUser(to, { kind: 'organization', title: 'You can become the owner of an organisation', body: `${a.me.name} wants to hand ${a.name} to you. Open Team to accept or decline.`, page: 'organization' });
  return c.json({ ok: true }, 201);
});

orgData.delete('/:orgId/transfer', async (c) => {
  const a = await access(c, 'manage_team');
  if (a instanceof Response) return a;
  const rows = await db()`UPDATE organization_transfers SET status = 'cancelled', responded_at = now() WHERE org_id = ${a.orgId} AND status = 'pending' RETURNING to_user`;
  if (!rows.length) return c.json({ error: 'There is no open offer.' }, 404);
  await orgAudit(a.me, a.orgId, 'ORG_TRANSFER_CANCELLED', 'organization', a.orgId, 'Withdrew the offer to hand over the ownership.');
  return c.json({ ok: true });
});

orgData.post('/:orgId/transfer/:answer{accept|decline}', async (c) => {
  const a = await access(c, 'read');
  if (a instanceof Response) return a;
  const accept = c.req.param('answer') === 'accept';
  // One statement: the organisation never has two owners, or none.
  const [r] = accept
    ? await db()`
      WITH used AS (
        UPDATE organization_transfers t SET status = 'accepted', responded_at = now() FROM organizations o
        WHERE t.org_id = ${a.orgId} AND t.to_user = ${a.me.uid} AND t.status = 'pending' AND t.expires_at > now() AND o.id = t.org_id AND o.owner_id = t.from_user
          AND EXISTS (SELECT 1 FROM organization_members m WHERE m.org_id = t.org_id AND m.user_id = t.to_user AND m.suspended_at IS NULL)
        RETURNING t.org_id, t.from_user, t.to_user),
      org AS (UPDATE organizations o SET owner_id = u.to_user, updated_at = now() FROM used u WHERE o.id = u.org_id RETURNING o.id),
      roles AS (UPDATE organization_members m SET member_role = CASE WHEN m.user_id = u.to_user THEN 'owner' ELSE 'analyst' END
        FROM used u WHERE m.org_id = u.org_id AND m.user_id IN (u.from_user, u.to_user) RETURNING m.user_id)
      SELECT from_user, (SELECT count(*) FROM org) AS moved FROM used`
    : await db()`UPDATE organization_transfers SET status = 'declined', responded_at = now()
        WHERE org_id = ${a.orgId} AND to_user = ${a.me.uid} AND status = 'pending' RETURNING from_user`;
  if (!r) return c.json({ error: 'This offer has expired or was withdrawn.' }, 404);
  await orgAudit(a.me, a.orgId, accept ? 'ORG_TRANSFER_ACCEPTED' : 'ORG_TRANSFER_DECLINED', 'organization', a.orgId, accept ? `${a.me.email} is now the owner. The previous owner is an analyst.` : `${a.me.email} declined to become the owner.`);
  await notifyUser(String(r.from_user), { kind: 'organization', title: accept ? 'You handed over your organisation' : 'Your offer was declined', body: accept ? `${a.me.name} is now the owner of ${a.name}. You are an analyst.` : `${a.me.name} does not want to become the owner of ${a.name}.`, page: 'organization' });
  return c.json({ ok: true });
});

/** The owner removes someone, or a member leaves. */
orgData.delete('/:orgId/members/:userId', async (c) => {
  const userId = c.req.param('userId');
  const leaving = userId === c.get('caller')!.uid;
  const a = await access(c, leaving ? 'read' : 'manage_team');
  if (a instanceof Response) return a;
  const sql = db();
  const [r] = await sql`
    WITH gone AS (
      DELETE FROM organization_members m USING organizations o
      WHERE m.org_id = ${a.orgId} AND m.user_id = ${userId} AND o.id = m.org_id AND o.owner_id <> m.user_id AND m.member_role <> 'owner' RETURNING m.email, m.user_id),
    keys AS (UPDATE api_keys SET status = 'revoked', revoked_at = now()
      WHERE org_id = ${a.orgId} AND owner_id IN (SELECT user_id FROM gone) AND status = 'active' RETURNING id),
    offers AS (UPDATE organization_transfers SET status = 'cancelled', responded_at = now()
      WHERE org_id = ${a.orgId} AND to_user IN (SELECT user_id FROM gone) AND status = 'pending' RETURNING id),
    unlinked AS (UPDATE app_users SET org_id = NULL WHERE org_id = ${a.orgId} AND id IN (SELECT user_id FROM gone) RETURNING id)
    SELECT email FROM gone`;
  if (!r) return c.json({ error: 'The owner cannot leave or be removed.' }, 409);
  await orgAudit(a.me, a.orgId, leaving ? 'ORG_MEMBER_LEFT' : 'ORG_MEMBER_REMOVED', 'organization', a.orgId, leaving ? `${r.email} left.` : `Removed ${r.email}.`);
  if (!leaving) await notifyUser(userId, { kind: 'organization', title: 'You were removed from a team', body: `You no longer have access to ${a.name}.`, page: 'dashboard' });
  return c.json({ ok: true });
});

// ─── Settings and review ────────────────────────────────────────────────────

orgData.get('/:orgId/settings', async (c) => {
  const a = await access(c, 'read');
  if (a instanceof Response) return a;
  const sql = db();
  const [[org], replies] = await Promise.all([
    sql`SELECT * FROM organizations WHERE id = ${a.orgId}`,
    sql`SELECT id, message, created_at FROM organization_review_replies WHERE org_id = ${a.orgId} ORDER BY created_at DESC LIMIT 20`,
  ]);
  return c.json({
    organization: { ...orgOut(org), role: a.role },
    lockedFields: LOCKED_STATUSES.includes(a.status) ? LOCKED_FIELDS : [],
    canReply: orgCan(a.role, 'edit_settings') && REPLY_STATUSES.includes(a.status),
    canAskReinstatement: a.status === 'suspended' && org.owner_id === a.me.uid && !org.reinstatement_requested_at,
    replies: replies.map((r) => ({ id: String(r.id), message: r.message, createdAtIso: iso(r.created_at) })),
  });
});

orgData.put('/:orgId/public-check', async (c) => {
  const a = await access(c, 'edit_settings');
  if (a instanceof Response) return a;
  const { enabled } = await body(c);
  if (typeof enabled !== 'boolean') return c.json({ error: 'Send enabled: true or false.' }, 400);
  const rows = await db()`UPDATE organizations SET public_check = ${enabled}, updated_at = now() WHERE id = ${a.orgId} AND public_check <> ${enabled} RETURNING id`;
  if (rows.length) await orgAudit(a.me, a.orgId, enabled ? 'ORG_PUBLIC_CHECK_ENABLED' : 'ORG_PUBLIC_CHECK_DISABLED', 'organization', a.orgId, enabled ? 'Anyone can now check a reference number on the public page.' : 'Reference numbers can no longer be checked on the public page.');
  return c.json({ ok: true });
});

orgData.patch('/:orgId/settings', async (c) => {
  const a = await access(c, 'edit_settings');
  if (a instanceof Response) return a;
  const sql = db();
  const [o] = await sql`SELECT * FROM organizations WHERE id = ${a.orgId}`;
  const cur = orgOut(o) as Record<string, unknown>;
  const b = await body(c);
  const pick = (k: string, max: number) => (typeof b[k] === 'string' ? str(b[k], max) : String(cur[k] ?? ''));
  const v = {
    name: pick('name', 140),
    displayName: pick('displayName', 140),
    officialDomain: pick('officialDomain', 253).toLowerCase(),
    website: pick('website', 253),
    registrationNumber: pick('registrationNumber', 40),
    sector: pick('sector', 80),
    contactEmail: pick('contactEmail', 254).toLowerCase(),
    region: pick('region', 80),
    address: pick('address', 300),
    description: pick('description', 600),
  };
  const bad = (field: string, error: string) => c.json({ error, field }, 400);
  if (LOCKED_STATUSES.includes(a.status)) {
    const changed = LOCKED_FIELDS.find((k) => v[k] !== String(cur[k] ?? ''));
    if (changed) return c.json({ error: 'ChekueIT has reviewed this detail. Contact support to change it.', field: changed, code: 'verified_details_locked' }, 409);
  }
  if (v.name.length < 2) return bad('name', 'Legal name must be at least 2 characters.');
  if (v.displayName && v.displayName.length < 2) return bad('displayName', 'Display name must be at least 2 characters.');
  if (v.officialDomain && !DOMAIN.test(v.officialDomain)) return bad('officialDomain', 'Enter a domain such as example.edu.ng.');
  if (cur.officialDomain && !v.officialDomain) return bad('officialDomain', 'An official domain is required.');
  if (v.website && !/^https?:\/\/[^\s]+\.[^\s]+$/i.test(v.website) && v.website !== cur.website) return bad('website', 'Start the website with https://.');
  if (v.registrationNumber && v.registrationNumber.length < 2) return bad('registrationNumber', 'Registration number is too short.');
  if (v.sector.length < 2) return bad('sector', 'Sector is required.');
  if (v.contactEmail && !EMAIL.test(v.contactEmail)) return bad('contactEmail', 'Enter a valid contact email.');
  if (v.address && v.address.length < 5) return bad('address', 'Address must be at least 5 characters.');
  const changed = Object.keys(v).filter((k) => (v as Record<string, string>)[k] !== String(cur[k] ?? ''));
  if (!changed.length) return c.json({ organization: { ...cur, role: a.role } });
  // The status condition stops an edit from landing after an approval it was not reviewed for.
  const rows = await sql`UPDATE organizations SET name = ${v.name}, display_name = ${v.displayName || null}, official_domain = ${v.officialDomain || null},
      website = ${v.website || null}, registration_number = ${v.registrationNumber || null}, sector = ${v.sector}, contact_email = ${v.contactEmail || null},
      region = ${v.region || null}, address = ${v.address || null}, description = ${v.description || null}, updated_at = now()
    WHERE id = ${a.orgId} AND verification_status = ${a.status} RETURNING *`;
  if (!rows.length) return c.json({ error: 'The review status just changed. Reload and try again.' }, 409);
  await orgAudit(a.me, a.orgId, 'ORG_DETAILS_UPDATED', 'organization', a.orgId, `Changed: ${changed.join(', ')}.`);
  return c.json({ organization: { ...orgOut(rows[0]), role: a.role } });
});

orgData.post('/:orgId/review-reply', async (c) => {
  const a = await access(c, 'edit_settings');
  if (a instanceof Response) return a;
  const message = str((await body(c)).message, 2000);
  if (message.length < 10) return c.json({ error: 'Write at least 10 characters.' }, 400);
  if (!REPLY_STATUSES.includes(a.status)) return c.json({ error: 'There is no open question from the reviewer.' }, 409);
  const [r] = await db()`
    WITH moved AS (
      UPDATE organizations SET verification_status = 'pending', updated_at = now()
      WHERE id = ${a.orgId} AND verification_status = ${a.status} RETURNING id)
    INSERT INTO organization_review_replies (org_id, author_id, message) SELECT id, ${a.me.uid}, ${message} FROM moved RETURNING id`;
  if (!r) return c.json({ error: 'The review status just changed. Reload and try again.' }, 409);
  await orgAudit(a.me, a.orgId, 'ORG_REVIEW_REPLY', 'organization', a.orgId, 'Replied to the reviewer and asked for another review.');
  return c.json({ ok: true });
});

/** A suspended organisation asks for another look. It stays suspended until ChekueIT decides; a removed approval is final. */
orgData.post('/:orgId/reinstatement', async (c) => {
  const a = await access(c, 'read');
  if (a instanceof Response) return a;
  // access() shows everyone in a suspended organisation as a viewer.
  if ((await orgRole(a.orgId, a.me)).role !== 'owner') return c.json({ error: 'Only the owner of this organisation can do this.', code: 'org_role' }, 403);
  const message = str((await body(c)).message, 2000);
  if (message.length < 20) return c.json({ error: 'Explain in at least 20 characters what has changed.' }, 400);
  const [r] = await db()`
    WITH asked AS (
      UPDATE organizations SET reinstatement_requested_at = now() WHERE id = ${a.orgId} AND verification_status = 'suspended' AND reinstatement_requested_at IS NULL RETURNING id)
    INSERT INTO organization_review_replies (org_id, author_id, message) SELECT id, ${a.me.uid}, ${message} FROM asked RETURNING id`;
  if (!r) return c.json({ error: a.status === 'suspended' ? 'You already asked. We answer as soon as we can.' : 'This organisation is not suspended.' }, 409);
  await orgAudit(a.me, a.orgId, 'ORG_REINSTATEMENT_REQUESTED', 'organization', a.orgId, 'Asked ChekueIT to lift the suspension.');
  return c.json({ ok: true });
});

// ─── Activity ───────────────────────────────────────────────────────────────

function activityOut(r: Record<string, unknown>) {
  return { id: r.id, actorEmail: r.actor_email, action: r.action, details: r.details, createdAtIso: iso(r.created_at) };
}

orgData.get('/:orgId/activity', async (c) => {
  const a = await access(c, 'read');
  if (a instanceof Response) return a;
  const page = Math.max(0, Math.min(200, Number(c.req.query('page')) || 0));
  const { activityDays } = await orgLimits(a.orgId);
  const rows = await db()`SELECT id, actor_email, action, details, created_at, count(*) OVER()::int AS total FROM audit_logs
    WHERE org_id = ${a.orgId} AND (${activityDays}::int IS NULL OR created_at > now() - make_interval(days => ${activityDays}::int)) ORDER BY created_at DESC, id LIMIT ${PAGE} OFFSET ${page * PAGE}`;
  return c.json({ items: rows.map(activityOut), total: rows[0]?.total ?? 0, pageSize: PAGE, shownDays: activityDays });
});

/** ?from=YYYY-MM-DD&to=YYYY-MM-DD, both included, at most a year. Without them: the last 30 days. */
orgData.get('/:orgId/security', async (c) => {
  const a = await access(c, 'read');
  if (a instanceof Response) return a;
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const today = Date.now() + 3_600_000; // Lagos
  const from = c.req.query('from') ?? day(today - 29 * 86_400_000);
  const to = c.req.query('to') ?? day(today);
  const real = (s: string) => /^20\d\d-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(s)) && day(Date.parse(s)) === s;
  if (!real(from) || !real(to) || from > to || Date.parse(to) - Date.parse(from) > 365 * 86_400_000) return c.json({ error: 'Choose a start and an end date, at most one year apart.' }, 400);
  const { activityDays } = await orgLimits(a.orgId);
  return c.json(await securityOverview(a.orgId, from, to, activityDays));
});

// ─── Shared checks ──────────────────────────────────────────────────────────

orgData.get('/:orgId/checks', async (c) => {
  const a = await access(c, 'read');
  if (a instanceof Response) return a;
  const page = Math.max(0, Math.min(200, Number(c.req.query('page')) || 0));
  const type = ['document', 'qr', 'url'].includes(c.req.query('type') ?? '') ? c.req.query('type')! : null;
  const sql = db();
  const [rows, [mine]] = await Promise.all([
    sql`SELECT v.id, v.reference_id, v.type, v.subject_title, v.risk_score, v.risk_classification, v.verification_status, v.created_at,
          m.email, count(*) OVER()::int AS total
        FROM verifications v JOIN organization_members m ON m.org_id = v.org_id AND m.user_id = v.owner_id
        WHERE v.org_id = ${a.orgId} AND v.created_at >= m.share_checks_since AND (${type}::text IS NULL OR v.type = ${type})
        ORDER BY v.created_at DESC LIMIT ${PAGE} OFFSET ${page * PAGE}`,
    sql`SELECT share_checks_since FROM organization_members WHERE org_id = ${a.orgId} AND user_id = ${a.me.uid}`,
  ]);
  return c.json({
    sharing: mine ? Boolean(mine.share_checks_since) : null,
    total: rows[0]?.total ?? 0,
    pageSize: PAGE,
    checks: rows.map((r) => ({
      id: r.id, referenceId: r.reference_id, type: r.type, title: r.subject_title, riskScore: Number(r.risk_score), riskClassification: r.risk_classification,
      verificationStatus: r.verification_status, checkedBy: r.email, createdAtIso: iso(r.created_at),
    })),
  });
});

orgData.get('/:orgId/checks/:id', async (c) => {
  const a = await access(c, 'read');
  if (a instanceof Response) return a;
  const [r] = await db()`SELECT v.* FROM verifications v JOIN organization_members m ON m.org_id = v.org_id AND m.user_id = v.owner_id
    WHERE v.id = ${c.req.param('id')} AND v.org_id = ${a.orgId} AND v.created_at >= m.share_checks_since`;
  if (!r) return c.json({ error: 'This check is not shared with the team.' }, 404);
  return c.json({ verification: verificationOut(r) });
});

orgData.put('/:orgId/sharing', async (c) => {
  const a = await access(c, 'read');
  if (a instanceof Response) return a;
  const on = (await body(c)).enabled === true;
  if (on && CLOSED_STATUSES.includes(a.status)) return c.json({ error: CLOSED_TEXT, code: 'org_suspended' }, 403);
  const sql = db();
  const [rows] = await sql.transaction([
    sql`UPDATE organization_members SET share_checks_since = CASE WHEN ${on} THEN COALESCE(share_checks_since, now()) END
        WHERE org_id = ${a.orgId} AND user_id = ${a.me.uid} RETURNING user_id`,
    // New checks are filed under the organisation being shared with.
    sql`UPDATE app_users SET org_id = ${a.orgId} WHERE id = ${a.me.uid} AND ${on}
        AND EXISTS (SELECT 1 FROM organization_members WHERE org_id = ${a.orgId} AND user_id = ${a.me.uid})`,
  ]);
  if (!rows.length) return c.json({ error: 'Only team members can share checks.' }, 409);
  await orgAudit(a.me, a.orgId, on ? 'ORG_CHECK_SHARING_ON' : 'ORG_CHECK_SHARING_OFF', 'organization', a.orgId, on ? 'Started sharing checks with the team.' : 'Stopped sharing checks with the team.');
  return c.json({ ok: true, sharing: on });
});

// ─── Issued documents ───────────────────────────────────────────────────────

function recordOut(r: Record<string, unknown>) {
  return {
    id: r.id, orgId: r.org_id, referenceNumber: r.reference_number, sha256Hash: r.sha256_hash, documentCategory: r.document_category,
    recipientName: r.recipient_name, issuedDate: r.issued_date, status: r.status, createdAtIso: iso(r.created_at),
    createdBy: (r.creator_email as string | null) ?? null, revokedAtIso: iso(r.revoked_at), revokeReason: (r.revoke_reason as string | null) ?? null,
  };
}

function recordFilter(c: Context) {
  const q = str(c.req.query('q'), 100);
  const status = c.req.query('status');
  return {
    q: q ? likeText(q) : null,
    hash: /^[0-9a-f]{64}$/i.test(q) ? q.toLowerCase() : null,
    status: status === 'active' || status === 'revoked' ? status : null,
    category: str(c.req.query('category'), 100) || null,
  };
}

const selectRecords = (orgId: string, f: ReturnType<typeof recordFilter>, limit: number, offset: number) => db()`
  SELECT r.*, u.email AS creator_email, count(*) OVER()::int AS total FROM authoritative_records r LEFT JOIN app_users u ON u.id = r.created_by
  WHERE r.org_id = ${orgId}
    AND (${f.status}::text IS NULL OR r.status = ${f.status})
    AND (${f.category}::text IS NULL OR r.document_category = ${f.category})
    AND (${f.q}::text IS NULL OR r.reference_number ILIKE ${f.q} OR r.recipient_name ILIKE ${f.q} OR r.sha256_hash = ${f.hash})
  ORDER BY r.created_at DESC, r.reference_number, r.id LIMIT ${limit} OFFSET ${offset}`;

orgData.get('/:orgId/records', async (c) => {
  const a = await access(c, 'read');
  if (a instanceof Response) return a;
  const page = Math.max(0, Math.min(2000, Number(c.req.query('page')) || 0));
  const [rows, cats] = await Promise.all([
    selectRecords(a.orgId, recordFilter(c), PAGE, page * PAGE),
    db()`SELECT document_category, count(*)::int AS n FROM authoritative_records WHERE org_id = ${a.orgId} GROUP BY 1 ORDER BY 2 DESC LIMIT 50`,
  ]);
  return c.json({ role: a.role, verificationStatus: a.status, records: rows.map(recordOut), total: rows[0]?.total ?? 0, pageSize: PAGE, categories: cats.map((r) => r.document_category) });
});

orgData.get('/:orgId/records.csv', async (c) => {
  const a = await access(c, 'read');
  if (a instanceof Response) return a;
  const rows = await selectRecords(a.orgId, recordFilter(c), 10_000, 0);
  await orgAudit(a.me, a.orgId, 'ORG_RECORDS_EXPORTED', 'organization', a.orgId, `Exported ${rows.length} document record(s).`);
  c.header('Content-Type', 'text/csv; charset=utf-8');
  c.header('Content-Disposition', 'attachment; filename="issued-documents.csv"');
  c.header('X-Total-Count', String(rows[0]?.total ?? 0));
  return c.body(
    toCsv([
      ['reference_number', 'recipient_name', 'document_type', 'issued_date', 'status', 'revoke_reason', 'sha256', 'registered_at', 'registered_by'],
      ...rows.map((r) => [r.reference_number, r.recipient_name, r.document_category, r.issued_date, r.status, r.revoke_reason, r.sha256_hash, iso(r.created_at), r.creator_email]),
    ])
  );
});

orgData.get('/:orgId/records/:id', async (c) => {
  const a = await access(c, 'read');
  if (a instanceof Response) return a;
  const id = c.req.param('id');
  if (!ID.test(id)) return c.json({ error: 'Document not found.' }, 404);
  const sql = db();
  const [[r], history] = await Promise.all([
    sql`SELECT r.*, u.email AS creator_email FROM authoritative_records r LEFT JOIN app_users u ON u.id = r.created_by WHERE r.id = ${id} AND r.org_id = ${a.orgId}`,
    sql`SELECT id, actor_email, action, details, created_at FROM audit_logs WHERE target_type = 'authoritativeRecord' AND target_id = ${id}
        AND EXISTS (SELECT 1 FROM authoritative_records WHERE id = ${id} AND org_id = ${a.orgId}) ORDER BY created_at DESC LIMIT 50`,
  ]);
  if (!r) return c.json({ error: 'Document not found.' }, 404);
  return c.json({ role: a.role, record: recordOut(r), history: history.map(activityOut) });
});

const notVerified = (c: Context) =>
  c.json({ error: 'ChekueIT has not verified this organisation yet. You can register documents once it is approved.', code: 'org_not_verified' }, 403);

/** Inserts valid rows; a file already registered by this organisation is skipped. Returns id by hash. */
async function insertRecords(a: Access, rows: RecordInput[]): Promise<Map<string, string>> {
  const payload = rows.map((r) => ({ id: newId('rec'), ref: r.referenceNumber, hash: r.sha256Hash, cat: r.documentCategory, who: r.recipientName, day: r.issuedDate }));
  const made = await db()`
    INSERT INTO authoritative_records (id, org_id, reference_number, sha256_hash, document_category, recipient_name, issued_date, created_by)
    SELECT x.id, ${a.orgId}, x.ref, x.hash, x.cat, x.who, x.day, ${a.me.uid}
    FROM jsonb_to_recordset(${JSON.stringify(payload)}::jsonb) AS x(id text, ref text, hash text, cat text, who text, day text)
    WHERE EXISTS (SELECT 1 FROM organizations WHERE id = ${a.orgId} AND verification_status = 'verified')
    ON CONFLICT (org_id, sha256_hash) DO NOTHING RETURNING id, sha256_hash`;
  return new Map(made.map((m) => [String(m.sha256_hash), String(m.id)]));
}

orgData.post('/:orgId/records', async (c) => {
  const a = await access(c, 'register');
  if (a instanceof Response) return a;
  if (a.status !== 'verified') return notVerified(c);
  const v = validateRecord(await body(c));
  if (v.ok === false) return c.json({ error: v.error }, 400);
  const id = (await insertRecords(a, [v.value])).get(v.value.sha256Hash);
  if (!id) return c.json({ error: 'This file is already registered by your organisation.' }, 409);
  await orgAudit(a.me, a.orgId, 'AUTHORITATIVE_RECORD_REGISTERED', 'authoritativeRecord', id, `Registered ${v.value.documentCategory} (${v.value.referenceNumber}).`);
  return c.json({ id }, 201);
});

orgData.post('/:orgId/records/import', async (c) => {
  const a = await access(c, 'register');
  if (a instanceof Response) return a;
  if (a.status !== 'verified') return notVerified(c);
  const rows = (await body(c)).rows;
  if (!Array.isArray(rows) || !rows.length || rows.length > MAX_IMPORT) return c.json({ error: `Send between 1 and ${MAX_IMPORT} rows.` }, 400);
  const checked = rows.map(validateRecord);
  const seen = new Set<string>();
  const fresh: RecordInput[] = [];
  const results: Array<{ status: 'added' | 'duplicate' | 'invalid'; error?: string; id?: string }> = checked.map((v) => {
    if (v.ok === false) return { status: 'invalid', error: v.error };
    if (seen.has(v.value.sha256Hash)) return { status: 'duplicate', error: 'The same file appears earlier in this import.' };
    seen.add(v.value.sha256Hash);
    fresh.push(v.value);
    return { status: 'added' };
  });
  const made = fresh.length ? await insertRecords(a, fresh) : new Map<string, string>();
  checked.forEach((v, i) => {
    if (v.ok === false || results[i].status !== 'added') return;
    const id = made.get(v.value.sha256Hash);
    results[i] = id ? { status: 'added', id } : { status: 'duplicate', error: 'This file is already registered.' };
  });
  if (made.size) await orgAudit(a.me, a.orgId, 'ORG_RECORDS_IMPORTED', 'organization', a.orgId, `Imported ${made.size} document record(s).`);
  return c.json({ added: made.size, results });
});

orgData.patch('/:orgId/records/:id', async (c) => {
  const a = await access(c, 'revoke');
  if (a instanceof Response) return a;
  const id = c.req.param('id');
  const b = await body(c);
  const reason = str(b.reason, 500);
  if (b.status !== 'active' && b.status !== 'revoked') return c.json({ error: 'Invalid status.' }, 400);
  const revoke = b.status === 'revoked';
  if (reason.length < 5) return c.json({ error: 'Give a reason of at least 5 characters.', field: 'reason' }, 400);
  const [r] = await db()`UPDATE authoritative_records SET status = ${b.status}, revoked_at = CASE WHEN ${revoke} THEN now() END,
      revoked_by = CASE WHEN ${revoke} THEN ${a.me.uid} END, revoke_reason = CASE WHEN ${revoke} THEN ${reason} END
    WHERE id = ${id} AND org_id = ${a.orgId} AND status <> ${b.status} RETURNING reference_number`;
  if (!r) return c.json({ error: `This document was not found or is already ${revoke ? 'revoked' : 'active'}.` }, 409);
  await orgAudit(a.me, a.orgId, revoke ? 'AUTHORITATIVE_RECORD_REVOKED' : 'AUTHORITATIVE_RECORD_RESTORED', 'authoritativeRecord', id, `${revoke ? 'Revoked' : 'Restored'} ${r.reference_number}. Reason: ${reason}`);
  return c.json({ ok: true });
});

// ─── Link batches ───────────────────────────────────────────────────────────
// The browser runs each check through the normal metered route, then reports
// it here. The saved result is copied from the stored check, never the client.

orgData.get('/:orgId/batches', async (c) => {
  const a = await access(c, 'read');
  if (a instanceof Response) return a;
  const rows = await db()`
    SELECT b.id, b.name, b.created_at, b.created_by, u.email,
      (SELECT json_agg(g) FROM (SELECT status, verification_status AS "verificationStatus", risk_classification AS "riskClassification", count(*)::int AS n
        FROM link_batch_items WHERE batch_id = b.id GROUP BY 1, 2, 3) g) AS results
    FROM link_batches b LEFT JOIN app_users u ON u.id = b.created_by
    WHERE b.org_id = ${a.orgId} ORDER BY b.created_at DESC LIMIT 100`;
  return c.json({
    role: a.role,
    limit: MAX_BATCH,
    batches: rows.map((r) => ({ id: r.id, name: r.name, createdBy: r.email, mine: r.created_by === a.me.uid, createdAtIso: iso(r.created_at), counts: countLinks(r.results ?? []) })),
  });
});

orgData.post('/:orgId/batches', async (c) => {
  const a = await access(c, 'run_batches');
  if (a instanceof Response) return a;
  const b = await body(c);
  const urls = Array.isArray(b.urls) ? [...new Set(b.urls.map((u) => (typeof u === 'string' ? u.trim() : '')).filter(Boolean))] : [];
  if (!urls.length || urls.length > MAX_BATCH) return c.json({ error: `Add between 1 and ${MAX_BATCH} links.` }, 400);
  const bad = urls.find((u) => u.length < 4 || u.length > 2048);
  if (bad) return c.json({ error: `This link is not valid: ${bad.slice(0, 80)}` }, 400);
  const id = newId('lbt');
  const name = str(b.name, 120) || `${urls.length} link${urls.length === 1 ? '' : 's'}`;
  const sql = db();
  await sql.transaction([
    sql`INSERT INTO link_batches (id, org_id, created_by, name) VALUES (${id}, ${a.orgId}, ${a.me.uid}, ${name})`,
    sql`INSERT INTO link_batch_items (batch_id, position, url) SELECT ${id}, x.ord, x.url FROM unnest(${urls}::text[]) WITH ORDINALITY AS x(url, ord)`,
  ]);
  await orgAudit(a.me, a.orgId, 'ORG_BATCH_STARTED', 'linkBatch', id, `Started "${name}" with ${urls.length} link(s).`);
  return c.json({ id }, 201);
});

orgData.get('/:orgId/batches/:id', async (c) => {
  const a = await access(c, 'read');
  if (a instanceof Response) return a;
  const sql = db();
  const [[b], items] = await Promise.all([
    sql`SELECT b.*, u.email FROM link_batches b LEFT JOIN app_users u ON u.id = b.created_by WHERE b.id = ${c.req.param('id')} AND b.org_id = ${a.orgId}`,
    sql`SELECT i.* FROM link_batch_items i JOIN link_batches b ON b.id = i.batch_id WHERE i.batch_id = ${c.req.param('id')} AND b.org_id = ${a.orgId} ORDER BY i.position`,
  ]);
  if (!b) return c.json({ error: 'Batch not found.' }, 404);
  return c.json({
    batch: { id: b.id, name: b.name, createdBy: b.email, mine: b.created_by === a.me.uid, createdAtIso: iso(b.created_at) },
    items: items.map((i) => ({
      position: i.position, url: i.url, status: i.status, verificationStatus: i.verification_status, riskScore: i.risk_score === null ? null : Number(i.risk_score),
      riskClassification: i.risk_classification, error: i.error,
    })),
  });
});

orgData.patch('/:orgId/batches/:id/items/:position', async (c) => {
  const a = await access(c, 'run_batches');
  if (a instanceof Response) return a;
  const b = await body(c);
  const position = Number(c.req.param('position'));
  if (!Number.isInteger(position)) return c.json({ error: 'Invalid item.' }, 400);
  const verificationId = str(b.verificationId, 128);
  const sql = db();
  if (verificationId) {
    const [x] = await sql`SELECT i.url, v.report_payload->>'inputUrl' AS checked FROM link_batch_items i JOIN link_batches b ON b.id = i.batch_id, verifications v
      WHERE i.batch_id = ${c.req.param('id')} AND i.position = ${position} AND b.org_id = ${a.orgId} AND b.created_by = ${a.me.uid} AND v.id = ${verificationId} AND v.owner_id = ${a.me.uid}`;
    if (x && !isReportOf(String(x.url), x.checked)) return c.json({ error: 'This result is about a different link.', code: 'other_link' }, 409);
  }
  const rows = verificationId
    ? await sql`UPDATE link_batch_items i SET status = 'done', verification_id = v.id, verification_status = v.verification_status, risk_score = v.risk_score,
          risk_classification = v.risk_classification, error = NULL, finished_at = now()
        FROM verifications v, link_batches b
        WHERE i.batch_id = ${c.req.param('id')} AND i.position = ${position} AND b.id = i.batch_id AND b.org_id = ${a.orgId} AND b.created_by = ${a.me.uid}
          AND v.id = ${verificationId} AND v.owner_id = ${a.me.uid} AND v.type = 'url' RETURNING i.position`
    : await sql`UPDATE link_batch_items i SET status = 'failed', error = ${str(b.error, 300) || 'The check failed.'}, finished_at = now() FROM link_batches b
        WHERE i.batch_id = ${c.req.param('id')} AND i.position = ${position} AND i.status <> 'done' AND b.id = i.batch_id AND b.org_id = ${a.orgId}
          AND b.created_by = ${a.me.uid} RETURNING i.position`;
  if (!rows.length) return c.json({ error: 'Only the person who started this batch can update it.' }, 409);
  return c.json({ ok: true });
});
