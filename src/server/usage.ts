/**
 * In-app usage metering for checks run through /api/analyze/*.
 *
 * - Signed-in users: monthly limit from their plan (api_plans.app_monthly_checks,
 *   NULL = unlimited). Platform administrators are never limited.
 *   Plans can also cap checks per rolling minute and hour, per account
 *   (checks_per_minute, checks_per_hour; NULL = no cap).
 * - Guests: daily limit per IP address (setting guest_daily_checks). The IP is
 *   stored only as a keyed hash.
 * - Enforcement is atomic (take_app_check() for accounts, one conditional upsert
 *   for guests), so two parallel checks cannot both take the last unit.
 * - A check is reserved before analysis and refunded if the analysis fails, so
 *   people are only charged for checks that produced a result.
 * - Periods are UTC (same as API quotas): months reset on the 1st, days at
 *   00:00 UTC (01:00 in Lagos).
 */
import crypto from 'node:crypto';
import { db } from './db.ts';
import { notifyUser } from './notifications.ts';
import { getSettings } from './settings.ts';

export type CheckKind = 'url' | 'qr' | 'document' | 'agreement';

export interface Reservation {
  id: string;
  subject: string;
  period: string;
}

export type MeterResult =
  | { ok: true; reservation: Reservation | null }
  | {
      ok: false;
      scope: 'guest_daily' | 'plan_monthly' | 'plan_hour' | 'plan_minute';
      limit: number;
      used: number;
      resetsAtIso: string;
      /** Set for plan_minute and plan_hour. */
      retryAfterSeconds?: number;
      message: string;
    };

export function monthPeriod(now = new Date()): string {
  return `m:${now.toISOString().slice(0, 7)}`;
}
export function dayPeriod(now = new Date()): string {
  return `d:${now.toISOString().slice(0, 10)}`;
}
export function nextMonthStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}
export function nextDayStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

/** Keyed hash of the IP: the same address maps to the same subject, but the address can't be read back. */
export function guestSubject(ip: string, secret: string): string {
  return `guest:${crypto.createHmac('sha256', secret).update(`guest-ip:${ip}`).digest('hex').slice(0, 40)}`;
}
export function userSubject(uid: string): string {
  return `user:${uid}`;
}

export interface AppLimits {
  planId: string;
  planName: string;
  /** Checks per month. */
  limit: number | null;
  perMinute: number | null;
  perHour: number | null;
}

/** The in-app limits for a user: their plan, else the default plan. null = unlimited. */
export async function appLimitFor(uid: string): Promise<AppLimits> {
  const sql = db();
  const [r] = await sql`
    SELECT p.id, p.name, p.app_monthly_checks, p.checks_per_minute, p.checks_per_hour FROM api_plans p
    WHERE p.id = effective_plan_id(${uid})`;
  if (!r) return { planId: 'none', planName: 'No plan', limit: null, perMinute: null, perHour: null };
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return { planId: String(r.id), planName: String(r.name), limit: num(r.app_monthly_checks), perMinute: num(r.checks_per_minute), perHour: num(r.checks_per_hour) };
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

export async function meterCheck(opts: { uid: string | null; isAdmin: boolean; ip: string; secret: string; kind: CheckKind }): Promise<MeterResult> {
  if (opts.isAdmin) return { ok: true, reservation: null };
  const now = new Date();

  if (opts.uid) {
    const plan = await appLimitFor(opts.uid);
    const subject = userSubject(opts.uid);
    const period = monthPeriod(now);
    const id = eventId();
    const [r] = await db()`
      SELECT outcome, month_used, EXTRACT(EPOCH FROM retry_at - clock_timestamp()) AS wait_seconds
      FROM take_app_check(${id}, ${subject}, ${opts.uid}, ${opts.kind}, ${period}, ${plan.limit}::int, ${plan.perMinute}::int, ${plan.perHour}::int)`;
    if (r.outcome === 'ok') {
      const used = Number(r.month_used);
      if (plan.limit !== null && (used === plan.limit || used === Math.ceil(plan.limit * 0.8))) {
        const all = used === plan.limit;
        await notifyUser(opts.uid, {
          kind: 'usage',
          title: all ? "You've used all your checks" : "You've used 80% of your checks",
          body: `${used} of ${plan.limit} checks used on the ${plan.planName} plan this month. They reset on ${nextMonthStart(now).toUTCString().slice(5, 16)}.`,
          page: 'billing',
          dedupeKey: `usage:${opts.uid}:${period}:${all ? 100 : 80}:${plan.limit}`,
        });
      }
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
    const resets = nextMonthStart(now);
    return {
      ok: false,
      scope: 'plan_monthly',
      limit: plan.limit ?? 0,
      used: Number(r.month_used),
      resetsAtIso: resets.toISOString(),
      message: `You've used all ${plan.limit ?? 0} checks on the ${plan.planName} plan this month. Your checks reset on ${resets.toUTCString().slice(5, 16)}.`,
    };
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
  const now = new Date();
  const [plan, used] = await Promise.all([appLimitFor(uid), usedIn(userSubject(uid), monthPeriod(now))]);
  return {
    ...plan,
    used,
    periodStartIso: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString(),
    resetsAtIso: nextMonthStart(now).toISOString(),
  };
}
