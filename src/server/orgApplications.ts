/**
 * Requests to become an organisation account (business, organisation,
 * institution or issuing institution). The account changes only when an
 * administrator approves: approval creates the organisation, makes the
 * applicant its owner and keeps their sign-in, history and personal data.
 */
import crypto from 'node:crypto';
import {
  APPLICATION_CATEGORIES,
  DOCUMENT_KINDS,
  isInstitutionCategory,
  MAX_DOCUMENTS,
  type ApplicationDocument,
  type ApplicationForm,
  type ApplicationStatus,
  type MyApplications,
  type OrgApplication,
} from '../shared/orgApplication.ts';
import { INSTITUTION_CATEGORIES, values } from '../shared/onboarding.ts';
import { db } from './db.ts';
import { sendEmail } from './email.ts';
import { organizationApplicationEmail, type ApplicationEmailEvent } from './emailTemplates.ts';
import { notifyUser } from './notifications.ts';
import { country, Invalid, oneOf, optText, ORG_TYPE_FOR_INSTITUTION, phone, region, registration, text, url } from './onboarding.ts';
import { getSettings } from './settings.ts';

const hex = (n: number) => crypto.randomBytes(n).toString('hex');
const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);
export const APPLICATION_ID = /^oap_[a-f0-9]{20}$/;
export const DOCUMENT_ID = /^oad_[a-f0-9]{20}$/;
const SUBMISSIONS_PER_DAY = 5;

export class ApplicationError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409 | 429 = 400, readonly field?: string, readonly code?: string) {
    super(message);
  }
}

function reference(): string {
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no look-alikes
  return `ORG-${[...crypto.randomBytes(8)].map((b) => letters[b % letters.length]).join('')}`;
}

// ─── Form ───────────────────────────────────────────────────────────────────

const FORM_LIMITS: Record<keyof ApplicationForm, number> = {
  fullName: 140, phone: 30, jobTitle: 100, category: 30, institutionCategory: 30, legalName: 140, country: 2, region: 80, city: 80, website: 300,
  email: 254, registrationScheme: 10, registrationNumber: 40, description: 1000, reason: 1000, authorityEvidence: 1000, additionalInfo: 1000,
};
type Clean = { [K in keyof ApplicationForm]: string | null };

/** A draft may be incomplete: keep what fits and drop unknown choices. */
export function cleanDraft(raw: unknown): Clean {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = {} as Clean;
  for (const [k, max] of Object.entries(FORM_LIMITS) as Array<[keyof ApplicationForm, number]>) {
    out[k] = (typeof o[k] === 'string' ? (o[k] as string).trim().slice(0, max) : '') || null;
  }
  if (!values(APPLICATION_CATEGORIES).includes(out.category as never)) out.category = null;
  if (!values(INSTITUTION_CATEGORIES).includes(out.institutionCategory as never)) out.institutionCategory = null;
  if (!['cac_rc', 'cac_bn', 'cac_it', 'other', 'none'].includes(out.registrationScheme ?? '')) out.registrationScheme = null;
  if (!/^[A-Z]{2}$/.test(out.country ?? '')) out.country = null;
  return out;
}

/** Everything a reviewer needs. `documents` is how many files are attached. */
export function cleanSubmission(raw: unknown, documents: number): Clean {
  const o = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  try {
    const fullName = text(o, 'fullName', 'fullName', 2, 140, 'Full name');
    const tel = phone(o, 'phone', 'phone', true);
    const jobTitle = text(o, 'jobTitle', 'jobTitle', 2, 100, 'Your position');
    const category = oneOf(o, 'category', 'category', values(APPLICATION_CATEGORIES), 'a category');
    const institutionCategory = isInstitutionCategory(category)
      ? oneOf(o, 'institutionCategory', 'institutionCategory', values(INSTITUTION_CATEGORIES), 'the type of institution')
      : null;
    const legalName = text(o, 'legalName', 'legalName', 2, 140, 'Organisation name');
    const c = country(o, 'country');
    const r = region(o, 'region', c, true);
    const city = text(o, 'city', 'city', 2, 80, 'City');
    const website = url(o, 'website', 'website', 'Website');
    const email = text(o, 'email', 'email', 3, 254, 'Organisation email').toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Invalid('email', 'Enter a valid email address.');
    const reg = registration(o, 'registration');
    const description = optText(o, 'description', 'description', 1000, 'The description');
    if ((description ?? '').length < 20) throw new Invalid('description', 'Tell us what the organisation does, in at least 20 characters.');
    const reason = optText(o, 'reason', 'reason', 1000, 'The reason');
    if ((reason ?? '').length < 10) throw new Invalid('reason', 'Tell us why you need an organisation account, in at least 10 characters.');
    if (!reg.number && !documents) {
      throw new Invalid('documents', 'Give a registration number, or attach a document that shows the organisation exists.');
    }
    return {
      fullName, phone: tel, jobTitle, category, institutionCategory, legalName, country: c, region: r, city, website, email,
      registrationScheme: reg.scheme, registrationNumber: reg.number, description, reason,
      authorityEvidence: optText(o, 'authorityEvidence', 'authorityEvidence', 1000, 'This answer'),
      additionalInfo: optText(o, 'additionalInfo', 'additionalInfo', 1000, 'Additional information'),
    };
  } catch (e) {
    if (e instanceof Invalid) throw new ApplicationError(e.message, 400, e.field.replace(/^registration\./, ''));
    throw e;
  }
}

// ─── Reading ────────────────────────────────────────────────────────────────

type Row = Record<string, unknown>;
const s = (v: unknown) => (v as string | null) ?? '';

export function documentOut(d: Row): ApplicationDocument {
  return { id: String(d.id), kind: d.kind as ApplicationDocument['kind'], name: String(d.name), mime: String(d.mime), size: Number(d.size), createdAtIso: iso(d.created_at)! };
}

export function applicationOut(a: Row, documents: Row[], events: Row[]): OrgApplication {
  return {
    id: String(a.id), reference: String(a.reference), status: a.status as ApplicationStatus, version: Number(a.version),
    currentAccountType: (a.current_account_type as string | null) ?? null,
    fullName: s(a.full_name), phone: s(a.phone), jobTitle: s(a.job_title), category: s(a.category), institutionCategory: s(a.institution_category),
    legalName: s(a.legal_name), country: s(a.country), region: s(a.region), city: s(a.city), website: s(a.website), email: s(a.email),
    registrationScheme: s(a.registration_scheme), registrationNumber: s(a.registration_number), description: s(a.description), reason: s(a.reason),
    authorityEvidence: s(a.authority_evidence), additionalInfo: s(a.additional_info),
    feedback: (a.admin_feedback as string | null) ?? null, orgId: (a.org_id as string | null) ?? null,
    submittedAtIso: iso(a.submitted_at), decidedAtIso: iso(a.decided_at), createdAtIso: iso(a.created_at)!, updatedAtIso: iso(a.updated_at)!,
    documents: documents.filter((d) => d.application_id === a.id).map(documentOut),
    history: events.filter((e) => e.application_id === a.id).map((e) => ({ status: e.status as ApplicationStatus, message: (e.message as string | null) ?? null, atIso: iso(e.created_at)! })),
  };
}

async function eligibility(uid: string): Promise<{ user: Row; already: boolean; nextAllowedAtIso: string | null }> {
  const [[user], [last], settings] = await Promise.all([
    db()`SELECT id, email, display_name, first_name, last_name, phone, country, region, account_type, role FROM app_users WHERE id = ${uid}`,
    db()`SELECT decided_at FROM organization_applications WHERE user_id = ${uid} AND status = 'rejected' ORDER BY decided_at DESC LIMIT 1`,
    getSettings(),
  ]);
  if (!user) throw new ApplicationError('Account not found. Reload and try again.', 404);
  // 0 days means at once, whatever the database and Worker clocks say.
  const next = last && settings.org_application_wait_days ? new Date(last.decided_at as string).getTime() + settings.org_application_wait_days * 86_400_000 : 0;
  return { user, already: user.role === 'business', nextAllowedAtIso: next > Date.now() ? new Date(next).toISOString() : null };
}

export async function myApplications(uid: string): Promise<MyApplications> {
  const sql = db();
  const { user, already, nextAllowedAtIso } = await eligibility(uid);
  const rows = await sql`SELECT * FROM organization_applications WHERE user_id = ${uid} ORDER BY created_at DESC LIMIT 10`;
  const ids = rows.map((r) => String(r.id));
  const [docs, events] = ids.length
    ? await Promise.all([
        sql`SELECT * FROM organization_application_documents WHERE application_id = ANY(${ids}) ORDER BY created_at`,
        sql`SELECT * FROM organization_application_events WHERE application_id = ANY(${ids}) ORDER BY id`,
      ])
    : [[], []];
  return {
    applications: rows.map((r) => applicationOut(r, docs, events)),
    canApply: !already && !nextAllowedAtIso,
    nextAllowedAtIso,
    prefill: {
      fullName: [user.first_name, user.last_name].filter(Boolean).join(' ') || s(user.display_name),
      email: s(user.email), phone: s(user.phone), accountType: (user.account_type as string | null) ?? null, country: s(user.country) || 'NG', region: s(user.region),
    },
  };
}

// ─── Applicant actions ──────────────────────────────────────────────────────

/** The person's open application that can be edited; starts a draft when there is none. */
export async function editableApplication(uid: string): Promise<{ id: string; status: ApplicationStatus; reference: string }> {
  const sql = db();
  const find = async () =>
    (await sql`SELECT id, status, reference FROM organization_applications WHERE user_id = ${uid}
      AND status IN ('draft', 'pending_review', 'under_review', 'more_info_required')`)[0];
  let open = await find();
  if (!open || open.status === 'draft') {
    const { user, already, nextAllowedAtIso } = await eligibility(uid);
    if (already) throw new ApplicationError('This account is already an organisation account.', 409, undefined, 'already_organization');
    if (nextAllowedAtIso) throw new ApplicationError(`You can send a new application after ${nextAllowedAtIso.slice(0, 10)}.`, 403, undefined, 'wait');
    if (!open) {
      await sql`INSERT INTO organization_applications (id, reference, user_id, current_account_type)
        VALUES (${`oap_${hex(10)}`}, ${reference()}, ${uid}, ${user.account_type ?? null}) ON CONFLICT DO NOTHING`;
      open = await find();
    }
  }
  if (!open) throw new ApplicationError('Your application could not be opened. Try again.', 409);
  if (open.status !== 'draft' && open.status !== 'more_info_required') {
    throw new ApplicationError('Your application is already being reviewed.', 409, undefined, 'application_pending');
  }
  return { id: String(open.id), status: open.status as ApplicationStatus, reference: String(open.reference) };
}

export async function saveDraft(uid: string, raw: unknown): Promise<void> {
  const app = await editableApplication(uid);
  const f = cleanDraft(raw);
  await db()`UPDATE organization_applications SET
      full_name = COALESCE(${f.fullName}, full_name), phone = COALESCE(${f.phone}, phone), job_title = COALESCE(${f.jobTitle}, job_title),
      category = COALESCE(${f.category}, category), institution_category = ${f.institutionCategory}, legal_name = COALESCE(${f.legalName}, legal_name),
      country = COALESCE(${f.country}, country), region = ${f.region}, city = ${f.city}, website = ${f.website}, email = COALESCE(${f.email}, email),
      registration_scheme = ${f.registrationScheme}, registration_number = ${f.registrationNumber}, description = ${f.description}, reason = ${f.reason},
      authority_evidence = ${f.authorityEvidence}, additional_info = ${f.additionalInfo}, version = version + 1, updated_at = now()
    WHERE id = ${app.id} AND status IN ('draft', 'more_info_required')`;
}

export async function submitApplication(uid: string, raw: unknown): Promise<{ id: string; reference: string; legalName: string }> {
  const sql = db();
  const app = await editableApplication(uid);
  const [[{ docs }], [{ sent }]] = await Promise.all([
    sql`SELECT count(*)::int AS docs FROM organization_application_documents WHERE application_id = ${app.id}`,
    sql`SELECT count(*)::int AS sent FROM organization_application_events WHERE actor_id = ${uid} AND status = 'pending_review' AND created_at > now() - interval '24 hours'`,
  ]);
  if (sent >= SUBMISSIONS_PER_DAY) throw new ApplicationError('You have submitted several times today. Try again tomorrow.', 429);
  const f = cleanSubmission(raw, docs);
  const done = await sql`
    WITH a AS (
      UPDATE organization_applications SET status = 'pending_review', full_name = ${f.fullName}, phone = ${f.phone}, job_title = ${f.jobTitle},
        category = ${f.category}, institution_category = ${f.institutionCategory}, legal_name = ${f.legalName}, country = ${f.country}, region = ${f.region},
        city = ${f.city}, website = ${f.website}, email = ${f.email}, registration_scheme = ${f.registrationScheme}, registration_number = ${f.registrationNumber},
        description = ${f.description}, reason = ${f.reason}, authority_evidence = ${f.authorityEvidence}, additional_info = ${f.additionalInfo},
        submitted_at = COALESCE(submitted_at, now()), version = version + 1, updated_at = now()
      WHERE id = ${app.id} AND status IN ('draft', 'more_info_required') RETURNING id)
    INSERT INTO organization_application_events (application_id, status, by_admin, actor_id) SELECT id, 'pending_review', false, ${uid} FROM a RETURNING id`;
  if (!done.length) throw new ApplicationError('Your application was already submitted.', 409, undefined, 'application_pending');
  return { id: app.id, reference: app.reference, legalName: f.legalName! };
}

export async function withdrawApplication(uid: string): Promise<{ id: string; reference: string }> {
  const [row] = await db()`
    WITH a AS (
      UPDATE organization_applications SET status = 'withdrawn', version = version + 1, updated_at = now()
      WHERE user_id = ${uid} AND status IN ('draft', 'pending_review', 'under_review', 'more_info_required') RETURNING id, reference),
    e AS (INSERT INTO organization_application_events (application_id, status, by_admin, actor_id) SELECT id, 'withdrawn', false, ${uid} FROM a)
    SELECT id, reference FROM a`;
  if (!row) throw new ApplicationError('There is no open application to withdraw.', 409);
  return { id: String(row.id), reference: String(row.reference) };
}

export const isDocumentKind = (v: unknown): v is ApplicationDocument['kind'] => values(DOCUMENT_KINDS).includes(v as never);

/** Records an uploaded file, unless the application closed or is full meanwhile. */
export async function addDocument(applicationId: string, d: { id: string; kind: string; name: string; mime: string; size: number; sha256: string; key: string }): Promise<ApplicationDocument | null> {
  const [row] = await db()`
    INSERT INTO organization_application_documents (id, application_id, kind, name, mime, size, sha256, storage_key)
    SELECT ${d.id}, a.id, ${d.kind}, ${d.name}, ${d.mime}, ${d.size}, ${d.sha256}, ${d.key} FROM organization_applications a
    WHERE a.id = ${applicationId} AND a.status IN ('draft', 'more_info_required')
      AND (SELECT count(*) FROM organization_application_documents x WHERE x.application_id = a.id) < ${MAX_DOCUMENTS}
    RETURNING *`;
  return row ? documentOut(row) : null;
}

// ─── Decisions ──────────────────────────────────────────────────────────────

export const DECISIONS = {
  start_review: { to: 'under_review', from: ['pending_review'], message: false },
  request_info: { to: 'more_info_required', from: ['pending_review', 'under_review'], message: true },
  reject: { to: 'rejected', from: ['pending_review', 'under_review', 'more_info_required'], message: true },
  approve: { to: 'approved', from: ['pending_review', 'under_review'], message: false },
} as const satisfies Record<string, { to: ApplicationStatus; from: ApplicationStatus[]; message: boolean }>;
export type Decision = keyof typeof DECISIONS;
export const isDecision = (v: unknown): v is Decision => typeof v === 'string' && Object.hasOwn(DECISIONS, v);

/**
 * Applies a decision to exactly the version the reviewer read. Returns false
 * when the application changed meanwhile. Approval is one transaction: either
 * the account, organisation, owner role and status all change, or none do.
 */
/** An approval must not quietly pass over an organisation ChekueIT has turned down or stopped. */
const CLOSED = ['rejected', 'suspended', 'revoked'];
export async function decide(app: Row, decision: Decision, reviewerId: string, message: string | null, verified: boolean): Promise<{ ok: boolean; orgId: string | null }> {
  const sql = db();
  const { to } = DECISIONS[decision];
  const id = String(app.id);
  const version = Number(app.version);
  const uid = String(app.user_id);
  let orgId: string | null = null;
  let existing = false;
  if (decision === 'approve') {
    // An organisation of the same name this person already registered is reused, not duplicated.
    const [own] = await sql`SELECT id, verification_status FROM organizations WHERE owner_id = ${uid} AND lower(name) = lower(${app.legal_name})
      AND account_category = ${isInstitutionCategory(String(app.category)) ? 'institution' : 'business'} ORDER BY created_at LIMIT 1`;
    if (own && CLOSED.includes(String(own.verification_status))) {
      throw new ApplicationError(`This applicant already has an organisation with this name, and it is ${own.verification_status}. Decide about that organisation first, under Organisations.`, 409, undefined, 'organisation_closed');
    }
    existing = !!own;
    orgId = own ? String(own.id) : `org_${hex(8)}`;
  }
  const change = sql`
    WITH a AS (
      UPDATE organization_applications SET status = ${to}, admin_feedback = ${message}, reviewed_by = ${reviewerId}, org_id = ${orgId},
        decided_at = CASE WHEN ${to === 'approved' || to === 'rejected'} THEN now() END, version = version + 1, updated_at = now()
      WHERE id = ${id} AND version = ${version} AND status = ${app.status} RETURNING id)
    INSERT INTO organization_application_events (application_id, status, by_admin, actor_id, message) SELECT id, ${to}, true, ${reviewerId}, ${message}::text FROM a RETURNING id`;
  if (decision !== 'approve') return { ok: (await change).length > 0, orgId: null };

  const institution = isInstitutionCategory(String(app.category));
  const accountCategory = institution ? 'institution' : 'business';
  const sector = institution
    ? INSTITUTION_CATEGORIES.find((c) => c.value === app.institution_category)?.label ?? 'Institution'
    : APPLICATION_CATEGORIES.find((c) => c.value === app.category)!.label;
  const orgType = institution ? ORG_TYPE_FOR_INSTITUTION[String(app.institution_category)] ?? 'other' : app.category === 'business' ? 'business' : 'other';
  const domain = app.website ? new URL(String(app.website)).hostname.toLowerCase().replace(/^www\./, '') : null;
  const verification = verified ? 'verified' : 'pending';
  // Every statement below does nothing unless this approval is the one that went through.
  const [applied] = await sql.transaction([
    change,
    ...(existing
      ? [sql`UPDATE organizations SET verification_status = 'verified', reviewed_by = ${reviewerId}, reviewed_at = now(), review_reason = 'Approved with the account request'
          WHERE id = ${orgId} AND ${verified} AND verification_status IN ('pending', 'under_review', 'info_requested')
            AND EXISTS (SELECT 1 FROM organization_applications a WHERE a.id = ${id} AND a.org_id = ${orgId} AND a.version = ${version + 1})`]
      : [sql`INSERT INTO organizations (id, name, display_name, official_domain, sector, owner_id, org_type, website, contact_email, account_category,
            country, region, registration_scheme, registration_number, verification_status, reviewed_by, reviewed_at)
          SELECT ${orgId}, a.legal_name, a.legal_name, ${domain}, ${sector}, a.user_id, ${orgType}, a.website, a.email, ${accountCategory},
            a.country, a.region, a.registration_scheme, a.registration_number, ${verification}, ${verified ? reviewerId : null}, CASE WHEN ${verified} THEN now() END
          FROM organization_applications a WHERE a.id = ${id} AND a.org_id = ${orgId}`]),
    sql`INSERT INTO organization_members (org_id, user_id, email, member_role)
      SELECT a.org_id, u.id, u.email, 'owner' FROM organization_applications a JOIN app_users u ON u.id = a.user_id WHERE a.id = ${id} AND a.org_id = ${orgId}
      ON CONFLICT (org_id, user_id) DO UPDATE SET member_role = 'owner'`,
    sql`INSERT INTO organization_representatives (org_id, user_id, full_name, job_title, email, phone)
      SELECT a.org_id, a.user_id, a.full_name, a.job_title, a.email, a.phone FROM organization_applications a WHERE a.id = ${id} AND a.org_id = ${orgId}
      ON CONFLICT (org_id) DO UPDATE SET full_name = EXCLUDED.full_name, job_title = EXCLUDED.job_title, email = EXCLUDED.email, phone = EXCLUDED.phone, updated_at = now()`,
    sql`INSERT INTO institution_profiles (org_id, category)
      SELECT a.org_id, a.institution_category FROM organization_applications a WHERE a.id = ${id} AND a.org_id = ${orgId} AND ${institution}
      ON CONFLICT (org_id) DO NOTHING`,
    sql`UPDATE app_users u SET role = CASE WHEN u.role = 'admin' THEN u.role ELSE 'business' END, account_type = ${accountCategory}, org_id = a.org_id, updated_at = now()
      FROM organization_applications a WHERE a.id = ${id} AND a.org_id = ${orgId} AND u.id = a.user_id`,
  ]);
  return { ok: applied.length > 0, orgId };
}

// ─── Telling the applicant ──────────────────────────────────────────────────

const NEWS: Record<ApplicationEmailEvent, { title: string; body: (org: string, message: string | null) => string; page: string }> = {
  received: { title: 'We received your organisation application', body: (o) => `Your application for ${o} is waiting for review.`, page: 'settings' },
  under_review: { title: 'Your organisation application is under review', body: (o) => `Our team is checking the information for ${o}.`, page: 'settings' },
  more_info_required: { title: 'Your organisation application needs more information', body: (o, m) => `${o}: ${m}`, page: 'settings' },
  approved: { title: 'Your organisation account is approved', body: (o) => `${o} is ready. Open your organisation workspace to start.`, page: 'organization' },
  rejected: { title: 'Your organisation application was not approved', body: (o, m) => `${o}: ${m}`, page: 'settings' },
};

/** Bell notification and email. Failures are logged and never undo the decision. */
export async function tellApplicant(i: { uid: string; to: string; name: string; event: ApplicationEmailEvent; reference: string; legalName: string; message: string | null; version: number; appUrl: string }): Promise<void> {
  const n = NEWS[i.event];
  const key = `org_application:${i.reference}:${i.event}:${i.version}`;
  await notifyUser(i.uid, { kind: 'organization', title: n.title, body: n.body(i.legalName, i.message), page: n.page, dedupeKey: key });
  try {
    const mail = organizationApplicationEmail({ event: i.event, name: i.name, reference: i.reference, organizationName: i.legalName, message: i.message, appUrl: i.appUrl });
    const r = await sendEmail({ dedupeKey: key, kind: `org_application_${i.event}`, userId: i.uid, to: i.to, ...mail });
    if (r.status !== 'sent' && r.status !== 'duplicate') console.warn(`[email] organisation application ${r.status}: ${r.reason}`);
  } catch (err) {
    console.error('[email] organisation application failed:', err);
  }
}

/** Organisation account types this person may set up again themselves: only ones they were already given. */
export async function heldOrgTypes(uid: string): Promise<Array<'business' | 'institution'>> {
  const rows = await db()`SELECT DISTINCT o.account_category FROM organizations o JOIN app_users u ON u.id = o.owner_id
    WHERE o.owner_id = ${uid} AND (u.role IN ('business', 'admin') OR o.verification_status = 'verified')`;
  return rows.map((r) => (r.account_category === 'institution' ? 'institution' : 'business'));
}
