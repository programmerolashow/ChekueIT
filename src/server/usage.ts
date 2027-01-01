/**
 * In-app usage metering for checks run through /api/analyze/*.
 *
 * - Signed-in users: monthly limit from their plan (api_plans.app_monthly_checks,
 *   NULL = unlimited). Platform administrators are never limited.
 *   Plans can also cap checks per rolling minute and hour, per account
 *   (checks_per_minute, checks_per_hour; NULL = no cap).
 * - Team members draw on their organisation's plan first (the owner's), then on
 *   their own, so joining a team never leaves anyone with fewer checks.
 *   Per-minute and per-hour caps always count one person's checks.
 * - Guests: daily limit per IP address (setting guest_daily_checks). The IP is
 *   stored only as a keyed hash.
 * - Enforcement is atomic (take_app_check() for accounts, one conditional upsert
 *   for guests), so two parallel checks cannot both take the last unit.
 * - A check is reserved before analysis and refunded if the analysis fails, so
 *   people are only charged for checks that produced a result.
 * - Paid plans count from the day the subscription started, so nobody loses part
 *   of a month they paid for. Free plans count per calendar month in Lagos
 *   (usage_window() in the database). The guest day is UTC.
 * - Sentry messages have their own monthly limit (sentry_monthly_messages) and
 *   their own counter ('sentry:<user id>'), shared by a team in the same way.
 */
import crypto from 'node:crypto';
import { db } from './db.ts';
import { notifyUser } from './notifications.ts';
import { getSettings } from './settings.ts';

export type CheckKind = 'url' | 'qr' | 'document' | 'agreement';
/** Usage notices go out at these shares of a monthly limit. */
export const USAGE_LEVELS = [100, 80, 50] as const;

export interface Reservation {
  id: string;
  subject: string;
  period: string;
}

export type MeterResult =
  | { ok: true; reservation: Reservation | null }
  | {
      ok: false;
      scope: 'guest_daily' | 'plan_monthly' | 'plan_hour' | 'plan_minute' | 'sentry_monthly';
      limit: number;
      used: number;
      resetsAtIso: string;
      /** Set for plan_minute and plan_hour. */
      retryAfterSeconds?: number;
      message: string;
    };

export function dayPeriod(now = new Date()): string {
  return `d:${now.toISOString().slice(0, 10)}`;
}
export interface UsageWindow {
  start: Date;
  end: Date;
  /** Key of this window in usage_counters. */
  period: string;
}
/** The month that counts for this account now: its paid month, else the calendar month. */
export async function usageWindow(uid: string): Promise<UsageWindow> {
  const [r] = await db()`SELECT starts_at, ends_at, period FROM usage_window(${uid})`;
  return { start: new Date(r.starts_at as string), end: new Date(r.ends_at as string), period: String(r.period) };
}
export const lagosDay = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });
/** The highest notice level this unit has just reached, or null. */
export function levelReached(used: number, limit: number | null): 50 | 80 | 100 | null {
  if (!limit) return null;
  return USAGE_LEVELS.find((l) => used === Math.ceil((limit * l) / 100)) ?? null;
}
export function nextDayStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

/** One home or phone has a whole /64 of IPv6 addresses, so those count as one visitor. */
function ipv6Network(ip: string): string {
  const [head, tail] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  if (right.at(-1)?.includes('.')) return ip; // an IPv4 address written as IPv6
  const all = ip.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return all.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':');
}

/** Keyed hash of the IP: the same address maps to the same subject, but the address can't be read back. */
export function guestSubject(address: string, secret: string): string {
  const ip = address.includes(':') ? ipv6Network(address) : address;
  return `guest:${crypto.createHmac('sha256', secret).update(`guest-ip:${ip}`).digest('hex').slice(0, 40)}`;
}
export function userSubject(uid: string): string {
  return `user:${uid}`;
}
export function sentrySubject(uid: string): string {
  return `sentry:${uid}`;
}

export interface AppLimits {
  planId: string;
  planName: string;
  /** Checks per month. */
  limit: number | null;
  perMinute: number | null;
  perHour: number | null;
  /** Sentry messages per month. */
  sentryLimit: number | null;
  /** How far back saved reports are shown; null = all of them. */
  historyDays: number | null;
}

export interface TeamPlan extends AppLimits {
  orgId: string;
  orgName: string;
  ownerId: string;
}

/**
 * The organisation plan a member shares: the first organisation they joined
 * whose owner is on an organisation plan. Owners use their own plan, so someone
 * who runs one organisation and helps another never spends the other's checks.
 */
export async function teamPlanFor(uid: string): Promise<TeamPlan | null> {
  const [r] = await db()`
    SELECT o.id AS org_id, o.name AS org_name, o.owner_id, p.id, p.name, p.app_monthly_checks, p.checks_per_minute, p.checks_per_hour, p.sentry_monthly_messages, p.history_days
    FROM organization_members m
    JOIN organizations o ON o.id = m.org_id
    JOIN api_plans p ON p.id = effective_plan_id(o.owner_id) AND p.audience = 'organization'
    WHERE m.user_id = ${uid} AND m.member_role <> 'owner' AND m.suspended_at IS NULL
      AND o.verification_status NOT IN ('rejected', 'suspended', 'revoked')
      AND NOT EXISTS (SELECT 1 FROM organizations mine WHERE mine.owner_id = ${uid})
    ORDER BY m.added_at, o.id LIMIT 1`;
  return r ? { ...limitsOf(r), orgId: String(r.org_id), orgName: String(r.org_name), ownerId: String(r.owner_id) } : null;
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const limitsOf = (r: Record<string, unknown>): AppLimits => ({
  planId: String(r.id), planName: String(r.name), limit: num(r.app_monthly_checks), perMinute: num(r.checks_per_minute), perHour: num(r.checks_per_hour),
  sentryLimit: num(r.sentry_monthly_messages), historyDays: num(r.history_days),
});

/** The in-app limits for a user: their plan, else the default plan. null = unlimited. */
export async function appLimitFor(uid: string): Promise<AppLimits> {
  const sql = db();
  const [r] = await sql`
    SELECT p.id, p.name, p.app_monthly_checks, p.checks_per_minute, p.checks_per_hour, p.sentry_monthly_messages, p.history_days FROM api_plans p
    WHERE p.id = effective_plan_id(${uid})`;
  if (!r) return { planId: 'none', planName: 'No plan', limit: null, perMinute: null, perHour: null, sentryLimit: null, historyDays: null };
  return limitsOf(r);
}

export async function usedIn(subject: string, period: string): Promise<number> {
  const sql = db();
  const [r] = await sql`SELECT used FROM usage_counters WHERE subject = ${subject} AND period = ${period}`;
  return r ? Number(r.used) : 0;
}

/** Takes one unit from a guest's daily allowance, or refuses when it is used up. */
async function takeGuest(subject: string, period: string, limit: number, kind: CheckKind): Promise<{ ok: true; reservation: Reservation } | { ok: false; used: number }> {
  const sql = db();
  if (limit <= 0) return { ok: false, used: await usedIn(subject, period) };
  const rows = await sql`
    INSERT INTO usage_counters (subject, period, used) VALUES (${subject}, ${period}, 1)
    ON CONFLICT (subject, period) DO UPDATE SET used = usage_counters.used + 1, updated_at = now()
      WHERE usage_counters.used < ${limit}
    RETURNING used`;
  if (!rows.length) return { ok: false, used: await usedIn(subject, period) };
  const id = eventId();
  await sql`
    INSERT INTO usage_events (id, subject, user_id, channel, kind, period, status)
    VALUES (${id}, ${subject}, NULL, 'app', ${kind}, ${period}, 'reserved')`;
  return { ok: true, reservation: { id, subject, period } };
}

const eventId = () => `use_${crypto.randomBytes(12).toString('hex')}`;

/** Tells whoever holds the plan that a monthly limit is half, 80% or fully used. Only they can change the plan. */
async function noticeUsage(payer: string, what: 'checks' | 'Sentry messages', used: number, limit: number | null, plan: AppLimits, orgName: string | null, w: UsageWindow): Promise<void> {
  const level = levelReached(used, limit);
  if (!level) return;
  // Whole sentences, so each one can be translated.
  const all = level === 100;
  const title =
    what === 'checks'
      ? orgName
        ? all ? 'Your team has used all its checks' : `Your team has used ${level}% of its checks`
        : all ? "You've used all your checks" : `You've used ${level}% of your checks`
      : orgName
        ? all ? 'Your team has used all its Sentry messages' : `Your team has used ${level}% of its Sentry messages`
        : all ? "You've used all your Sentry messages" : `You've used ${level}% of your Sentry messages`;
  const resets = lagosDay(w.end);
  const body =
    what === 'checks'
      ? `${used} of ${limit} checks used this month on the ${plan.planName} plan. Your checks reset on ${resets}.`
      : `${used} of ${limit} Sentry messages used this month on the ${plan.planName} plan. Your messages reset on ${resets}.`;
  await notifyUser(payer, {
    kind: 'usage',
    title,
    body: all ? `${body}\nYou can upgrade on the billing page to keep going now.` : body,
    page: 'billing',
    dedupeKey: `usage:${what === 'checks' ? '' : 'sentry:'}${payer}:${w.period}:${level}:${limit}`,
  });
}

/** Takes one check for `uid` from the plan of `payer` (the same person, or their organisation's owner). */
async function takeFromPlan(uid: string, kind: CheckKind, plan: AppLimits, payer: string, orgName: string | null): Promise<MeterResult> {
  const subject = userSubject(payer);
  const w = await usageWindow(payer);
  const { period } = w;
  const id = eventId();
  const [r] = await db()`
    SELECT outcome, month_used, EXTRACT(EPOCH FROM retry_at - clock_timestamp()) AS wait_seconds
    FROM take_app_check(${id}, ${subject}, ${uid}, ${kind}, ${period}, ${plan.limit}::int, ${plan.perMinute}::int, ${plan.perHour}::int)`;
  if (r.outcome === 'ok') {
    await noticeUsage(payer, 'checks', Number(r.month_used), plan.limit, plan, orgName, w);
    return { ok: true, reservation: { id, subject, period } };
  }
  if (r.outcome === 'minute' || r.outcome === 'hour') {
    const perMinute = r.outcome === 'minute';
    const limit = (perMinute ? plan.perMinute : plan.perHour) ?? 0;
    // Measured by the database clock alone: this server's clock may differ from it.
    const seconds = Math.max(1, Math.ceil(Number(r.wait_seconds)));
    const minutes = Math.ceil(seconds / 60);
    const wait = perMinute ? `${seconds} second${seconds === 1 ? '' : 's'}` : `${minutes} minute${minutes === 1 ? '' : 's'}`;
    return {
      ok: false,
      scope: perMinute ? 'plan_minute' : 'plan_hour',
      limit,
      used: limit,
      resetsAtIso: new Date(Date.now() + seconds * 1000).toISOString(),
      retryAfterSeconds: seconds,
      message: `The ${plan.planName} plan allows ${limit} checks ${perMinute ? 'a minute' : 'an hour'}. Try again in ${wait}.`,
    };
  }
  return {
    ok: false,
    scope: 'plan_monthly',
    limit: plan.limit ?? 0,
    used: Number(r.month_used),
    resetsAtIso: w.end.toISOString(),
    message: `You've used all ${plan.limit ?? 0} checks on the ${plan.planName} plan this month. Your checks reset on ${lagosDay(w.end)}.`,
  };
}

/* ------------------------------------------------------- Sentry messages */

async function takeSentry(uid: string, plan: AppLimits, payer: string, orgName: string | null): Promise<MeterResult> {
  const subject = sentrySubject(payer);
  const w = await usageWindow(payer);
  const id = eventId();
  // One statement: the counter moves only while it is under the limit, and the ledger row appears only with it.
  const rows = await db()`
    WITH taken AS (
      INSERT INTO usage_counters AS c (subject, period, used)
      SELECT ${subject}, ${w.period}, 1 WHERE ${plan.sentryLimit}::int IS NULL OR ${plan.sentryLimit}::int > 0
      ON CONFLICT (subject, period) DO UPDATE SET used = c.used + 1, updated_at = now()
        WHERE ${plan.sentryLimit}::int IS NULL OR c.used < ${plan.sentryLimit}::int
      RETURNING c.used),
    logged AS (
      INSERT INTO usage_events (id, subject, user_id, channel, kind, period, status)
      SELECT ${id}, ${subject}, ${uid}, 'sentry', 'message', ${w.period}, 'reserved' FROM taken RETURNING id)
    SELECT used FROM taken`;
  if (rows.length) {
    await noticeUsage(payer, 'Sentry messages', Number(rows[0].used), plan.sentryLimit, plan, orgName, w);
    return { ok: true, reservation: { id, subject, period: w.period } };
  }
  const limit = plan.sentryLimit ?? 0;
  return {
    ok: false, scope: 'sentry_monthly', limit, used: limit, resetsAtIso: w.end.toISOString(),
    message: `You've used all ${limit} Sentry messages on the ${plan.planName} plan this month. They reset on ${lagosDay(w.end)}.`,
  };
}

/** Takes one Sentry message: from the team's shared allowance first, then from the person's own plan. */
export async function meterSentry(uid: string, isAdmin: boolean): Promise<MeterResult> {
  if (isAdmin) return { ok: true, reservation: null };
  const [team, own] = await Promise.all([teamPlanFor(uid), appLimitFor(uid)]);
  if (team) {
    const shared = await takeSentry(uid, team, team.ownerId, team.orgName);
    if (shared.ok === true) return shared;
  }
  return takeSentry(uid, own, uid, null);
}

export interface SentryUsage { used: number; limit: number | null; remaining: number | null; resetsAtIso: string }

/** Messages this person can still send: their team's shared allowance plus their own. */
export async function sentryUsageFor(uid: string, isAdmin: boolean): Promise<SentryUsage> {
  const one = async (plan: AppLimits, payer: string) => {
    const w = await usageWindow(payer);
    return { limit: plan.sentryLimit, used: await usedIn(sentrySubject(payer), w.period), end: w.end };
  };
  const [team, own] = await Promise.all([teamPlanFor(uid), appLimitFor(uid)]);
  const parts = await Promise.all([one(own, uid), ...(team ? [one(team, team.ownerId)] : [])]);
  const unlimited = isAdmin || parts.some((p) => p.limit === null);
  const limit = unlimited ? null : parts.reduce((n, p) => n + p.limit!, 0);
  return {
    used: parts.reduce((n, p) => n + p.used, 0), limit,
    remaining: unlimited ? null : parts.reduce((n, p) => n + Math.max(0, p.limit! - p.used), 0),
    resetsAtIso: new Date(Math.min(...parts.map((p) => p.end.getTime()))).toISOString(),
  };
}

/** How far back this person's saved reports are shown: the longer of their own plan and their team's. null = all. */
export async function historyDaysFor(uid: string): Promise<number | null> {
  const plans = [await appLimitFor(uid), await teamPlanFor(uid)].filter((p) => p !== null);
  return plans.some((p) => p.historyDays === null) ? null : Math.max(...plans.map((p) => p.historyDays!));
}

export async function meterCheck(opts: { uid: string | null; isAdmin: boolean; ip: string; secret: string; kind: CheckKind }): Promise<MeterResult> {
  if (opts.isAdmin) return { ok: true, reservation: null };
  const now = new Date();

  if (opts.uid) {
    const { uid, kind } = opts;
    const [team, own] = await Promise.all([teamPlanFor(uid), appLimitFor(uid)]);
    if (!team) return takeFromPlan(uid, kind, own, uid, null);
    const shared = await takeFromPlan(uid, kind, team, team.ownerId, team.orgName);
    if (shared.ok === true) return shared;
    const mine = await takeFromPlan(uid, kind, own, uid, null);
    if (mine.ok === true) return mine;
    if (shared.scope === 'plan_monthly' && mine.scope === 'plan_monthly') {
      return { ...mine, message: `${team.orgName}'s shared checks and your own are used up for this month. Your own reset on ${lagosDay(new Date(mine.resetsAtIso))}, the shared ones on ${lagosDay(new Date(shared.resetsAtIso))}.` };
    }
    // Whichever frees up first is the useful answer.
    return shared.resetsAtIso <= mine.resetsAtIso ? shared : mine;
  }

  const { guest_daily_checks } = await getSettings();
  const subject = guestSubject(opts.ip, opts.secret);
  const period = dayPeriod(now);
  const r = await takeGuest(subject, period, guest_daily_checks, opts.kind);
  if (r.ok === true) return { ok: true, reservation: r.reservation };
  return {
    ok: false,
    scope: 'guest_daily',
    limit: guest_daily_checks,
    used: r.used,
    resetsAtIso: nextDayStart(now).toISOString(),
    message:
      guest_daily_checks > 0
        ? `You've used today's ${guest_daily_checks} free checks without an account. Sign in to keep checking; it's free.`
        : 'Sign in to run a check. It is free.',
  };
}

/** Marks a reserved check as counted (the analysis produced a result). */
export async function settleCheck(res: Reservation | null): Promise<void> {
  if (!res) return;
  const sql = db();
  await sql`UPDATE usage_events SET status = 'counted', settled_at = now() WHERE id = ${res.id} AND status = 'reserved'`;
}

/** Gives a reserved check back (the analysis failed). Only once per reservation. */
export async function refundCheck(res: Reservation | null): Promise<void> {
  if (!res) return;
  const sql = db();
  const rows = await sql`UPDATE usage_events SET status = 'refunded', settled_at = now() WHERE id = ${res.id} AND status = 'reserved' RETURNING 1`;
  if (rows.length) {
    await sql`UPDATE usage_counters SET used = GREATEST(used - 1, 0), updated_at = now() WHERE subject = ${res.subject} AND period = ${res.period}`;
  }
}

/** Usage summary for the signed-in user's account page. */
export async function appUsageFor(uid: string): Promise<AppLimits & { used: number; periodStartIso: string; resetsAtIso: string }> {
  const [plan, w] = await Promise.all([appLimitFor(uid), usageWindow(uid)]);
  return { ...plan, used: await usedIn(userSubject(uid), w.period), periodStartIso: w.start.toISOString(), resetsAtIso: w.end.toISOString() };
}

/** What a member shares with their team this month, or null when they only have their own plan. */
export async function teamUsageFor(uid: string): Promise<{ orgName: string; planName: string; limit: number | null; used: number } | null> {
  const team = await teamPlanFor(uid);
  if (!team) return null;
  return { orgName: team.orgName, planName: team.planName, limit: team.limit, used: await usedIn(userSubject(team.ownerId), (await usageWindow(team.ownerId)).period) };
}
