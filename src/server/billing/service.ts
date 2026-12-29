/**
 * Subscription billing. The backend alone decides what someone has paid for:
 *
 * - Prices come from api_plans (kobo, VAT-exclusive) or, in another currency,
 *   from the published regional prices (pricing.ts). VAT (setting vat_percent)
 *   is added at checkout. The browser only sends a plan id and an interval.
 * - "Kobo" in a name means the smallest unit of the row's currency.
 * - A subscription keeps the price and currency it was bought at. Price and
 *   country changes only matter to the next purchase.
 * - A payment row is created before Paystack is called. A subscription
 *   changes only after Paystack confirms the exact amount and currency, through the
 *   callback or a signed webhook. Settlement is one database transaction that
 *   runs at most once per payment (status gate + stamp), so duplicate
 *   callbacks and webhooks are harmless.
 * - One subscription per account. Upgrades take effect at once and are
 *   charged the new price less credit for unused time. Downgrades and
 *   yearly-to-monthly switches are scheduled for the next renewal.
 * - Renewals: the cron charges the saved card (charge_authorization). If it
 *   fails, the subscription is past due and keeps its plan for the grace
 *   period (setting billing_grace_days), retried daily, then expires to free.
 *   Cancelling keeps the plan until the period ends. Data is never deleted.
 *   People hear about a renewal three days before it.
 */
import crypto from 'node:crypto';
import { db } from '../db.ts';
import { publicOrigin } from '../config.ts';
import { linkOrigin } from '../../shared/site.ts';
import { getSettings } from '../settings.ts';
import { sendEmail } from '../email.ts';
import { notifyUser } from '../notifications.ts';
import { receiptEmail, renewalDueEmail, renewalFailedEmail, subscriptionEndedEmail } from '../emailTemplates.ts';
import type { Audience } from '../plans.ts';
import { decryptSecret, encryptSecret } from '../webhooks.ts';
import { money } from '../../shared/currencies.ts';
import { marketFor, providersFor } from './pricing.ts';
import { billingProvider } from './providers.ts';
import { ProviderError, type BillingProviderId, type ProviderTransaction } from './types.ts';

export type Interval = 'monthly' | 'yearly';
export const INTERVALS: Interval[] = ['monthly', 'yearly'];
const MIN_CHARGE_KOBO = 10_000; // ₦100

export class BillingError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409 | 502 | 503 = 400, readonly code = 'billing_error') {
    super(message);
  }
}

const AUDIENCE_LABEL: Record<Audience, string> = { personal: 'Personal', organization: 'Organisation', developer: 'Developer' };

export function planLabel(p: { name: string; audience: Audience }, interval?: Interval): string {
  return `${AUDIENCE_LABEL[p.audience]} ${p.name}${interval ? ` (${interval})` : ''}`;
}

const longDay = (d: Date) => d.toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' });

/* ─────────────────────────────── Arithmetic ─────────────────────────────── */

/** Same day next month/year; clamps to the month's last day (31 Jan → 28/29 Feb). */
export function addInterval(from: Date, interval: Interval): Date {
  const y = from.getUTCFullYear() + (interval === 'yearly' ? 1 : 0);
  const m = from.getUTCMonth() + (interval === 'monthly' ? 1 : 0);
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(from.getUTCDate(), lastDay), from.getUTCHours(), from.getUTCMinutes(), from.getUTCSeconds()));
}

export function vatOf(subtotalKobo: number, ratePercent: number): number {
  return Math.round((subtotalKobo * Math.round(ratePercent * 100)) / 10_000);
}

/** Unused share of the current period, as kobo of what was paid for it. */
export function unusedCredit(paidPriceKobo: number, periodStart: Date, periodEnd: Date, now = new Date()): number {
  const total = periodEnd.getTime() - periodStart.getTime();
  if (total <= 0) return 0;
  const left = Math.min(Math.max(periodEnd.getTime() - now.getTime(), 0), total);
  return Math.floor((paidPriceKobo * left) / total);
}

/* ───────────────────────────────── Loading ──────────────────────────────── */

export interface PlanRow {
  id: string;
  audience: Audience;
  name: string;
  description: string | null;
  isDefault: boolean;
  active: boolean;
  priceMonthlyKobo: number;
  priceYearlyKobo: number;
  appMonthlyChecks: number | null;
  liveMonthlyQuota: number;
  testMonthlyQuota: number;
  checksPerMinute: number | null;
  checksPerHour: number | null;
  ratePerMinute: number;
  maxKeys: number;
  maxWebhooks: number;
  sentryMonthlyMessages: number | null;
  historyDays: number | null;
  maxMembers: number | null;
  activityDays: number | null;
  sortOrder: number;
  browserGuard: boolean;
}

export function planRow(r: Record<string, unknown>): PlanRow {
  return {
    id: String(r.id),
    audience: String(r.audience) as Audience,
    name: String(r.name),
    description: (r.description as string | null) ?? null,
    isDefault: r.is_default === true,
    active: r.active !== false,
    priceMonthlyKobo: Number(r.price_monthly_kobo),
    priceYearlyKobo: Number(r.price_yearly_kobo),
    appMonthlyChecks: r.app_monthly_checks === null ? null : Number(r.app_monthly_checks),
    checksPerMinute: r.checks_per_minute == null ? null : Number(r.checks_per_minute),
    checksPerHour: r.checks_per_hour == null ? null : Number(r.checks_per_hour),
    liveMonthlyQuota: Number(r.live_monthly_quota),
    testMonthlyQuota: Number(r.test_monthly_quota),
    ratePerMinute: Number(r.rate_per_minute),
    maxKeys: Number(r.max_keys),
    maxWebhooks: Number(r.max_webhooks),
    sentryMonthlyMessages: r.sentry_monthly_messages == null ? null : Number(r.sentry_monthly_messages),
    historyDays: r.history_days == null ? null : Number(r.history_days),
    maxMembers: r.max_members == null ? null : Number(r.max_members),
    activityDays: r.activity_days == null ? null : Number(r.activity_days),
    sortOrder: Number(r.sort_order),
    browserGuard: r.browser_guard === true,
  };
}

/** The limits people see when they compare plans (public price list and billing page). */
export function planLimits(p: PlanRow) {
  return {
    appMonthlyChecks: p.appMonthlyChecks,
    checksPerMinute: p.checksPerMinute,
    checksPerHour: p.checksPerHour,
    sentryMonthlyMessages: p.sentryMonthlyMessages,
    historyDays: p.historyDays,
    browserGuard: p.browserGuard,
    ...(p.audience === 'organization' ? { maxMembers: p.maxMembers, activityDays: p.activityDays } : {}),
    // Personal plans have no API access.
    ...(p.audience !== 'personal'
      ? { liveMonthlyQuota: p.liveMonthlyQuota, testMonthlyQuota: p.testMonthlyQuota, ratePerMinute: p.ratePerMinute, maxKeys: p.maxKeys, maxWebhooks: p.maxWebhooks }
      : {}),
  };
}

export function priceFor(p: PlanRow, interval: Interval): number {
  return interval === 'yearly' ? p.priceYearlyKobo : p.priceMonthlyKobo;
}

/** Monthly-equivalent price, used to rank plans for upgrade vs downgrade. */
function monthlyValue(p: PlanRow, interval: Interval): number {
  return interval === 'yearly' ? p.priceYearlyKobo / 12 : p.priceMonthlyKobo;
}

export interface SubRow {
  id: string;
  userId: string;
  planId: string;
  interval: Interval;
  status: 'active' | 'past_due' | 'cancelled' | 'expired' | 'suspended';
  periodStart: Date;
  periodEnd: Date;
  cancelAtPeriodEnd: boolean;
  pendingPlanId: string | null;
  pendingInterval: Interval | null;
  graceUntil: Date | null;
  renewalAttempts: number;
  hasCard: boolean;
  cardBrand: string | null;
  cardLast4: string | null;
  cardExp: string | null;
  suspendedReason: string | null;
  endedAt: Date | null;
  authorizationEnc: string | null;
  /** What was agreed: every renewal charges this. */
  currency: string;
  priceMinor: number | null;
  pendingPriceMinor: number | null;
  /** Who holds the saved card. */
  provider: BillingProviderId;
}

function subRow(r: Record<string, unknown>): SubRow {
  const d = (v: unknown) => (v ? new Date(String(v instanceof Date ? v.toISOString() : v)) : null);
  return {
    id: String(r.id),
    userId: String(r.user_id),
    planId: String(r.plan_id),
    interval: r.billing_interval as Interval,
    status: r.status as SubRow['status'],
    periodStart: d(r.current_period_start)!,
    periodEnd: d(r.current_period_end)!,
    cancelAtPeriodEnd: r.cancel_at_period_end === true,
    pendingPlanId: (r.pending_plan_id as string | null) ?? null,
    pendingInterval: (r.pending_interval as Interval | null) ?? null,
    graceUntil: d(r.grace_until),
    renewalAttempts: Number(r.renewal_attempts ?? 0),
    hasCard: Boolean(r.authorization_enc),
    cardBrand: (r.card_brand as string | null) ?? null,
    cardLast4: (r.card_last4 as string | null) ?? null,
    cardExp: (r.card_exp as string | null) ?? null,
    suspendedReason: (r.suspended_reason as string | null) ?? null,
    endedAt: d(r.ended_at),
    authorizationEnc: (r.authorization_enc as string | null) ?? null,
    currency: String(r.currency ?? 'NGN'),
    priceMinor: r.price_minor == null ? null : Number(r.price_minor),
    pendingPriceMinor: r.pending_price_minor == null ? null : Number(r.pending_price_minor),
    provider: r.provider as BillingProviderId,
  };
}

/** A subscription that currently gives its plan (same rule as effective_plan_id). */
export function inForce(s: SubRow | null, now = new Date()): boolean {
  if (!s) return false;
  if (s.status === 'active') return s.periodEnd.getTime() > now.getTime() - 86_400_000;
  if (s.status === 'past_due') return !!s.graceUntil && s.graceUntil.getTime() > now.getTime();
  return false;
}

async function loadAccount(uid: string): Promise<{ email: string; name: string; country: string | null; accountType: string | null; audience: Audience }> {
  const sql = db();
  // plan_audience_of() is the single rule (account type, developer tools, organisation ownership).
  const [u] = await sql`SELECT email, display_name, first_name, country, account_type, plan_audience_of(id) AS audience FROM app_users WHERE id = ${uid}`;
  if (!u) throw new BillingError('Account not found.', 404);
  return {
    email: String(u.email),
    name: String(u.first_name || u.display_name || u.email),
    country: (u.country as string | null) ?? null,
    accountType: (u.account_type as string | null) ?? null,
    audience: u.audience as Audience,
  };
}

export async function loadPlan(id: string): Promise<PlanRow | null> {
  const sql = db();
  const [r] = await sql`SELECT * FROM api_plans WHERE id = ${id}`;
  return r ? planRow(r) : null;
}

export async function loadSubscription(uid: string): Promise<SubRow | null> {
  const sql = db();
  const [r] = await sql`SELECT * FROM subscriptions WHERE user_id = ${uid}`;
  return r ? subRow(r) : null;
}

/** What was paid (ex-VAT, before credit) for the subscription's current period. */
async function paidForCurrentPeriod(sub: SubRow, plan: PlanRow): Promise<number> {
  const sql = db();
  const [r] = await sql`
    SELECT price_kobo FROM payments
    WHERE user_id = ${sub.userId} AND currency = ${sub.currency} AND status IN ('success', 'partially_refunded') AND period_end = ${sub.periodEnd.toISOString()}
    ORDER BY paid_at DESC LIMIT 1`;
  return r ? Number(r.price_kobo) : (sub.priceMinor ?? (sub.currency === 'NGN' ? priceFor(plan, sub.interval) : 0));
}

/** Today's price of a plan in a currency. null = it has none there. */
async function priceIn(plan: PlanRow, interval: Interval, currency: string, country: string | null): Promise<number | null> {
  if (currency === 'NGN') return priceFor(plan, interval);
  const p = (await marketFor(country)).priceOf(plan, currency);
  return p ? p[interval] : null;
}

/** What the next renewal charges, before VAT: the scheduled plan's price, or the one agreed when this plan was bought. */
export async function renewalPrice(sub: SubRow, plan: PlanRow, country: string | null): Promise<number | null> {
  const agreed = sub.pendingPlanId ? sub.pendingPriceMinor : sub.priceMinor;
  return agreed ?? priceIn(plan, sub.pendingInterval ?? sub.interval, sub.currency, country);
}

/* ──────────────────────────────── Quoting ───────────────────────────────── */

/** Credit for unused time counts in whole hours, so the total shown is the total charged a minute later. */
const startOfHour = () => new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000);

export type Quote =
  | {
      kind: 'new' | 'upgrade'; plan: PlanRow; interval: Interval; currency: string; priceVersionId: number | null;
      priceKobo: number; creditKobo: number; subtotalKobo: number; vatRate: number; vatKobo: number; totalKobo: number;
      /** About what the total is in the person's own currency, when that cannot be charged. Only a guide. */
      local: { currency: string; totalMinor: number } | null;
    }
  | { kind: 'downgrade'; plan: PlanRow; interval: Interval; currency: string; priceKobo: number; effectiveIso: string }
  | { kind: 'cancel'; effectiveIso: string };

/**
 * Works out what choosing (planId, interval) means for this account now.
 * Throws BillingError with a plain-language reason when it isn't allowed.
 */
export async function quote(uid: string, planId: string, interval: Interval, now = startOfHour()): Promise<Quote> {
  if (!INTERVALS.includes(interval)) throw new BillingError('Choose monthly or yearly billing.');
  const [account, plan, sub, settings] = await Promise.all([loadAccount(uid), loadPlan(planId), loadSubscription(uid), getSettings()]);
  if (!plan) throw new BillingError('That plan does not exist.', 404);
  if (plan.audience !== account.audience) {
    const how =
      plan.audience === 'developer'
        ? 'Turn on developer tools in Settings to choose a developer plan.'
        : plan.audience === 'organization'
          ? 'Switch your account to a business or institution account in Settings to choose an organisation plan.'
          : 'Personal plans are for accounts without developer tools or an organisation.';
    throw new BillingError(`That plan is for ${AUDIENCE_LABEL[plan.audience].toLowerCase()} accounts. ${how}`, 403, 'wrong_audience');
  }
  if (sub?.status === 'suspended') throw new BillingError('Your subscription is suspended. Contact support to restore it.', 409, 'suspended');
  if (sub?.status === 'past_due' && inForce(sub, now)) throw new BillingError('Your last renewal payment did not go through. Pay it first, then change plan.', 409, 'past_due');

  const current = inForce(sub, now) ? sub : null;
  const vatRate = settings.vat_percent;

  // Choosing the free plan = cancel at the end of the paid period.
  if (plan.isDefault) {
    if (!current) throw new BillingError('You are already on the free plan.', 409, 'no_change');
    return { kind: 'cancel', effectiveIso: current.periodEnd.toISOString() };
  }
  if (!plan.active) throw new BillingError('That plan is not available any more.', 409, 'plan_inactive');
  if (priceFor(plan, interval) <= 0) throw new BillingError('That plan has no price for this billing period.', 409);
  const market = await marketFor(account.country);
  // A running subscription stays in the currency it was bought in, wherever the person lives now.
  let currency = current ? current.currency : market.chargeCurrency;
  let price = await priceIn(plan, interval, currency, account.country);
  if (price === null && !current) {
    currency = 'NGN';
    price = priceFor(plan, interval);
  }
  if (price === null) throw new BillingError(`This plan has no price in ${currency} yet. Contact support to change plan.`, 409, 'no_regional_price');
  const priceVersionId = currency === 'NGN' ? null : (market.version?.id ?? null);
  const local = (totalKobo: number) => {
    const p = market.currency === currency ? null : market.priceOf(plan);
    return p && price ? { currency: market.currency, totalMinor: Math.round((totalKobo * p[interval]) / price) } : null;
  };

  if (!current) {
    if (!settings.billing_checkout_open) throw new BillingError('New subscriptions are paused right now. Please try again later.', 503, 'checkout_closed');
    const vat = vatOf(price, vatRate);
    return { kind: 'new', plan, interval, currency, priceVersionId, priceKobo: price, creditKobo: 0, subtotalKobo: price, vatRate, vatKobo: vat, totalKobo: price + vat, local: local(price + vat) };
  }

  const curPlan = await loadPlan(current.planId);
  if (!curPlan) throw new BillingError('Your current plan could not be loaded.', 409);
  if (current.planId === plan.id && current.interval === interval) {
    throw new BillingError(current.cancelAtPeriodEnd ? 'This plan is set to end. Choose "Keep my plan" to continue it.' : 'You are already on this plan.', 409, 'no_change');
  }

  const isUpgrade =
    !(current.interval === 'yearly' && interval === 'monthly') &&
    (monthlyValue(plan, interval) > monthlyValue(curPlan, current.interval) || (plan.id === current.planId && interval === 'yearly'));

  if (!isUpgrade) {
    return { kind: 'downgrade', plan, interval, currency, priceKobo: price, effectiveIso: current.periodEnd.toISOString() };
  }
  if (!settings.billing_checkout_open) throw new BillingError('Plan changes are paused right now. Please try again later.', 503, 'checkout_closed');
  const paid = await paidForCurrentPeriod(current, curPlan);
  let credit = unusedCredit(paid, current.periodStart, current.periodEnd, now);
  // The least we charge is ₦100, or the same share of the price in another currency.
  const least = currency === 'NGN' ? MIN_CHARGE_KOBO : Math.max(1, Math.ceil((price * MIN_CHARGE_KOBO) / priceFor(plan, interval)));
  credit = Math.min(credit, Math.max(price - least, 0));
  const subtotal = price - credit;
  const vat = vatOf(subtotal, vatRate);
  return { kind: 'upgrade', plan, interval, currency, priceVersionId, priceKobo: price, creditKobo: credit, subtotalKobo: subtotal, vatRate, vatKobo: vat, totalKobo: subtotal + vat, local: local(subtotal + vat) };
}

/* ─────────────────────────────── Checkout ───────────────────────────────── */

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(12).toString('hex')}`;
}
function newReference(): string {
  return `chk_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
}

export type CheckoutResult =
  | { action: 'redirect'; authorizationUrl: string; reference: string; totalKobo: number; currency: string }
  | { action: 'scheduled'; planId: string; interval: Interval; effectiveIso: string }
  | { action: 'cancelling'; effectiveIso: string };

async function createPaymentAndRedirect(
  uid: string,
  email: string,
  origin: string,
  providerId: string | undefined,
  p: { purpose: 'new' | 'upgrade' | 'renewal'; plan: PlanRow; interval: Interval; currency: string; priceVersionId: number | null; priceKobo: number; creditKobo: number; subtotalKobo: number; vatRate: number; vatKobo: number; totalKobo: number; periodStart?: Date; periodEnd?: Date }
): Promise<CheckoutResult> {
  const mine = p.purpose === 'new' ? null : await loadSubscription(uid);
  const offered = await providersFor(p.currency, mine ? billingProvider(mine.provider) : undefined);
  if (!offered.length) throw new BillingError('Payments are not set up yet. Please try again later.', 503, 'provider_unconfigured');
  const provider = providerId ? offered.find((x) => x.id === providerId) : offered[0];
  if (!provider) throw new BillingError('That way to pay is not available right now. Choose another one.', 409, 'provider_unavailable');
  const sql = db();
  const id = newId('pay');
  const reference = newReference();
  await sql`
    INSERT INTO payments (id, user_id, reference, provider, purpose, plan_id, billing_interval, price_kobo, credit_kobo, subtotal_kobo, vat_rate, vat_kobo, total_kobo, period_start, period_end, currency, price_version_id)
    VALUES (${id}, ${uid}, ${reference}, ${provider.id}, ${p.purpose}, ${p.plan.id}, ${p.interval}, ${p.priceKobo}, ${p.creditKobo}, ${p.subtotalKobo}, ${p.vatRate}, ${p.vatKobo}, ${p.totalKobo},
            ${p.periodStart?.toISOString() ?? null}, ${p.periodEnd?.toISOString() ?? null}, ${p.currency}, ${p.priceVersionId})`;
  try {
    const { authorizationUrl } = await provider.initialize({
      email,
      amountKobo: p.totalKobo,
      currency: p.currency,
      reference,
      callbackUrl: `${origin}/api/billing/${provider.id}/callback`,
      metadata: { payment_id: id, user_id: uid, plan_id: p.plan.id, interval: p.interval, purpose: p.purpose },
    });
    return { action: 'redirect', authorizationUrl, reference, totalKobo: p.totalKobo, currency: p.currency };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await sql`UPDATE payments SET status = 'failed', failure_reason = ${msg.slice(0, 300)}, updated_at = now() WHERE id = ${id} AND status = 'pending'`;
    console.error('[billing] initialize failed:', msg);
    throw new BillingError('We could not reach the payment provider. Please try again in a moment.', 502, 'provider_error');
  }
}

/** Price plus VAT: what one renewal takes. */
export const withVat = (price: number, vatRate: number) => price + vatOf(price, vatRate);

export async function startCheckout(uid: string, planId: string, interval: Interval, origin: string, providerId?: string, shown?: { totalKobo: number; currency: string }): Promise<CheckoutResult> {
  const q = await quote(uid, planId, interval);
  if (shown && (q.kind === 'new' || q.kind === 'upgrade') && (q.totalKobo !== shown.totalKobo || q.currency !== shown.currency)) {
    throw new BillingError('The price has just changed. Close this and choose the plan again to see the new total.', 409, 'price_changed');
  }
  const sql = db();
  if (q.kind === 'cancel') {
    await sql`UPDATE subscriptions SET cancel_at_period_end = true, pending_plan_id = NULL, pending_interval = NULL, pending_price_minor = NULL, updated_at = now() WHERE user_id = ${uid}`;
    return { action: 'cancelling', effectiveIso: q.effectiveIso };
  }
  if (q.kind === 'downgrade') {
    await sql`UPDATE subscriptions SET pending_plan_id = ${q.plan.id}, pending_interval = ${q.interval}, pending_price_minor = ${q.priceKobo}, cancel_at_period_end = false, updated_at = now() WHERE user_id = ${uid}`;
    return { action: 'scheduled', planId: q.plan.id, interval: q.interval, effectiveIso: q.effectiveIso };
  }
  const account = await loadAccount(uid);
  return createPaymentAndRedirect(uid, account.email, origin, providerId, { purpose: q.kind, ...q });
}

/** Pays an overdue renewal by hand (new card, bank transfer, USSD...). */
export async function payOverdue(uid: string, origin: string, providerId?: string): Promise<CheckoutResult> {
  const sub = await loadSubscription(uid);
  if (!sub || sub.status !== 'past_due' || !inForce(sub)) throw new BillingError('There is no overdue payment on your account.', 409, 'no_overdue');
  const plan = await loadPlan(sub.pendingPlanId ?? sub.planId);
  if (!plan) throw new BillingError('Your plan could not be loaded.', 409);
  const interval = sub.pendingInterval ?? sub.interval;
  const [{ vat_percent }, account] = await Promise.all([getSettings(), loadAccount(uid)]);
  const price = await renewalPrice(sub, plan, account.country);
  if (!price) throw new BillingError('Your plan could not be loaded.', 409);
  const vat = vatOf(price, vat_percent);
  return createPaymentAndRedirect(uid, account.email, origin, providerId, {
    purpose: 'renewal',
    plan,
    interval,
    currency: sub.currency,
    priceVersionId: null,
    priceKobo: price,
    creditKobo: 0,
    subtotalKobo: price,
    vatRate: vat_percent,
    vatKobo: vat,
    totalKobo: price + vat,
    periodStart: sub.periodEnd,
    periodEnd: addInterval(sub.periodEnd, interval),
  });
}

export async function cancelAtPeriodEnd(uid: string): Promise<SubRow> {
  const sql = db();
  const [r] = await sql`
    UPDATE subscriptions SET cancel_at_period_end = true, pending_plan_id = NULL, pending_interval = NULL, pending_price_minor = NULL, updated_at = now()
    WHERE user_id = ${uid} AND status IN ('active', 'past_due') RETURNING *`;
  if (!r) throw new BillingError('You have no paid plan to cancel.', 409, 'no_subscription');
  return subRow(r);
}

export async function resume(uid: string): Promise<SubRow> {
  const sql = db();
  const [r] = await sql`
    UPDATE subscriptions SET cancel_at_period_end = false, updated_at = now()
    WHERE user_id = ${uid} AND status = 'active' AND cancel_at_period_end AND current_period_end > now() RETURNING *`;
  if (!r) throw new BillingError('There is no ending plan to keep.', 409, 'no_change');
  return subRow(r);
}

export async function undoScheduledChange(uid: string): Promise<SubRow> {
  const sql = db();
  const [r] = await sql`
    UPDATE subscriptions SET pending_plan_id = NULL, pending_interval = NULL, pending_price_minor = NULL, updated_at = now()
    WHERE user_id = ${uid} AND pending_plan_id IS NOT NULL RETURNING *`;
  if (!r) throw new BillingError('There is no scheduled change.', 409, 'no_change');
  return subRow(r);
}

/* ────────────────────────────── Settlement ──────────────────────────────── */

export type SettleOutcome = 'settled' | 'already_settled' | 'failed' | 'pending' | 'unknown_reference' | 'mismatch';

/**
 * Confirms a payment with the company that took it and, the first time it succeeds, applies it
 * (subscription + invoice) in one transaction. Safe to call any number of
 * times, from the callback, the webhook or the renewal job.
 */
export async function settleByReference(reference: string, known?: ProviderTransaction, origin?: string, transactionId?: string): Promise<SettleOutcome> {
  const sql = db();
  const [pay] = await sql`SELECT * FROM payments WHERE reference = ${reference}`;
  if (!pay) return 'unknown_reference';
  if (pay.status === 'success' || pay.status === 'refunded' || pay.status === 'partially_refunded') return 'already_settled';

  // Always confirm with the provider: a webhook body or redirect alone is never proof.
  const tx = known && known.status !== 'success' ? known : await billingProvider(pay.provider).verify(reference, transactionId);
  if (!tx) return 'unknown_reference';
  if (tx.status === 'pending') return 'pending';
  if (tx.status !== 'success') {
    await sql`
      UPDATE payments SET status = ${tx.status === 'abandoned' ? 'abandoned' : 'failed'}, gateway_response = ${tx.gatewayResponse},
        failure_reason = ${tx.gatewayResponse}, channel = ${tx.channel}, updated_at = now()
      WHERE id = ${pay.id} AND status IN ('pending', 'abandoned')`;
    return 'failed';
  }
  if (tx.amountKobo !== Number(pay.total_kobo) || tx.currency !== pay.currency) {
    console.error(`[billing] amount mismatch on ${reference}: expected ${pay.total_kobo} ${pay.currency}, got ${tx.amountKobo} ${tx.currency}`);
    await sql`
      UPDATE payments SET status = 'failed', failure_reason = ${`Amount mismatch: received ${tx.amountKobo} ${tx.currency}. Flagged for review.`}, updated_at = now()
      WHERE id = ${pay.id} AND status IN ('pending', 'abandoned', 'failed')`;
    return 'mismatch';
  }

  const interval = pay.billing_interval as Interval;
  const now = new Date();
  let periodStart = pay.period_start ? new Date(String(pay.period_start instanceof Date ? pay.period_start.toISOString() : pay.period_start)) : now;
  let periodEnd = pay.period_end ? new Date(String(pay.period_end instanceof Date ? pay.period_end.toISOString() : pay.period_end)) : addInterval(periodStart, interval);
  if (pay.purpose !== 'renewal' || periodEnd.getTime() <= now.getTime()) {
    // New plans, upgrades and very late renewals start now.
    periodStart = now;
    periodEnd = addInterval(now, interval);
  }
  const auth = tx.authorization?.reusable ? tx.authorization : null;
  const authEnc = auth ? encryptSecret(auth.code) : null;
  const plan = await loadPlan(String(pay.plan_id));
  const description = plan ? `ChekueIT ${planLabel(plan, interval)}` : `ChekueIT plan ${pay.plan_id} (${interval})`;
  // Unique per call: only the call whose stamp landed applies the effects.
  const stamp = `${now.toISOString().slice(0, 23)}${crypto.randomInt(100, 999)}Z`;
  const paidAt = tx.paidAtIso ?? now.toISOString();

  const results = await sql.transaction([
    sql`UPDATE payments SET status = 'success', paid_at = ${paidAt}, channel = ${tx.channel}, gateway_response = ${tx.gatewayResponse},
          failure_reason = NULL, period_start = ${periodStart.toISOString()}, period_end = ${periodEnd.toISOString()}, updated_at = ${stamp}
        WHERE id = ${pay.id} AND status IN ('pending', 'abandoned', 'failed')`,
    sql`INSERT INTO subscriptions (id, user_id, plan_id, billing_interval, status, current_period_start, current_period_end,
          provider, authorization_enc, card_brand, card_last4, card_exp, customer_code, currency, price_minor, price_version_id)
        SELECT ${newId('sub')}, p.user_id, p.plan_id, p.billing_interval, 'active', ${periodStart.toISOString()}, ${periodEnd.toISOString()},
          p.provider, ${authEnc}, ${auth?.brand ?? null}, ${auth?.last4 ?? null}, ${auth?.exp ?? null}, ${tx.customerCode}, p.currency, p.price_kobo, p.price_version_id
        FROM payments p WHERE p.id = ${pay.id} AND p.updated_at = ${stamp}
        ON CONFLICT (user_id) DO UPDATE SET
          plan_id = EXCLUDED.plan_id, billing_interval = EXCLUDED.billing_interval, status = 'active',
          current_period_start = EXCLUDED.current_period_start, current_period_end = EXCLUDED.current_period_end,
          cancel_at_period_end = false, pending_plan_id = NULL, pending_interval = NULL, pending_price_minor = NULL, grace_until = NULL,
          currency = EXCLUDED.currency, price_minor = EXCLUDED.price_minor,
          price_version_id = COALESCE(EXCLUDED.price_version_id, subscriptions.price_version_id),
          renewal_attempts = 0, renewal_attempt_at = NULL, ended_at = NULL, suspended_reason = NULL,
          -- The provider goes with the saved card: an older card kept here stays with its own.
          provider = CASE WHEN EXCLUDED.authorization_enc IS NULL AND subscriptions.authorization_enc IS NOT NULL THEN subscriptions.provider ELSE EXCLUDED.provider END,
          authorization_enc = COALESCE(EXCLUDED.authorization_enc, subscriptions.authorization_enc),
          card_brand = CASE WHEN EXCLUDED.authorization_enc IS NULL THEN subscriptions.card_brand ELSE EXCLUDED.card_brand END,
          card_last4 = CASE WHEN EXCLUDED.authorization_enc IS NULL THEN subscriptions.card_last4 ELSE EXCLUDED.card_last4 END,
          card_exp = CASE WHEN EXCLUDED.authorization_enc IS NULL THEN subscriptions.card_exp ELSE EXCLUDED.card_exp END,
          customer_code = COALESCE(EXCLUDED.customer_code, subscriptions.customer_code),
          updated_at = now()`,
    sql`INSERT INTO invoices (id, number, payment_id, user_id, bill_to_name, bill_to_email, description, price_kobo, credit_kobo,
          subtotal_kobo, vat_rate, vat_kobo, total_kobo, period_start, period_end, currency)
        SELECT ${newId('inv')}, 'CHK-' || to_char(now() AT TIME ZONE 'Africa/Lagos', 'YYYY') || '-' || nextval('invoice_number_seq'),
          p.id, p.user_id, COALESCE(NULLIF(trim(concat_ws(' ', u.first_name, u.last_name)), ''), u.display_name), u.email, ${description},
          p.price_kobo, p.credit_kobo, p.subtotal_kobo, p.vat_rate, p.vat_kobo, p.total_kobo, p.period_start, p.period_end, p.currency
        FROM payments p JOIN app_users u ON u.id = p.user_id
        WHERE p.id = ${pay.id} AND p.updated_at = ${stamp}
        ON CONFLICT (payment_id) DO NOTHING`,
    sql`SELECT i.number, (p.updated_at = ${stamp}) AS mine FROM payments p LEFT JOIN invoices i ON i.payment_id = p.id WHERE p.id = ${pay.id}`,
  ]);
  const check = (results[3] as Array<Record<string, unknown>>)[0];
  if (!check?.mine) return 'already_settled';

  if (plan) {
    await notifyUser(String(pay.user_id), {
      kind: 'billing',
      title: 'Payment received',
      body: `We received ${money(Number(pay.total_kobo), String(pay.currency), true)} for ${planLabel(plan, interval)}. Your plan runs until ${longDay(periodEnd)}.`,
      page: 'billing',
      dedupeKey: `receipt:${pay.id}`,
    });
  }

  // Receipt (best effort, deduplicated by payment id).
  try {
    const account = await loadAccount(String(pay.user_id));
    if (plan) {
      const r = receiptEmail({
        name: account.name,
        appUrl: linkOrigin(origin ?? publicOrigin()),
        invoiceNumber: String(check.number ?? ''),
        planLabel: planLabel(plan, interval),
        currency: String(pay.currency),
        subtotalKobo: Number(pay.subtotal_kobo),
        creditKobo: Number(pay.credit_kobo),
        vatRate: Number(pay.vat_rate),
        vatKobo: Number(pay.vat_kobo),
        totalKobo: Number(pay.total_kobo),
        periodEndIso: periodEnd.toISOString(),
        renews: Boolean(auth),
      });
      await sendEmail({ dedupeKey: `receipt:${pay.id}`, kind: 'billing_receipt', userId: String(pay.user_id), to: account.email, ...r });
    }
  } catch (err) {
    console.error('[billing] receipt email failed:', err);
  }
  return 'settled';
}

/* ─────────────────────────────── Renewals ───────────────────────────────── */

/** Tells the person in the app and by email. */
async function notify(uid: string, key: string, kind: string, inApp: { title: string; body: string }, build: (a: { name: string; appUrl: string }) => { subject: string; html: string; text: string }) {
  await notifyUser(uid, { kind: 'billing', ...inApp, page: 'billing', dedupeKey: key });
  try {
    const account = await loadAccount(uid);
    await sendEmail({ dedupeKey: key, kind, userId: uid, to: account.email, ...build({ name: account.name, appUrl: publicOrigin() }) });
  } catch (err) {
    console.error(`[billing] ${kind} email failed:`, err);
  }
}

async function renewOne(sub: SubRow, graceDays: number, vatRate: number): Promise<string> {
  const sql = db();
  const plan = await loadPlan(sub.pendingPlanId ?? sub.planId);
  const interval = sub.pendingInterval ?? sub.interval;
  const account = await loadAccount(sub.userId);
  // The price agreed when the plan was bought, not today's.
  const price = plan ? await renewalPrice(sub, plan, account.country) : null;
  if (!plan || plan.isDefault || priceFor(plan, interval) <= 0 || !price) {
    // Nothing to charge (plan made free or removed): end the paid period.
    await sql`UPDATE subscriptions SET status = 'cancelled', ended_at = now(), updated_at = now() WHERE id = ${sub.id} AND status IN ('active', 'past_due')`;
    return 'ended_no_price';
  }
  const vat = vatOf(price, vatRate);
  const graceUntil = sub.graceUntil ?? new Date(sub.periodEnd.getTime() + graceDays * 86_400_000);

  const markPastDue = async (reason: string, amount: number) => {
    await sql`
      UPDATE subscriptions SET status = 'past_due', grace_until = ${graceUntil.toISOString()}, renewal_attempts = renewal_attempts + 1, updated_at = now()
      WHERE id = ${sub.id} AND status IN ('active', 'past_due')`;
    if (sub.renewalAttempts === 0) {
      await notify(sub.userId, `renewal_failed:${sub.id}:${sub.periodEnd.toISOString()}`, 'billing_renewal_failed', { title: 'Your renewal payment failed', body: `We couldn't take ${money(amount, sub.currency, true)} for ${planLabel(plan, interval)}. You keep the plan until ${longDay(graceUntil)}.` }, (a) =>
        renewalFailedEmail({ ...a, planLabel: planLabel(plan, interval), amountKobo: amount, currency: sub.currency, graceUntilIso: graceUntil.toISOString(), reason })
      );
    }
  };

  // Never charge twice for one period: finish an earlier renewal charge whose
  // outcome is still unknown, and leave alone a checkout the person started.
  const periodStart = sub.periodEnd;
  const [open] = await sql`
    SELECT reference, initiated_by FROM payments
    WHERE user_id = ${sub.userId} AND status = 'pending'
      AND ((initiated_by = 'system' AND purpose = 'renewal' AND period_start = ${periodStart.toISOString()})
        OR (initiated_by = 'user' AND created_at > now() - interval '2 hours'))
    ORDER BY created_at DESC LIMIT 1`;
  if (open) {
    if (open.initiated_by === 'user') return 'skipped_user_checkout';
    const outcome = await settleByReference(String(open.reference));
    if (outcome === 'settled' || outcome === 'already_settled') return 'renewed';
    if (outcome === 'pending') return 'charge_pending';
  }

  const provider = billingProvider(sub.provider);
  if (!sub.authorizationEnc || !provider.configured()) {
    await markPastDue('no saved card', price + vat);
    return 'past_due_no_card';
  }

  const id = newId('pay');
  const reference = newReference();
  const periodEnd = addInterval(periodStart, interval);
  await sql`
    INSERT INTO payments (id, user_id, reference, provider, purpose, plan_id, billing_interval, price_kobo, credit_kobo, subtotal_kobo, vat_rate, vat_kobo, total_kobo, period_start, period_end, initiated_by, currency)
    VALUES (${id}, ${sub.userId}, ${reference}, ${provider.id}, 'renewal', ${plan.id}, ${interval}, ${price}, 0, ${price}, ${vatRate}, ${vat}, ${price + vat},
            ${periodStart.toISOString()}, ${periodEnd.toISOString()}, 'system', ${sub.currency})`;
  let tx: ProviderTransaction;
  try {
    tx = await provider.chargeAuthorization({
      email: account.email,
      amountKobo: price + vat,
      currency: sub.currency,
      reference,
      authorizationCode: decryptSecret(sub.authorizationEnc),
      callbackUrl: `${publicOrigin()}/api/billing/${provider.id}/callback`,
      metadata: { payment_id: id, user_id: sub.userId, plan_id: plan.id, interval, purpose: 'renewal' },
    });
  } catch (err) {
    const msg = err instanceof ProviderError || err instanceof Error ? err.message : String(err);
    // Unknown outcome: leave the payment pending, the webhook or next run settles it.
    console.error('[billing] charge_authorization error:', msg);
    return 'charge_error';
  }
  if (tx.status === 'success') {
    const outcome = await settleByReference(reference);
    return outcome === 'settled' || outcome === 'already_settled' ? 'renewed' : `settle_${outcome}`;
  }
  if (tx.status === 'pending') return 'charge_pending';
  await sql`
    UPDATE payments SET status = 'failed', failure_reason = ${tx.gatewayResponse}, gateway_response = ${tx.gatewayResponse}, updated_at = now()
    WHERE id = ${id} AND status = 'pending'`;
  await markPastDue(tx.gatewayResponse ?? 'card declined', price + vat);
  return 'past_due_declined';
}

/**
 * Runs from the cron (every 5 minutes). Each step is a guarded UPDATE, so
 * overlapping runs cannot double-charge: a renewal is claimed by setting
 * renewal_attempt_at, at most once every 23 hours per subscription.
 */
export async function runBillingCycle(): Promise<Record<string, number>> {
  const sql = db();
  const settings = await getSettings();
  const counts: Record<string, number> = {};
  const bump = (k: string) => (counts[k] = (counts[k] ?? 0) + 1);

  // 1. Cancellations that reached their period end.
  const ended = await sql`
    UPDATE subscriptions s SET status = 'cancelled', ended_at = now(), updated_at = now()
    FROM api_plans p
    WHERE p.id = s.plan_id AND s.status IN ('active', 'past_due') AND s.cancel_at_period_end AND s.current_period_end <= now()
    RETURNING s.user_id, s.id, s.current_period_end, p.name, p.audience`;
  for (const r of ended) {
    bump('cancelled');
    await notify(String(r.user_id), `sub_ended:${r.id}:${new Date(String(r.current_period_end)).getTime()}`, 'billing_ended', { title: 'Your paid plan has ended', body: `${planLabel({ name: String(r.name), audience: r.audience as Audience })} ended as you asked. You're now on the free plan, and your history is kept.` }, (a) =>
      subscriptionEndedEmail({ ...a, planLabel: planLabel({ name: String(r.name), audience: r.audience as Audience }), why: 'cancelled' })
    );
  }

  // 2. Past-due subscriptions whose grace period is over.
  const expired = await sql`
    UPDATE subscriptions s SET status = 'expired', ended_at = now(), updated_at = now()
    FROM api_plans p
    WHERE p.id = s.plan_id AND s.status = 'past_due' AND s.grace_until <= now()
    RETURNING s.user_id, s.id, s.current_period_end, p.name, p.audience`;
  for (const r of expired) {
    bump('expired');
    await notify(String(r.user_id), `sub_expired:${r.id}:${new Date(String(r.current_period_end)).getTime()}`, 'billing_ended', { title: 'Your paid plan has ended', body: `We couldn't collect the renewal for ${planLabel({ name: String(r.name), audience: r.audience as Audience })}. You're now on the free plan, and your history is kept.` }, (a) =>
      subscriptionEndedEmail({ ...a, planLabel: planLabel({ name: String(r.name), audience: r.audience as Audience }), why: 'expired' })
    );
  }

  // 3. Renewals due (claimed atomically).
  const due = await sql`
    UPDATE subscriptions SET renewal_attempt_at = now(), updated_at = now()
    WHERE id IN (
      SELECT id FROM subscriptions
      WHERE status IN ('active', 'past_due') AND NOT cancel_at_period_end AND current_period_end <= now()
        AND (renewal_attempt_at IS NULL OR renewal_attempt_at < now() - interval '23 hours')
      ORDER BY current_period_end LIMIT 20
      FOR UPDATE SKIP LOCKED)
    RETURNING *`;
  for (const r of due) {
    try {
      bump(await renewOne(subRow(r), settings.billing_grace_days, settings.vat_percent));
    } catch (err) {
      bump('error');
      console.error('[billing] renewal failed:', err);
    }
  }

  // 4. Renewals coming up in the next three days: say so once per period.
  const soon = await sql`
    SELECT s.* FROM subscriptions s
    WHERE s.status = 'active' AND NOT s.cancel_at_period_end AND s.current_period_end > now() AND s.current_period_end <= now() + interval '3 days'
      AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.dedupe_key = 'renewal_due:' || s.id || ':' || floor(extract(epoch FROM s.current_period_end))::bigint)
    ORDER BY s.current_period_end LIMIT 50`;
  for (const r of soon) {
    const sub = subRow(r);
    const plan = await loadPlan(sub.pendingPlanId ?? sub.planId);
    const interval = sub.pendingInterval ?? sub.interval;
    if (!plan || priceFor(plan, interval) <= 0) continue;
    const price = await renewalPrice(sub, plan, (await loadAccount(sub.userId)).country);
    if (!price) continue;
    const total = price + vatOf(price, settings.vat_percent);
    const amount = money(total, sub.currency, true);
    const label = planLabel(plan, interval);
    await notify(sub.userId, `renewal_due:${sub.id}:${Math.floor(sub.periodEnd.getTime() / 1000)}`, 'billing_renewal_due', {
      title: 'Your plan renews soon',
      body: sub.hasCard
        ? `${label} renews on ${longDay(sub.periodEnd)}. We will charge ${amount}, VAT included, to your saved card.`
        : `${label} is due on ${longDay(sub.periodEnd)}: ${amount}, VAT included. You have no saved card, so you will need to pay by hand.`,
    }, (a) => renewalDueEmail({ ...a, planLabel: label, totalKobo: total, currency: sub.currency, dueIso: sub.periodEnd.toISOString(), hasCard: sub.hasCard }));
    bump('renewal_notice');
  }

  // 5. Checkouts nobody came back from. Ask the provider once more, in case the
  // person paid, closed the page and the webhook never arrived.
  const open = await sql`
    SELECT reference FROM payments
    WHERE status = 'pending' AND initiated_by = 'user' AND created_at BETWEEN now() - interval '24 hours' AND now() - interval '2 hours'
    ORDER BY created_at LIMIT 10`;
  const unreachable: string[] = [];
  for (const r of open) {
    try {
      const outcome = await settleByReference(String(r.reference));
      if (outcome === 'settled') bump('settled_late');
    } catch (err) {
      unreachable.push(String(r.reference)); // Still pending: the next run asks again.
      console.error('[billing] late check failed:', err instanceof Error ? err.message : err);
    }
  }
  // A late success still settles (abandoned is not final).
  const stale = await sql`
    UPDATE payments SET status = 'abandoned', updated_at = now()
    WHERE status = 'pending' AND initiated_by = 'user' AND created_at < now() - interval '2 hours'
      AND (created_at < now() - interval '24 hours' OR reference = ANY(${open.map((r) => String(r.reference)).filter((x) => !unreachable.includes(x))}::text[]))
    RETURNING id`;
  if (stale.length) counts.abandoned = stale.length;
  return counts;
}

/* ─────────────────────────────── Summaries ──────────────────────────────── */

export function subscriptionOut(s: SubRow | null, plan: PlanRow | null, pendingPlan: PlanRow | null) {
  if (!s) return null;
  return {
    id: s.id,
    planId: s.planId,
    planName: plan ? planLabel(plan) : s.planId,
    interval: s.interval,
    currency: s.currency,
    /** The agreed price before VAT, and what the next renewal charges. */
    priceMinor: s.priceMinor ?? (plan && s.currency === 'NGN' ? priceFor(plan, s.interval) : null),
    nextPriceMinor: s.pendingPlanId ? s.pendingPriceMinor : s.priceMinor,
    status: s.status,
    inForce: inForce(s),
    currentPeriodStartIso: s.periodStart.toISOString(),
    currentPeriodEndIso: s.periodEnd.toISOString(),
    cancelAtPeriodEnd: s.cancelAtPeriodEnd,
    pendingPlanId: s.pendingPlanId,
    pendingPlanName: pendingPlan ? planLabel(pendingPlan) : null,
    pendingInterval: s.pendingInterval,
    graceUntilIso: s.graceUntil?.toISOString() ?? null,
    card: s.hasCard ? { brand: s.cardBrand, last4: s.cardLast4, exp: s.cardExp } : null,
    suspendedReason: s.suspendedReason,
    endedAtIso: s.endedAt?.toISOString() ?? null,
  };
}

export function paymentOut(r: Record<string, unknown>) {
  const iso = (v: unknown) => (v ? new Date(v instanceof Date ? v.toISOString() : String(v)).toISOString() : null);
  return {
    id: String(r.id),
    reference: String(r.reference),
    provider: String(r.provider),
    purpose: String(r.purpose),
    planId: String(r.plan_id),
    planName: r.plan_name ? String(r.plan_name) : String(r.plan_id),
    interval: String(r.billing_interval),
    currency: String(r.currency ?? 'NGN'),
    priceKobo: Number(r.price_kobo),
    creditKobo: Number(r.credit_kobo),
    subtotalKobo: Number(r.subtotal_kobo),
    vatRate: Number(r.vat_rate),
    vatKobo: Number(r.vat_kobo),
    totalKobo: Number(r.total_kobo),
    refundedKobo: Number(r.refunded_kobo ?? 0),
    status: String(r.status),
    channel: (r.channel as string | null) ?? null,
    failureReason: (r.failure_reason as string | null) ?? null,
    initiatedBy: String(r.initiated_by),
    invoiceId: (r.invoice_id as string | null) ?? null,
    invoiceNumber: (r.invoice_number as string | null) ?? null,
    periodStartIso: iso(r.period_start),
    periodEndIso: iso(r.period_end),
    paidAtIso: iso(r.paid_at),
    createdAtIso: iso(r.created_at)!,
  };
}
