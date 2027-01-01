/**
 * Complaints: one ticket from the first message to closing.
 *
 * Support owns the conversation with the customer; the Super admin acts as the
 * developer and owns the technical side. Those are different tables, and the functions that serve the customer
 * (myComplaints, myComplaint) never read notes or escalations. Every change
 * writes its history row in the same statement, so neither exists alone.
 */
import crypto from 'node:crypto';
import {
  COMPLAINT_CATEGORIES, COMPLAINT_FEATURES, COMPLAINT_STATUS, DEV_PROGRESS, DEV_STATUS, MAX_FILES, PRIORITIES, SEVERITIES, USER_PRIORITIES,
  type ComplaintCategory, type ComplaintFile, type ComplaintPriority, type ComplaintStatus, type DevStatus, type DevTicket, type DevTicketRow, type Escalation,
  type MyComplaint, type MyComplaintRow, type Severity, type StaffComplaint, type StaffComplaintRow, type StaffEvent, type StaffFile, type StaffNote, type StaffPerson,
} from '../shared/complaints.ts';
import { values } from '../shared/onboarding.ts';
import { SITE_URL } from '../shared/site.ts';
import { db } from './db.ts';
import { sendEmail } from './email.ts';
import { complaintEmail, complaintStaffEmail, type ComplaintEmailEvent } from './emailTemplates.ts';
import { notifyUser } from './notifications.ts';
import { ADMIN_ROLES, complaintScope, hasPermission, type AdminRole, type Permission } from './rbac.ts';
import { getSettings } from './settings.ts';

type Row = Record<string, unknown>;
const hex = (n: number) => crypto.randomBytes(n).toString('hex');
const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim().slice(0, max) : '');
export const COMPLAINT_ID = /^cmp_[a-f0-9]{20}$/;
export const ESCALATION_ID = /^esc_[a-f0-9]{20}$/;
export const FILE_ID = /^cma_[a-f0-9]{20}$/;
const COMPLAINTS_PER_DAY = 10;
const MESSAGES_PER_HOUR = 40;
const ATTENTION_HOURS = 24;
const OPEN: ComplaintStatus[] = ['submitted', 'under_review', 'awaiting_user', 'escalated', 'in_development', 'awaiting_verification', 'reopened'];

export class ComplaintError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409 | 429 = 400, readonly field?: string, readonly code?: string) {
    super(message);
  }
}
const changed = () => new ComplaintError('This complaint changed since you opened it. Reload and read it again.', 409, undefined, 'changed');

/** Who is acting on the staff side. */
export interface Staff { uid: string; role: AdminRole }

function pick<T extends string>(v: unknown, list: readonly T[], field: string, what: string): T {
  if (typeof v === 'string' && (list as readonly string[]).includes(v)) return v as T;
  throw new ComplaintError(`Choose ${what}.`, 400, field);
}
function need(v: unknown, min: number, max: number, field: string, what: string): string {
  const s = text(v, max + 1);
  if (s.length < min) throw new ComplaintError(`${what} needs at least ${min} characters.`, 400, field);
  if (s.length > max) throw new ComplaintError(`${what} can be at most ${max} characters.`, 400, field);
  return s;
}

// ─── One change to a complaint ──────────────────────────────────────────────

interface Change {
  id: string;
  actor: string | null;
  role: AdminRole | 'CUSTOMER' | 'SYSTEM';
  /** Only while the complaint has one of these statuses. */
  from: ComplaintStatus[];
  /** null keeps the status, except that a reply moves "submitted" and "awaiting user" on by itself. */
  to: ComplaintStatus | null;
  message?: string | null;
  /** Refuse while a developer still has it. */
  noOpenEscalation?: boolean;
  /** Take it when nobody has. */
  claim?: boolean;
}

/** Status, message, dates and history in one statement. null when the complaint was not in an allowed state. */
async function change(i: Change): Promise<{ was: ComplaintStatus; now: ComplaintStatus; key: string } | null> {
  const customer = i.role === 'CUSTOMER';
  const staff = !customer && i.role !== 'SYSTEM';
  const message = i.message || null;
  const [r] = await db()`
    WITH old AS (
      SELECT x.id, x.status, x.assigned_to,
        (SELECT CASE WHEN e.status = 'received' THEN 'escalated' ELSE 'in_development' END FROM complaint_escalations e WHERE e.complaint_id = x.id AND e.status <> 'returned') AS escalated
      FROM complaints x WHERE x.id = ${i.id} FOR UPDATE),
    plan AS (
      SELECT id, status AS was, assigned_to, CASE
          WHEN ${i.to}::text IS NOT NULL THEN ${i.to}::text
          WHEN ${customer} AND status = 'awaiting_user' THEN COALESCE(escalated, 'under_review')
          WHEN ${staff} AND status = 'submitted' THEN 'under_review'
          ELSE status END AS next
      FROM old WHERE status = ANY(${i.from}::text[]) AND (NOT ${i.noOpenEscalation === true} OR escalated IS NULL)),
    c AS (
      UPDATE complaints x SET status = p.next, updated_at = now(),
        assigned_to = CASE WHEN ${i.claim === true} THEN COALESCE(x.assigned_to, ${i.actor}::text) ELSE x.assigned_to END,
        last_user_at = CASE WHEN ${customer} THEN now() ELSE x.last_user_at END,
        last_staff_at = CASE WHEN ${staff} THEN now() ELSE x.last_staff_at END,
        user_seen_at = CASE WHEN ${customer} THEN now() ELSE x.user_seen_at END,
        acknowledged_at = CASE WHEN ${staff} THEN COALESCE(x.acknowledged_at, now()) ELSE x.acknowledged_at END,
        resolved_at = CASE WHEN p.next = 'resolved' AND p.was <> 'resolved' THEN now() WHEN p.next = 'reopened' THEN NULL ELSE x.resolved_at END,
        closed_at = CASE WHEN p.next = 'closed' THEN now() WHEN p.next = 'reopened' THEN NULL ELSE x.closed_at END,
        reopen_count = x.reopen_count + CASE WHEN p.next = 'reopened' AND p.was <> 'reopened' THEN 1 ELSE 0 END
      FROM plan p WHERE x.id = p.id RETURNING x.id, p.was, x.status AS now, p.assigned_to IS NULL AND x.assigned_to IS NOT NULL AS claimed),
    m AS (
      INSERT INTO complaint_messages (complaint_id, actor_id, from_staff, body) SELECT id, ${i.actor}, ${staff}::boolean, ${message}::text FROM c WHERE ${message}::text IS NOT NULL RETURNING id),
    e AS (
      INSERT INTO complaint_events (complaint_id, actor_id, actor_role, type, details, is_public)
      SELECT id, ${i.actor}, ${i.role}, 'assigned', jsonb_build_object('to', ${i.actor}::text), false FROM c WHERE claimed
      UNION ALL SELECT m2.complaint_id, ${i.actor}, ${i.role}, ${customer ? 'customer_reply' : 'support_message'}, '{}'::jsonb, false FROM (SELECT c.id AS complaint_id FROM c, m) m2
      UNION ALL SELECT id, ${i.actor}, ${i.role}, 'status_changed', jsonb_build_object('from', was, 'to', now), true FROM c WHERE was <> now
      RETURNING id)
    SELECT c.was, c.now, (SELECT max(id) FROM e)::text AS key FROM c`;
  return r ? { was: r.was as ComplaintStatus, now: r.now as ComplaintStatus, key: String(r.key ?? Date.now()) } : null;
}

// ─── Telling people ─────────────────────────────────────────────────────────

/** Emails that are still being sent. The routes hand these to waitUntil. */
export type Later = (work: Promise<unknown>) => void;

const CUSTOMER_NEWS: Record<ComplaintEmailEvent, string> = {
  received: 'We received your complaint',
  under_review: 'We are looking into your complaint',
  message: 'Support replied to your complaint',
  needs_reply: 'Support needs more information from you',
  resolved: 'Your complaint was marked as resolved',
  closed: 'Your complaint was closed',
};

async function head(id: string): Promise<Row> {
  const [c] = await db()`SELECT c.id, c.reference, c.subject, c.category, c.status, c.user_id, c.assigned_to, u.email, u.first_name, u.display_name FROM complaints c JOIN app_users u ON u.id = c.user_id WHERE c.id = ${id}`;
  if (!c) throw new ComplaintError('Complaint not found.', 404);
  return c;
}

async function tellCustomer(id: string, news: ComplaintEmailEvent | 'status', key: string, later: Later): Promise<void> {
  const c = await head(id);
  const dedupeKey = `complaint:${id}:${key}:${c.user_id}`;
  await notifyUser(String(c.user_id), {
    kind: 'support', page: `support/${id}`, dedupeKey,
    title: news === 'status' ? 'Your complaint was updated' : CUSTOMER_NEWS[news],
    body: news === 'status' ? `${c.reference}: ${COMPLAINT_STATUS[c.status as ComplaintStatus].customer}` : `${c.reference}: ${c.subject}`,
  });
  if (news === 'status') return; // steps on our side are in the bell, not in the inbox
  // Several replies within ten minutes make one email.
  const emailKey = news === 'message' ? `complaint:${id}:message:${Math.floor(Date.now() / 600_000)}` : dedupeKey;
  const mail = complaintEmail({ event: news, name: String(c.first_name || c.display_name || ''), reference: String(c.reference), subject: String(c.subject), complaintId: id, appUrl: SITE_URL });
  later(sendEmail({ dedupeKey: emailKey, kind: `complaint_${news}`, userId: String(c.user_id), to: String(c.email), ...mail }).catch((err) => console.error('[complaints] email failed:', err)));
}

const rolesWith = (p: Permission) => ADMIN_ROLES.filter((r) => hasPermission(r, p));

/** The assigned person, or the team; the Super admins when that team is still empty. */
async function recipients(team: AdminRole[], assignee: unknown, permission: Permission): Promise<Row[]> {
  const people = await db()`SELECT u.id, u.email, r.role FROM admin_roles r JOIN app_users u ON u.id = r.user_id WHERE u.status <> 'suspended'`;
  const mine = people.filter((p) => p.id === assignee && hasPermission(p.role as AdminRole, permission));
  if (mine.length) return mine;
  const members = people.filter((p) => team.includes(p.role as AdminRole));
  return members.length ? members : people.filter((p) => p.role === 'SUPER_ADMIN');
}

interface StaffNews { title: string; body: string; page: string; key: string; email?: boolean; not?: string | null }
async function tell(people: Row[], n: StaffNews, later: Later): Promise<void> {
  await Promise.all(people.filter((p) => p.id !== n.not).map(async (p) => {
    const dedupeKey = `complaint:${n.key}:${p.id}`;
    await notifyUser(String(p.id), { kind: 'support', title: n.title, body: n.body, page: n.page, dedupeKey });
    if (!n.email) return;
    const mail = complaintStaffEmail({ title: n.title, body: n.body, page: n.page, appUrl: SITE_URL });
    later(sendEmail({ dedupeKey, kind: 'complaint_staff', userId: String(p.id), to: String(p.email), ...mail }).catch((err) => console.error('[complaints] email failed:', err)));
  }));
}

const categoryLabel = (v: unknown) => COMPLAINT_CATEGORIES.find((c) => c.value === v)?.label ?? String(v);

/**
 * Support admins and admins, or only the person it is assigned to unless `everyone`.
 * Names the ticket and its category, never the customer or their words.
 */
async function tellSupport(id: string, title: string, key: string, later: Later, o: { email?: boolean; not?: string | null; specialists?: boolean; everyone?: boolean } = {}): Promise<void> {
  const c = await head(id);
  const specialist: AdminRole[] = !o.specialists ? [] : c.category === 'payment' ? ['BILLING_ADMIN'] : c.category === 'security_privacy' ? ['SECURITY_ADMIN'] : [];
  const support = await recipients(['SUPPORT_ADMIN', 'ADMIN'], o.everyone ? null : c.assigned_to, 'complaints.manage');
  const extra = specialist.length ? (await recipients(specialist, null, 'complaints.read')).filter((p) => specialist.includes(p.role as AdminRole)) : [];
  await tell([...support, ...extra], { title, body: `${c.reference}: ${categoryLabel(c.category)}`, page: `admin/complaints/${id}`, key: `${id}:${key}`, ...o }, later);
}

async function tellDevelopers(escalationId: string, title: string, key: string, later: Later, o: { email?: boolean; not?: string | null } = {}): Promise<void> {
  const [e] = await db()`SELECT e.summary, e.assigned_to, c.reference FROM complaint_escalations e JOIN complaints c ON c.id = e.complaint_id WHERE e.id = ${escalationId}`;
  if (!e) return;
  const people = await recipients(['SUPER_ADMIN'], e.assigned_to, 'complaints.develop');
  await tell(people, { title, body: `${e.reference}: ${e.summary}`, page: `admin/developer/${escalationId}`, key: `${escalationId}:${key}`, ...o }, later);
}

// ─── The customer's side ────────────────────────────────────────────────────

function reference(): string {
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no look-alikes
  return `CMP-${[...crypto.randomBytes(8)].map((b) => letters[b % letters.length]).join('')}`;
}

export async function submitComplaint(uid: string, raw: Row, device: string | null, later: Later): Promise<string> {
  const category = pick(raw.category, values(COMPLAINT_CATEGORIES) as ComplaintCategory[], 'category', 'what this is about');
  const feature = pick(raw.feature, values(COMPLAINT_FEATURES) as string[], 'feature', 'the part of ChekueIT it is about');
  const priority = pick(raw.priority ?? 'normal', values(USER_PRIORITIES) as ComplaintPriority[], 'priority', 'how much it affects you');
  const subject = need(raw.subject, 3, 140, 'subject', 'The subject');
  const description = need(raw.description, 10, 4000, 'description', 'The description');
  const id = `cmp_${hex(10)}`;
  const sql = db();
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM complaints WHERE user_id = ${uid} AND created_at > now() - interval '24 hours'`;
  if (n >= COMPLAINTS_PER_DAY) throw new ComplaintError('You have sent many complaints today. Add to one you already sent, or try again tomorrow.', 429);
  await sql.transaction([
    sql`INSERT INTO complaints (id, reference, user_id, category, feature, subject, description, device, priority)
      VALUES (${id}, ${reference()}, ${uid}, ${category}, ${feature}, ${subject}, ${description}, ${device?.slice(0, 400) || null}, ${priority})`,
    sql`INSERT INTO complaint_events (complaint_id, actor_id, actor_role, type, details, is_public)
      VALUES (${id}, ${uid}, 'CUSTOMER', 'submitted', ${JSON.stringify({ to: 'submitted', category, priority })}::jsonb, true)`,
  ]);
  await Promise.all([tellCustomer(id, 'received', 'received', later), tellSupport(id, 'New complaint', 'new', later, { email: true, specialists: true, not: uid })]);
  return id;
}

const rowOut = (c: Row): MyComplaintRow => ({
  id: String(c.id), reference: String(c.reference), subject: String(c.subject), category: c.category as ComplaintCategory, status: c.status as ComplaintStatus,
  unread: c.unread === true, createdAtIso: iso(c.created_at)!, updatedAtIso: iso(c.updated_at)!,
});
const fileOut = (f: Row): ComplaintFile => ({ id: String(f.id), name: String(f.name), mime: String(f.mime), size: Number(f.size), fromStaff: f.from_staff === true, createdAtIso: iso(f.created_at)! });

export async function myComplaints(uid: string): Promise<MyComplaintRow[]> {
  const rows = await db()`SELECT id, reference, subject, category, status, created_at, updated_at, COALESCE(last_staff_at > user_seen_at, false) AS unread
    FROM complaints WHERE user_id = ${uid} ORDER BY (status NOT IN ('resolved', 'closed')) DESC, updated_at DESC LIMIT 100`;
  return rows.map(rowOut);
}

export async function myComplaint(uid: string, id: string): Promise<MyComplaint> {
  const sql = db();
  const [[c], messages, files, events, settings] = await Promise.all([
    sql`SELECT id, reference, subject, category, feature, description, priority, status, created_at, updated_at, resolved_at, closed_at, COALESCE(last_staff_at > user_seen_at, false) AS unread
      FROM complaints WHERE id = ${id} AND user_id = ${uid}`,
    sql`SELECT m.id, m.from_staff, m.body, m.created_at FROM complaint_messages m JOIN complaints c ON c.id = m.complaint_id WHERE c.id = ${id} AND c.user_id = ${uid} ORDER BY m.id`,
    sql`SELECT f.id, f.name, f.mime, f.size, f.from_staff, f.created_at FROM complaint_attachments f JOIN complaints c ON c.id = f.complaint_id
      WHERE c.id = ${id} AND c.user_id = ${uid} AND f.customer_can_see ORDER BY f.created_at`,
    sql`SELECT e.details->>'to' AS status, e.created_at FROM complaint_events e JOIN complaints c ON c.id = e.complaint_id WHERE c.id = ${id} AND c.user_id = ${uid} AND e.is_public ORDER BY e.id`,
    getSettings(),
  ]);
  if (!c) throw new ComplaintError('Complaint not found.', 404);
  if (c.unread) await sql`UPDATE complaints SET user_seen_at = now() WHERE id = ${id}`;
  const status = c.status as ComplaintStatus;
  const auto = settings.complaint_auto_close_days;
  return {
    ...rowOut(c), feature: String(c.feature), description: String(c.description), priority: c.priority as ComplaintPriority,
    messages: messages.map((m) => ({ id: String(m.id), fromSupport: m.from_staff === true, body: String(m.body), createdAtIso: iso(m.created_at)! })),
    files: files.map(fileOut),
    history: events.map((e) => ({ status: e.status as ComplaintStatus, atIso: iso(e.created_at)! })),
    canReply: OPEN.includes(status),
    canConfirm: status === 'resolved',
    canReopen: status === 'resolved' || (status === 'closed' && Date.now() - new Date(c.closed_at as string).getTime() < settings.complaint_reopen_days * 86_400_000),
    closesAtIso: status === 'resolved' && auto ? new Date(new Date(c.resolved_at as string).getTime() + auto * 86_400_000).toISOString() : null,
  };
}

/** 404 for someone else's complaint, so its existence is not confirmed either. */
export async function requireOwn(uid: string, id: string): Promise<ComplaintStatus> {
  const [c] = COMPLAINT_ID.test(id) ? await db()`SELECT status FROM complaints WHERE id = ${id} AND user_id = ${uid}` : [];
  if (!c) throw new ComplaintError('Complaint not found.', 404);
  return c.status as ComplaintStatus;
}

export async function customerReply(uid: string, id: string, raw: unknown, later: Later): Promise<void> {
  await requireOwn(uid, id);
  const message = need(raw, 1, 4000, 'message', 'Your message');
  const [{ n }] = await db()`SELECT count(*)::int AS n FROM complaint_messages WHERE actor_id = ${uid} AND NOT from_staff AND created_at > now() - interval '1 hour'`;
  if (n >= MESSAGES_PER_HOUR) throw new ComplaintError('You have sent many messages in the last hour. Try again later.', 429);
  const done = await change({ id, actor: uid, role: 'CUSTOMER', from: OPEN, to: null, message });
  if (!done) throw new ComplaintError('This complaint is no longer open. Reopen it to write to support.', 409, undefined, 'changed');
  await tellSupport(id, 'New reply to a complaint', done.key, later, { not: uid });
}

export async function confirmResolved(uid: string, id: string, later: Later): Promise<void> {
  await requireOwn(uid, id);
  const done = await change({ id, actor: uid, role: 'CUSTOMER', from: ['resolved'], to: 'closed' });
  if (!done) throw new ComplaintError('Only a resolved complaint can be confirmed.', 409, undefined, 'changed');
  await tellSupport(id, 'Customer confirmed the solution', done.key, later, { not: uid });
}

export async function customerReopen(uid: string, id: string, raw: unknown, later: Later): Promise<void> {
  const mine = await myComplaint(uid, id);
  if (!mine.canReopen) throw new ComplaintError(mine.status === 'closed' ? 'This complaint was closed too long ago to reopen. Please send a new one.' : 'This complaint is still open.', 409);
  const message = need(raw, 5, 4000, 'message', 'Your message');
  const done = await change({ id, actor: uid, role: 'CUSTOMER', from: ['resolved', 'closed'], to: 'reopened', message });
  if (!done) throw changed();
  await tellSupport(id, 'Complaint reopened', done.key, later, { email: true, not: uid });
}

// ─── Files ──────────────────────────────────────────────────────────────────

export interface NewFile { id: string; key: string; name: string; mime: string; size: number; sha256: string }

/** false when the complaint is closed or already holds as many files from this side as allowed. */
export async function addFile(id: string, f: NewFile, by: { uid: string; role: AdminRole | 'CUSTOMER'; customerCanSee: boolean }): Promise<boolean> {
  const staff = by.role !== 'CUSTOMER';
  const rows = await db()`
    WITH f AS (
      INSERT INTO complaint_attachments (id, complaint_id, actor_id, customer_can_see, from_staff, name, mime, size, sha256, storage_key)
      SELECT ${f.id}, c.id, ${by.uid}, ${by.customerCanSee}::boolean, ${staff}::boolean, ${f.name}, ${f.mime}, ${f.size}::int, ${f.sha256}, ${f.key} FROM complaints c
      WHERE c.id = ${id} AND c.status <> 'closed' AND (SELECT count(*) FROM complaint_attachments x WHERE x.complaint_id = c.id AND x.from_staff = ${staff}) < ${MAX_FILES}
      RETURNING complaint_id),
    u AS (UPDATE complaints SET updated_at = now(), last_user_at = CASE WHEN ${staff} THEN last_user_at ELSE now() END,
        last_staff_at = CASE WHEN ${staff && by.customerCanSee} THEN now() ELSE last_staff_at END WHERE id IN (SELECT complaint_id FROM f))
    INSERT INTO complaint_events (complaint_id, actor_id, actor_role, type, details)
    SELECT complaint_id, ${by.uid}, ${by.role}, 'file_added', ${JSON.stringify({ name: f.name, visibleToCustomer: by.customerCanSee })}::jsonb FROM f RETURNING id`;
  return rows.length > 0;
}

export async function fileForCustomer(uid: string, id: string, file: string): Promise<Row | null> {
  const [f] = await db()`SELECT f.storage_key, f.name FROM complaint_attachments f JOIN complaints c ON c.id = f.complaint_id
    WHERE f.id = ${file} AND c.id = ${id} AND c.user_id = ${uid} AND f.customer_can_see`;
  return f ?? null;
}
export async function fileForStaff(id: string, file: string): Promise<Row | null> {
  const [f] = await db()`SELECT storage_key, name FROM complaint_attachments WHERE id = ${file} AND complaint_id = ${id}`;
  return f ?? null;
}
// ─── Support's side: reading ────────────────────────────────────────────────

const QUEUES: Record<string, ComplaintStatus[]> = {
  new: ['submitted', 'reopened'], open: OPEN, awaiting_user: ['awaiting_user'], escalated: ['escalated', 'in_development'], testing: ['awaiting_verification'], resolved: ['resolved', 'closed'],
};

/**
 * How fast support answers, over complaints sent in the last `days`. The median
 * says what most people experience; one forgotten complaint cannot hide in it
 * because unanswered ones are counted apart.
 */
export async function responseTimes(who: Staff, days: number) {
  const scope = complaintScope(who.role);
  const [r] = await db()`
    WITH c AS (
      SELECT c.created_at, c.resolved_at, c.status, (SELECT min(m.created_at) FROM complaint_messages m WHERE m.complaint_id = c.id AND m.from_staff) AS answered_at
      FROM complaints c WHERE c.created_at > now() - make_interval(days => ${days}) AND (${scope}::text[] IS NULL OR c.category = ANY(${scope}::text[])))
    SELECT count(*)::int AS received, count(answered_at)::int AS answered,
      count(*) FILTER (WHERE answered_at <= created_at + interval '24 hours')::int AS within_day,
      count(*) FILTER (WHERE resolved_at IS NOT NULL AND status IN ('resolved', 'closed'))::int AS resolved,
      count(*) FILTER (WHERE answered_at IS NULL AND status NOT IN ('resolved', 'closed'))::int AS unanswered,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM answered_at - created_at)) AS first_reply,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM resolved_at - created_at)) FILTER (WHERE resolved_at IS NOT NULL AND status IN ('resolved', 'closed')) AS resolution,
      extract(epoch FROM now() - min(created_at) FILTER (WHERE answered_at IS NULL AND status NOT IN ('resolved', 'closed'))) AS oldest
    FROM c`;
  const minutes = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v) / 60));
  return {
    days, received: r!.received as number, answered: r!.answered as number, answeredWithinDay: r!.within_day as number, resolved: r!.resolved as number, unanswered: r!.unanswered as number,
    firstReplyMinutes: minutes(r!.first_reply), resolutionMinutes: minutes(r!.resolution), oldestUnansweredMinutes: minutes(r!.oldest),
  };
}

export async function listComplaints(who: Staff, q: { queue?: string; category?: string; priority?: string; assignee?: string; q?: string; limit: number; offset: number }) {
  const scope = complaintScope(who.role);
  const statuses = QUEUES[q.queue ?? ''] ?? [...OPEN, 'resolved', 'closed'];
  const category = values(COMPLAINT_CATEGORIES).includes(q.category as never) ? q.category! : null;
  const priority = values(PRIORITIES).includes(q.priority as never) ? q.priority! : null;
  const search = text(q.q, 120).toLowerCase();
  const like = search ? `%${search.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
  const sql = db();
  const [rows, [n]] = await Promise.all([
    sql`SELECT c.*, u.display_name, a.display_name AS assignee_name, c.last_user_at > COALESCE(c.last_staff_at, '-infinity') AS needs_reply, e.status AS dev_status, count(*) OVER() AS total
      FROM complaints c JOIN app_users u ON u.id = c.user_id LEFT JOIN app_users a ON a.id = c.assigned_to
      LEFT JOIN complaint_escalations e ON e.complaint_id = c.id AND e.status <> 'returned'
      WHERE (${scope}::text[] IS NULL OR c.category = ANY(${scope}::text[])) AND c.status = ANY(${statuses}::text[])
        AND (${category}::text IS NULL OR c.category = ${category}) AND (${priority}::text IS NULL OR c.priority = ${priority})
        AND (${q.assignee ?? ''} = '' OR (${q.assignee ?? ''} = 'me' AND c.assigned_to = ${who.uid}) OR (${q.assignee ?? ''} = 'none' AND c.assigned_to IS NULL))
        AND (${like}::text IS NULL OR lower(c.reference) LIKE ${like} OR lower(c.subject) LIKE ${like} OR lower(u.email) LIKE ${like} OR lower(u.display_name) LIKE ${like} OR lower(array_to_string(c.tags, ' ')) LIKE ${like})
      ORDER BY (c.status NOT IN ('resolved', 'closed')) DESC, array_position(ARRAY['urgent', 'high', 'normal', 'low'], c.priority), c.updated_at DESC
      LIMIT ${q.limit} OFFSET ${q.offset}`,
    sql`SELECT count(*) FILTER (WHERE status IN ('submitted', 'reopened'))::int AS new, count(*) FILTER (WHERE status NOT IN ('resolved', 'closed'))::int AS open,
        count(*) FILTER (WHERE status = 'awaiting_user')::int AS awaiting_user, count(*) FILTER (WHERE status IN ('escalated', 'in_development'))::int AS escalated,
        count(*) FILTER (WHERE status = 'awaiting_verification')::int AS testing, count(*) FILTER (WHERE status IN ('resolved', 'closed'))::int AS resolved,
        count(*) FILTER (WHERE status NOT IN ('resolved', 'closed') AND last_user_at > COALESCE(last_staff_at, '-infinity'))::int AS needs_reply,
        count(*) FILTER (WHERE status NOT IN ('resolved', 'closed') AND priority = 'urgent')::int AS urgent
      FROM complaints WHERE (${scope}::text[] IS NULL OR category = ANY(${scope}::text[]))`,
  ]);
  return {
    complaints: rows.map(staffRow), total: rows.length ? Number(rows[0].total) : 0, limit: q.limit, offset: q.offset,
    counts: { new: n.new, open: n.open, awaiting_user: n.awaiting_user, escalated: n.escalated, testing: n.testing, resolved: n.resolved, needsReply: n.needs_reply, urgent: n.urgent },
  };
}

const staffRow = (c: Row): StaffComplaintRow => ({
  id: String(c.id), reference: String(c.reference), subject: String(c.subject), category: c.category as ComplaintCategory, feature: String(c.feature),
  priority: c.priority as ComplaintPriority, status: c.status as ComplaintStatus, assignee: (c.assignee_name as string | null) ?? null, customerName: String(c.display_name),
  needsReply: c.needs_reply === true && c.status !== 'resolved' && c.status !== 'closed', devStatus: (c.dev_status as DevStatus | null) ?? null, createdAtIso: iso(c.created_at)!, updatedAtIso: iso(c.updated_at)!,
});
const escalationOut = (e: Row): Escalation => ({
  id: String(e.id), status: e.status as DevStatus, summary: String(e.summary), description: String(e.description), steps: (e.steps as string | null) ?? null, expected: (e.expected as string | null) ?? null,
  actual: (e.actual as string | null) ?? null, feature: String(e.feature), environment: (e.environment as string | null) ?? null, errorDetails: (e.error_details as string | null) ?? null,
  severity: e.severity as Severity, impact: (e.impact as string | null) ?? null, fixSummary: (e.fix_summary as string | null) ?? null, deployment: (e.deployment as string | null) ?? null,
  assignee: e.assigned_to ? { id: String(e.assigned_to), name: String(e.assignee_name ?? ''), role: '' } : null, escalatedBy: (e.escalated_by_name as string | null) ?? null,
  createdAtIso: iso(e.created_at)!, updatedAtIso: iso(e.updated_at)!, returnedAtIso: iso(e.returned_at),
});
const noteOut = (n: Row): StaffNote => ({ id: String(n.id), kind: n.kind as StaffNote['kind'], author: String(n.author ?? 'Removed account'), role: String(n.actor_role), body: String(n.body), createdAtIso: iso(n.created_at)! });
const eventOut = (e: Row): StaffEvent => ({ id: String(e.id), type: String(e.type), actor: String(e.author ?? (e.actor_role === 'SYSTEM' ? 'ChekueIT' : 'Removed account')), role: String(e.actor_role), details: (e.details as Row) ?? {}, atIso: iso(e.created_at)! });

/** Within the caller's categories, or 404: a role learns nothing about the rest. */
export async function requireInScope(who: Staff, id: string): Promise<ComplaintStatus> {
  const scope = complaintScope(who.role);
  const [c] = COMPLAINT_ID.test(id) ? await db()`SELECT status FROM complaints WHERE id = ${id} AND (${scope}::text[] IS NULL OR category = ANY(${scope}::text[]))` : [];
  if (!c) throw new ComplaintError('Complaint not found.', 404);
  return c.status as ComplaintStatus;
}

export async function staffComplaint(who: Staff, id: string): Promise<StaffComplaint> {
  await requireInScope(who, id);
  const scope = complaintScope(who.role);
  const sql = db();
  const [[c], messages, notes, files, events, escalations, previous, similar] = await Promise.all([
    sql`SELECT c.*, u.display_name, u.email, u.account_type, u.country, u.status AS account_status, u.created_at AS joined_at, a.display_name AS assignee_name,
        c.last_user_at > COALESCE(c.last_staff_at, '-infinity') AS needs_reply, (SELECT e.status FROM complaint_escalations e WHERE e.complaint_id = c.id AND e.status <> 'returned') AS dev_status
      FROM complaints c JOIN app_users u ON u.id = c.user_id LEFT JOIN app_users a ON a.id = c.assigned_to WHERE c.id = ${id}`,
    sql`SELECT m.*, u.display_name AS author FROM complaint_messages m LEFT JOIN app_users u ON u.id = m.actor_id WHERE m.complaint_id = ${id} ORDER BY m.id`,
    sql`SELECT n.*, u.display_name AS author FROM complaint_notes n LEFT JOIN app_users u ON u.id = n.actor_id WHERE n.complaint_id = ${id} ORDER BY n.id`,
    sql`SELECT * FROM complaint_attachments WHERE complaint_id = ${id} ORDER BY created_at`,
    sql`SELECT e.*, u.display_name AS author FROM complaint_events e LEFT JOIN app_users u ON u.id = e.actor_id WHERE e.complaint_id = ${id} ORDER BY e.id DESC LIMIT 200`,
    sql`SELECT e.*, a.display_name AS assignee_name, b.display_name AS escalated_by_name FROM complaint_escalations e LEFT JOIN app_users a ON a.id = e.assigned_to LEFT JOIN app_users b ON b.id = e.escalated_by
      WHERE e.complaint_id = ${id} ORDER BY e.created_at DESC`,
    sql`SELECT p.id, p.reference, p.subject, p.status, p.created_at FROM complaints p JOIN complaints c ON c.user_id = p.user_id WHERE c.id = ${id} AND p.id <> c.id
      AND (${scope}::text[] IS NULL OR p.category = ANY(${scope}::text[])) ORDER BY p.created_at DESC LIMIT 10`,
    sql`SELECT s.id, s.reference, s.subject, s.status, count(*) OVER() AS total, s.user_id FROM complaints s JOIN complaints c ON c.category = s.category AND c.feature = s.feature
      WHERE c.id = ${id} AND s.user_id <> c.user_id AND s.feature <> 'not_sure' AND s.created_at > now() - interval '30 days' ORDER BY s.created_at DESC LIMIT 50`,
  ]);
  return {
    ...staffRow(c), description: String(c.description), device: (c.device as string | null) ?? null, tags: (c.tags as string[]) ?? [], reopenCount: Number(c.reopen_count),
    acknowledgedAtIso: iso(c.acknowledged_at), resolvedAtIso: iso(c.resolved_at), closedAtIso: iso(c.closed_at), assigneeId: (c.assigned_to as string | null) ?? null,
    customer: { id: String(c.user_id), name: String(c.display_name), email: String(c.email), accountType: (c.account_type as string | null) ?? null, country: (c.country as string | null) ?? null, suspended: c.account_status === 'suspended', joinedAtIso: iso(c.joined_at) },
    messages: messages.map((m) => ({ id: String(m.id), fromSupport: m.from_staff === true, author: String(m.author ?? 'Removed account'), body: String(m.body), createdAtIso: iso(m.created_at)! })),
    notes: notes.map(noteOut),
    files: files.map((f): StaffFile => ({ ...fileOut(f), customerCanSee: f.customer_can_see === true, sharedWithDevelopers: f.shared_with_developers === true })),
    events: events.map(eventOut),
    escalations: escalations.map(escalationOut),
    previous: previous.map((p) => ({ id: String(p.id), reference: String(p.reference), subject: String(p.subject), status: p.status as ComplaintStatus, createdAtIso: iso(p.created_at)! })),
    similar: { people: new Set(similar.map((s) => s.user_id)).size, complaints: similar.slice(0, 5).map((s) => ({ id: String(s.id), reference: String(s.reference), subject: String(s.subject), status: s.status as ComplaintStatus })) },
  };
}

/** Who a complaint can be given to. */
export async function staffPeople(): Promise<StaffPerson[]> {
  const rows = await db()`SELECT u.id, u.display_name, r.role FROM admin_roles r JOIN app_users u ON u.id = r.user_id WHERE r.role = ANY(${rolesWith('complaints.manage')}::text[]) AND u.status <> 'suspended' ORDER BY u.display_name`;
  return rows.map((r) => ({ id: String(r.id), name: String(r.display_name), role: String(r.role) }));
}

// ─── Support's side: acting ─────────────────────────────────────────────────

/** A message to the customer. `ask` also waits for their answer. */
export async function supportMessage(who: Staff, id: string, raw: unknown, ask: boolean, later: Later): Promise<void> {
  const message = need(raw, 1, 4000, 'message', 'Your message');
  const done = await change({ id, actor: who.uid, role: who.role, from: ask ? OPEN : [...OPEN, 'resolved'], to: ask ? 'awaiting_user' : null, message, claim: true });
  if (!done) throw new ComplaintError(ask ? 'Reopen this complaint before asking for more information.' : 'This complaint is closed. Reopen it to write to the customer.', 409, undefined, 'changed');
  await tellCustomer(id, ask ? 'needs_reply' : 'message', done.key, later);
}

export type SupportAction = 'start' | 'resolve' | 'close' | 'reopen';
export const isSupportAction = (v: unknown): v is SupportAction => typeof v === 'string' && ['start', 'resolve', 'close', 'reopen'].includes(v);

export async function supportAction(who: Staff, id: string, action: SupportAction, i: { message?: unknown; tested?: unknown }, later: Later): Promise<{ was: ComplaintStatus; now: ComplaintStatus }> {
  const base = { id, actor: who.uid, role: who.role, claim: true } as const;
  const current = await requireInScope(who, id);
  const withDeveloper = async () => {
    const [e] = await db()`SELECT 1 FROM complaint_escalations WHERE complaint_id = ${id} AND status <> 'returned'`;
    if (e) throw new ComplaintError('A developer still has this complaint. Wait until it is returned, or take it back first.', 409);
  };
  let done: Awaited<ReturnType<typeof change>>;
  if (action === 'start') {
    done = await change({ ...base, from: ['submitted', 'reopened'], to: 'under_review' });
  } else if (action === 'resolve') {
    const message = need(i.message, 5, 4000, 'message', 'The message to the customer');
    await withDeveloper();
    const [fix] = await db()`SELECT 1 FROM complaint_escalations WHERE complaint_id = ${id} AND fix_summary IS NOT NULL`;
    if (fix && i.tested !== true) throw new ComplaintError('Test the fix yourself first, then confirm that you did.', 400, 'tested');
    done = await change({ ...base, from: OPEN, to: 'resolved', message, noOpenEscalation: true });
  } else if (action === 'close') {
    await withDeveloper();
    if (current === 'resolved') {
      const days = (await getSettings()).complaint_auto_close_days;
      const [c] = await db()`SELECT resolved_at < now() - make_interval(days => ${days}::int) AS due FROM complaints WHERE id = ${id}`;
      if (days && !c?.due) throw new ComplaintError(`The customer has ${days} days to confirm or reopen. It then closes by itself.`, 409);
    }
    const message = current === 'resolved' ? null : need(i.message, 5, 4000, 'message', 'The reason for the customer');
    done = await change({ ...base, from: [current], to: 'closed', message, noOpenEscalation: true });
  } else {
    done = await change({ ...base, from: ['resolved', 'closed'], to: 'reopened' });
  }
  if (!done) throw changed();
  const news = action === 'start' ? 'under_review' : action === 'resolve' ? 'resolved' : action === 'close' ? 'closed' : 'status';
  await tellCustomer(id, news, done.key, later);
  return done;
}

export async function updateComplaint(who: Staff, id: string, raw: Row): Promise<Row> {
  await requireInScope(who, id);
  const priority = raw.priority === undefined ? null : pick(raw.priority, values(PRIORITIES) as ComplaintPriority[], 'priority', 'a priority');
  const category = raw.category === undefined ? null : pick(raw.category, values(COMPLAINT_CATEGORIES) as ComplaintCategory[], 'category', 'a category');
  let tags: string[] | null = null;
  if (raw.tags !== undefined) {
    if (!Array.isArray(raw.tags)) throw new ComplaintError('Tags must be a list.', 400, 'tags');
    tags = [...new Set(raw.tags.map((x) => text(x, 40).toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').trim()).filter(Boolean))];
    if (tags.length > 10) throw new ComplaintError('Use up to 10 tags.', 400, 'tags');
  }
  if (!priority && !category && !tags) throw new ComplaintError('Nothing to change.');
  // One history row for each thing that really changed.
  const rows = await db()`
    WITH old AS (SELECT id, priority, category, tags FROM complaints WHERE id = ${id} FOR UPDATE),
    c AS (UPDATE complaints x SET priority = COALESCE(${priority}, x.priority), category = COALESCE(${category}, x.category), tags = COALESCE(${tags}::text[], x.tags), updated_at = now() FROM old
      WHERE x.id = old.id RETURNING x.id, old.priority AS p0, x.priority AS p1, old.category AS c0, x.category AS c1, old.tags AS t0, x.tags AS t1)
    INSERT INTO complaint_events (complaint_id, actor_id, actor_role, type, details)
      SELECT id, ${who.uid}, ${who.role}, 'priority_changed', jsonb_build_object('from', p0, 'to', p1) FROM c WHERE p0 <> p1
      UNION ALL SELECT id, ${who.uid}, ${who.role}, 'category_changed', jsonb_build_object('from', c0, 'to', c1) FROM c WHERE c0 <> c1
      UNION ALL SELECT id, ${who.uid}, ${who.role}, 'tags_changed', jsonb_build_object('from', to_jsonb(t0), 'to', to_jsonb(t1)) FROM c WHERE t0 <> t1
      RETURNING type, details`;
  return Object.fromEntries(rows.map((r) => [String(r.type), r.details]));
}

async function eligible(uid: unknown): Promise<StaffPerson | null> {
  if (uid === null || uid === '') return null;
  const person = (await staffPeople()).find((p) => p.id === uid);
  if (!person) throw new ComplaintError('Choose someone who handles complaints.', 400, 'assignee');
  return person;
}

export async function assignComplaint(who: Staff, id: string, to: unknown, later: Later): Promise<void> {
  await requireInScope(who, id);
  const person = await eligible(to);
  const [e] = await db()`
    WITH old AS (SELECT id, assigned_to FROM complaints WHERE id = ${id} FOR UPDATE),
    c AS (UPDATE complaints x SET assigned_to = ${person?.id ?? null}, updated_at = now() FROM old WHERE x.id = old.id AND old.assigned_to IS DISTINCT FROM ${person?.id ?? null} RETURNING x.id, old.assigned_to AS was)
    INSERT INTO complaint_events (complaint_id, actor_id, actor_role, type, details)
    SELECT id, ${who.uid}, ${who.role}, ${person ? 'assigned' : 'unassigned'}, jsonb_build_object('from', was, 'to', ${person?.id ?? null}::text, 'name', ${person?.name ?? null}::text) FROM c RETURNING id`;
  if (e && person) await tellSupport(id, 'A complaint was assigned to you', `assigned:${e.id}`, later, { not: who.uid });
}

/** kind 'support' stays with support; 'developer' is the talk with the developers. */
export async function addNote(who: Staff, id: string, kind: 'support' | 'developer', raw: unknown, later: Later): Promise<void> {
  await requireInScope(who, id);
  const body = need(raw, 2, 4000, 'note', 'The note');
  const [open] = kind === 'developer' ? await db()`SELECT id FROM complaint_escalations WHERE complaint_id = ${id} AND status <> 'returned'` : [];
  if (kind === 'developer' && !open) throw new ComplaintError('No developer has this complaint now. Escalate it first.', 409);
  const noteId = await insertNote(who, id, kind, body, kind === 'support' ? 'support_note' : 'developer_note');
  if (open) await tellDevelopers(String(open.id), 'Support wrote about an escalated complaint', `note:${noteId}`, later, { not: who.uid });
}

async function insertNote(who: Staff, id: string, kind: 'support' | 'developer', body: string, type: string): Promise<string> {
  const [n] = await db()`
    WITH n AS (INSERT INTO complaint_notes (complaint_id, kind, actor_id, actor_role, body) VALUES (${id}, ${kind}, ${who.uid}, ${who.role}, ${body}) RETURNING id),
    e AS (INSERT INTO complaint_events (complaint_id, actor_id, actor_role, type) SELECT ${id}, ${who.uid}, ${who.role}, ${type} FROM n)
    SELECT id FROM n`;
  return String(n.id);
}

export async function escalate(who: Staff, id: string, raw: Row, later: Later): Promise<string> {
  await requireInScope(who, id);
  const f = {
    summary: need(raw.summary, 5, 200, 'summary', 'The summary'),
    description: need(raw.description, 10, 4000, 'description', 'The description'),
    steps: text(raw.steps, 4000) || null, expected: text(raw.expected, 2000) || null, actual: text(raw.actual, 2000) || null,
    feature: pick(raw.feature, values(COMPLAINT_FEATURES) as string[], 'feature', 'the affected part'),
    environment: text(raw.environment, 500) || null, errorDetails: text(raw.errorDetails, 6000) || null,
    severity: pick(raw.severity, values(SEVERITIES) as Severity[], 'severity', 'a severity'), impact: text(raw.impact, 1000) || null,
  };
  const files = Array.isArray(raw.files) ? raw.files.filter((x): x is string => typeof x === 'string' && FILE_ID.test(x)) : [];
  const esc = `esc_${hex(10)}`;
  const sql = db();
  let rows: Row[];
  try {
    [rows] = await sql.transaction([
      sql`WITH old AS (SELECT id, status FROM complaints WHERE id = ${id} AND status <> ALL(ARRAY['resolved', 'closed']) FOR UPDATE),
        x AS (INSERT INTO complaint_escalations (id, complaint_id, summary, description, steps, expected, actual, feature, environment, error_details, severity, impact, escalated_by)
          SELECT ${esc}, id, ${f.summary}, ${f.description}, ${f.steps}, ${f.expected}, ${f.actual}, ${f.feature}, ${f.environment}, ${f.errorDetails}, ${f.severity}, ${f.impact}, ${who.uid} FROM old RETURNING complaint_id),
        c AS (UPDATE complaints c SET status = 'escalated', assigned_to = COALESCE(c.assigned_to, ${who.uid}), acknowledged_at = COALESCE(c.acknowledged_at, now()), last_staff_at = now(), updated_at = now() FROM x WHERE c.id = x.complaint_id RETURNING c.id)
        INSERT INTO complaint_events (complaint_id, actor_id, actor_role, type, details, is_public)
          SELECT c.id, ${who.uid}, ${who.role}, 'escalated', ${JSON.stringify({ escalation: esc, severity: f.severity })}::jsonb, false FROM c
          UNION ALL SELECT c.id, ${who.uid}, ${who.role}, 'status_changed', jsonb_build_object('from', old.status, 'to', 'escalated'), true FROM c JOIN old ON old.id = c.id
        RETURNING id`,
      sql`UPDATE complaint_attachments SET shared_with_developers = (id = ANY(${files}::text[])) WHERE complaint_id = ${id} AND EXISTS (SELECT 1 FROM complaint_escalations WHERE id = ${esc})`,
    ]);
  } catch (err) {
    if ((err as { code?: string }).code === '23505') throw new ComplaintError('A developer already has this complaint.', 409, undefined, 'changed');
    throw err;
  }
  if (!rows.length) throw new ComplaintError('Reopen this complaint before escalating it.', 409, undefined, 'changed');
  await Promise.all([tellDevelopers(esc, 'A complaint was escalated to you', 'new', later, { email: true, not: who.uid }), tellCustomer(id, 'status', `escalated:${esc}`, later)]);
  return esc;
}

// ─── The technical side, done by the Super admin ─────────────────────────────────────────────────────────────

async function devRow(id: string): Promise<Row> {
  const [e] = ESCALATION_ID.test(id)
    ? await db()`SELECT e.*, c.reference, c.category, a.display_name AS assignee_name, b.display_name AS escalated_by_name FROM complaint_escalations e JOIN complaints c ON c.id = e.complaint_id
        LEFT JOIN app_users a ON a.id = e.assigned_to LEFT JOIN app_users b ON b.id = e.escalated_by WHERE e.id = ${id}`
    : [];
  if (!e) throw new ComplaintError('Ticket not found.', 404);
  return e;
}

export async function listDevTickets(q: { queue?: string; limit: number; offset: number }) {
  const sql = db();
  const back = q.queue === 'returned';
  const [rows, [n]] = await Promise.all([
    sql`SELECT e.*, c.reference, a.display_name AS assignee_name, count(*) OVER() AS total FROM complaint_escalations e JOIN complaints c ON c.id = e.complaint_id LEFT JOIN app_users a ON a.id = e.assigned_to
      WHERE (e.status = 'returned') = ${back}
      ORDER BY array_position(ARRAY['critical', 'high', 'medium', 'low'], e.severity), e.created_at LIMIT ${q.limit} OFFSET ${q.offset}`,
    sql`SELECT count(*) FILTER (WHERE status <> 'returned')::int AS open, count(*) FILTER (WHERE status = 'returned')::int AS returned
      FROM complaint_escalations`,
  ]);
  return {
    tickets: rows.map((e): DevTicketRow => ({ id: String(e.id), reference: String(e.reference), summary: String(e.summary), feature: String(e.feature), severity: e.severity as Severity, status: e.status as DevStatus,
      assignee: (e.assignee_name as string | null) ?? null, createdAtIso: iso(e.created_at)!, updatedAtIso: iso(e.updated_at)! })),
    total: rows.length ? Number(rows[0].total) : 0, limit: q.limit, offset: q.offset, counts: { open: n.open, returned: n.returned },
  };
}

const DEV_EVENTS = ['escalated', 'dev_accepted', 'dev_status', 'dev_returned', 'dev_recalled', 'dev_question', 'developer_note'];

export async function devTicket(who: Staff, id: string): Promise<DevTicket> {
  const e = await devRow(id);
  const sql = db();
  const [notes, files, events, earlier] = await Promise.all([
    sql`SELECT n.*, u.display_name AS author FROM complaint_notes n LEFT JOIN app_users u ON u.id = n.actor_id WHERE n.complaint_id = ${e.complaint_id} AND n.kind = 'developer' ORDER BY n.id`,
    sql`SELECT * FROM complaint_attachments WHERE complaint_id = ${e.complaint_id} AND shared_with_developers ORDER BY created_at`,
    sql`SELECT x.*, u.display_name AS author FROM complaint_events x LEFT JOIN app_users u ON u.id = x.actor_id WHERE x.complaint_id = ${e.complaint_id} AND x.type = ANY(${DEV_EVENTS}::text[]) ORDER BY x.id DESC LIMIT 100`,
    sql`SELECT id, summary, fix_summary, created_at FROM complaint_escalations WHERE complaint_id = ${e.complaint_id} AND id <> ${id} ORDER BY created_at DESC`,
  ]);
  return {
    ...escalationOut(e), complaintId: String(e.complaint_id), reference: String(e.reference), category: e.category as ComplaintCategory, mine: e.assigned_to === who.uid,
    notes: notes.map(noteOut), files: files.map(fileOut), events: events.map(eventOut),
    earlier: earlier.map((x) => ({ id: String(x.id), summary: String(x.summary), fixSummary: (x.fix_summary as string | null) ?? null, createdAtIso: iso(x.created_at)! })),
  };
}

const returned = () => new ComplaintError('This ticket is already back with support.', 409, undefined, 'changed');

/** Takes on a ticket nobody has started. */
export async function acceptDevTicket(who: Staff, id: string): Promise<void> {
  const e = await devRow(id);
  const [done] = await db()`
    WITH x AS (UPDATE complaint_escalations SET assigned_to = ${who.uid}, updated_at = now() WHERE id = ${id} AND status <> 'returned' AND assigned_to IS NULL RETURNING complaint_id)
    INSERT INTO complaint_events (complaint_id, actor_id, actor_role, type) SELECT complaint_id, ${who.uid}, ${who.role}, 'dev_accepted' FROM x RETURNING id`;
  if (!done) throw e.status === 'returned' ? returned() : new ComplaintError('Someone already took this ticket.', 409, undefined, 'changed');
}

export async function devProgress(who: Staff, id: string, raw: Row, later: Later): Promise<void> {
  const e = await devRow(id);
  const status = pick(raw.status, DEV_PROGRESS, 'status', 'a progress status');
  const fix = text(raw.fixSummary, 4000) || null;
  const deployment = text(raw.deployment, 2000) || null;
  if ((status === 'fix_implemented' || status === 'ready_for_testing') && (fix ?? String(e.fix_summary ?? '')).length < 5) throw new ComplaintError('Describe what you changed first.', 400, 'fixSummary');
  // The customer's complaint moves to "in development" once work starts, unless support is waiting for the customer.
  const [r] = await db()`
    WITH old AS (SELECT id, status FROM complaint_escalations WHERE id = ${id} AND status <> 'returned' FOR UPDATE),
    x AS (UPDATE complaint_escalations t SET status = ${status}, fix_summary = COALESCE(${fix}, t.fix_summary), deployment = COALESCE(${deployment}, t.deployment), assigned_to = COALESCE(t.assigned_to, ${who.uid}), updated_at = now()
      FROM old WHERE t.id = old.id RETURNING t.complaint_id, old.status AS was),
    c AS (UPDATE complaints c SET status = 'in_development', updated_at = now() FROM x WHERE c.id = x.complaint_id AND c.status = 'escalated' RETURNING c.id),
    e AS (INSERT INTO complaint_events (complaint_id, actor_id, actor_role, type, details, is_public)
      SELECT complaint_id, ${who.uid}, ${who.role}, 'dev_status', jsonb_build_object('from', was, 'to', ${status}::text), false FROM x
      UNION ALL SELECT id, ${who.uid}, ${who.role}, 'status_changed', '{"from": "escalated", "to": "in_development"}'::jsonb, true FROM c RETURNING id)
    SELECT x.complaint_id, x.was, (SELECT id FROM c) AS moved, (SELECT max(id) FROM e)::text AS key FROM x`;
  if (!r) throw returned();
  if (r.was !== status) await tellSupport(String(r.complaint_id), `Developer update: ${DEV_STATUS[status].label.toLowerCase()}`, `dev:${r.key}`, later, { not: who.uid });
  if (r.moved) await tellCustomer(String(r.complaint_id), 'status', `development:${id}`, later);
}

/** A technical note, or with `ask` a question support has to answer. */
export async function devNote(who: Staff, id: string, raw: unknown, ask: boolean, later: Later): Promise<void> {
  const e = await devRow(id);
  if (e.status === 'returned') throw returned();
  const noteId = await insertNote(who, String(e.complaint_id), 'developer', need(raw, 2, 4000, 'note', 'The note'), ask ? 'dev_question' : 'developer_note');
  await tellSupport(String(e.complaint_id), ask ? 'A developer needs more information' : 'New developer note', `note:${noteId}`, later, { email: ask, not: who.uid });
}

/** Back to support, by the developer or taken back by support. The complaint is never resolved here. */
async function giveBack(who: Staff, escalationId: string, note: string, recalled: boolean): Promise<Row | null> {
  const [r] = await db()`
    WITH old AS (SELECT id, status FROM complaint_escalations WHERE id = ${escalationId} AND status <> 'returned' FOR UPDATE),
    x AS (UPDATE complaint_escalations t SET status = 'returned', returned_at = now(), updated_at = now() FROM old WHERE t.id = old.id
      RETURNING t.complaint_id, old.status IN ('fix_implemented', 'ready_for_testing') AND NOT ${recalled} AS fixed),
    n AS (INSERT INTO complaint_notes (complaint_id, kind, actor_id, actor_role, body) SELECT complaint_id, 'developer', ${who.uid}, ${who.role}, ${note} FROM x),
    old_c AS (SELECT c.id, c.status FROM complaints c JOIN x ON x.complaint_id = c.id FOR UPDATE OF c),
    c AS (UPDATE complaints c SET status = CASE WHEN x.fixed THEN 'awaiting_verification' WHEN o.status = 'awaiting_user' THEN o.status ELSE 'under_review' END, updated_at = now()
      FROM x, old_c o WHERE c.id = x.complaint_id AND o.id = c.id RETURNING c.id, o.status AS was, c.status AS now),
    e AS (INSERT INTO complaint_events (complaint_id, actor_id, actor_role, type, details, is_public)
      SELECT complaint_id, ${who.uid}, ${who.role}, ${recalled ? 'dev_recalled' : 'dev_returned'}, jsonb_build_object('fixed', fixed), false FROM x
      UNION ALL SELECT id, ${who.uid}, ${who.role}, 'status_changed', jsonb_build_object('from', was, 'to', now), true FROM c WHERE was <> now RETURNING id)
    SELECT x.complaint_id, x.fixed, c.was <> c.now AS moved, (SELECT max(id) FROM e)::text AS key FROM x, c`;
  return r ?? null;
}

export async function returnToSupport(who: Staff, id: string, raw: unknown, later: Later): Promise<void> {
  await devRow(id);
  const r = await giveBack(who, id, need(raw, 5, 4000, 'note', 'The note for support'), false);
  if (!r) throw returned();
  await tellSupport(String(r.complaint_id), r.fixed ? 'A fix is ready for you to test' : 'A developer returned a complaint', `dev:${r.key}`, later, { email: true, not: who.uid });
  if (r.moved) await tellCustomer(String(r.complaint_id), 'status', `returned:${id}`, later);
}

export async function recallEscalation(who: Staff, id: string, raw: unknown, later: Later): Promise<void> {
  await requireInScope(who, id);
  const note = need(raw, 5, 4000, 'note', 'The reason');
  const [open] = await db()`SELECT id FROM complaint_escalations WHERE complaint_id = ${id} AND status <> 'returned'`;
  const r = open ? await giveBack(who, String(open.id), note, true) : null;
  if (!r) throw new ComplaintError('No developer has this complaint now.', 409, undefined, 'changed');
  await tellDevelopers(String(open.id), 'Support took a complaint back', `recalled:${r.key}`, later, { not: who.uid });
  if (r.moved) await tellCustomer(id, 'status', `returned:${open.id}`, later);
}

// ─── On a schedule ──────────────────────────────────────────────────────────

/** Closes complaints resolved long enough ago, and reminds support of ones left waiting. `only` narrows the run (tests). */
export async function runComplaintTimers(only: string[] | null = null): Promise<{ closed: number; reminded: number }> {
  const sql = db();
  const days = (await getSettings()).complaint_auto_close_days;
  const work: Promise<unknown>[] = [];
  const later: Later = (p) => void work.push(p);
  const due = days ? await sql`SELECT id FROM complaints WHERE status = 'resolved' AND resolved_at < now() - make_interval(days => ${days}::int) AND (${only}::text[] IS NULL OR id = ANY(${only}::text[])) LIMIT 100` : [];
  let closed = 0;
  for (const c of due) {
    const done = await change({ id: String(c.id), actor: null, role: 'SYSTEM', from: ['resolved'], to: 'closed' });
    if (!done) continue;
    closed++;
    await tellCustomer(String(c.id), 'closed', done.key, later);
  }
  const waiting = await sql`SELECT id, extract(epoch FROM last_user_at)::bigint AS since FROM complaints
    WHERE status NOT IN ('resolved', 'closed') AND last_user_at > COALESCE(last_staff_at, '-infinity') AND last_user_at < now() - make_interval(hours => ${ATTENTION_HOURS}::int)
      AND (${only}::text[] IS NULL OR id = ANY(${only}::text[])) ORDER BY last_user_at LIMIT 100`;
  for (const c of waiting) await tellSupport(String(c.id), 'A complaint has waited more than a day', `waiting:${c.since}`, later, { everyone: true }); // the assigned person may be away
  await Promise.all(work);
  return { closed, reminded: waiting.length };
}
