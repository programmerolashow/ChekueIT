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
 * - Paddle is the exception (BillingProvider.recurring): it adds the buyer's
 *   tax instead of our VAT and charges renewals itself. We record those, and
 *   tell Paddle about cancellations and plan changes before we store them.
 */
import crypto from 'node:crypto';
import { db } from '../db.ts';
import { publicOrigin } from '../config.ts';
import { linkOrigin } from '../../shared/site.ts';
import { getSettings } from '../settings.ts';
import { sendEmail } from '../email.ts';
import { ACCOUNT_NEWS, tellAccount } from '../accountNews.ts';
import { notifyUser } from '../notifications.ts';
import { receiptEmail, renewalDueEmail, renewalFailedEmail, subscriptionEndedEmail } from '../emailTemplates.ts';
import type { Audience } from '../plans.ts';
import { decryptSecret, encryptSecret } from '../webhooks.ts';
import { money } from '../../shared/currencies.ts';
import { marketFor, providersFor, tellAdmins, waysToPay } from './pricing.ts';
import { billingProvider } from './providers.ts';
import { ProviderError, type BillingProviderId, type ProviderTransaction } from './types.ts';

export type Interval = 'monthly' | 'yearly';
export const INTERVALS: Interval[] = ['monthly', 'yearly'];
const MIN_CHARGE_KOBO = 10_000; // ₦100
/** In other currencies about a dollar: companies refuse less (Paddle: $0.70). */
const MIN_CHARGE_ABROAD_KOBO = 150_000;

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
  /** The subscription at a company that charges renewals itself. */
  providerSubscriptionId: string | null;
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
    providerSubscriptionId: (r.provider_subscription_id as string | null) ?? null,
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
  // Money that went back is no longer credit.
  const [r] = await sql`
    SELECT GREATEST(0, price_kobo - round(refunded_kobo::numeric * subtotal_kobo / total_kobo)) AS kept FROM payments
    WHERE user_id = ${sub.userId} AND currency = ${sub.currency} AND status IN ('success', 'partially_refunded', 'refunded') AND period_end = ${sub.periodEnd.toISOString()}
    ORDER BY paid_at DESC LIMIT 1`;
  return r ? Number(r.kept) : (sub.priceMinor ?? (sub.currency === 'NGN' ? priceFor(plan, sub.interval) : 0));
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
 * A new subscription is priced in the currency the chosen company charges.
 */
export async function quote(uid: string, planId: string, interval: Interval, providerId?: string, now = startOfHour()): Promise<Quote> {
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
  const ways = current ? [] : await waysToPay(market);
  const way = providerId ? ways.find((w) => w.provider.id === providerId) : ways[0];
  if (!current && providerId && ways.length && !way) throw new BillingError('That way to pay is not available right now. Choose another one.', 409, 'provider_unavailable');
  let currency = current ? current.currency : (way?.currency ?? market.chargeCurrency);
  /** This company adds its own tax, so ours is not part of the guide price. */
  const addsTax = Boolean((current ? billingProvider(current.provider) : way?.provider)?.recurring);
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
    return { kind: 'new', plan, interval, currency, priceVersionId, priceKobo: price, creditKobo: 0, subtotalKobo: price, vatRate, vatKobo: vat, totalKobo: price + vat, local: local(addsTax ? price : price + vat) };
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
    if (current.providerSubscriptionId && interval !== current.interval) {
      throw new BillingError('You cannot switch between monthly and yearly to a lower price while this plan runs. Cancel it, then choose the new plan when it ends.', 409, 'interval_change');
    }
    return { kind: 'downgrade', plan, interval, currency, priceKobo: price, effectiveIso: current.periodEnd.toISOString() };
  }
  if (!settings.billing_checkout_open) throw new BillingError('Plan changes are paused right now. Please try again later.', 503, 'checkout_closed');
  const paid = await paidForCurrentPeriod(current, curPlan);
  let credit = unusedCredit(paid, current.periodStart, current.periodEnd, now);
  // The least we charge is ₦100, or about a dollar in another currency.
  const least = currency === 'NGN' ? MIN_CHARGE_KOBO : Math.max(1, Math.ceil((price * MIN_CHARGE_ABROAD_KOBO) / priceFor(plan, interval)));
  credit = Math.min(credit, Math.max(price - least, 0));
  const subtotal = price - credit;
  const vat = vatOf(subtotal, vatRate);
  return { kind: 'upgrade', plan, interval, currency, priceVersionId, priceKobo: price, creditKobo: credit, subtotalKobo: subtotal, vatRate, vatKobo: vat, totalKobo: subtotal + vat, local: local(addsTax ? subtotal : subtotal + vat) };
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
  // It adds the buyer's own tax, known only once they give an address, and starts a new period of its own.
  if (provider.recurring) p = { ...p, vatRate: 0, vatKobo: 0, totalKobo: p.subtotalKobo, periodStart: p.purpose === 'upgrade' ? p.periodStart : undefined, periodEnd: undefined };
  const sql = db();
  const id = newId('pay');
  const reference = newReference();
  await sql`
    INSERT INTO payments (id, user_id, reference, provider, purpose, plan_id, billing_interval, price_kobo, credit_kobo, subtotal_kobo, vat_rate, vat_kobo, total_kobo, period_start, period_end, currency, price_version_id)
    VALUES (${id}, ${uid}, ${reference}, ${provider.id}, ${p.purpose}, ${p.plan.id}, ${p.interval}, ${p.priceKobo}, ${p.creditKobo}, ${p.subtotalKobo}, ${p.vatRate}, ${p.vatKobo}, ${p.totalKobo},
            ${p.periodStart?.toISOString() ?? null}, ${p.periodEnd?.toISOString() ?? null}, ${p.currency}, ${p.priceVersionId})`;
  try {
    const { authorizationUrl, providerRef } = await provider.initialize({
      email,
      amountKobo: p.totalKobo,
      currency: p.currency,
      reference,
      callbackUrl: `${origin}/api/billing/${provider.id}/callback`,
      metadata: { payment_id: id, user_id: uid, plan_id: p.plan.id, interval: p.interval, purpose: p.purpose },
      item: { name: `ChekueIT ${planLabel(p.plan)}`, interval: p.interval, priceKobo: p.priceKobo, creditKobo: p.creditKobo },
    });
    if (providerRef) await sql`UPDATE payments SET provider_ref = ${providerRef}, updated_at = now() WHERE id = ${id}`;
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

/**
 * Tells a company that charges renewals itself what to do at the next one.
 * Before our own change is stored: if it cannot be told, nothing changes here
 * either, so nobody is charged for a plan we show as cancelled.
 */
async function tellProvider(sub: SubRow | null, want: { planId?: string; priceMinor?: number | null; cancel: boolean }): Promise<void> {
  const recurring = sub?.providerSubscriptionId ? billingProvider(sub.provider).recurring : undefined;
  if (!sub?.providerSubscriptionId || !recurring) return;
  const plan = await loadPlan(want.planId ?? sub.planId);
  const priceMinor = want.priceMinor ?? sub.priceMinor;
  if (!plan || !priceMinor) throw new BillingError('Your plan could not be loaded.', 409);
  try {
    await recurring.apply(sub.providerSubscriptionId, { name: `ChekueIT ${planLabel(plan)}`, interval: sub.interval, currency: sub.currency, priceMinor, cancel: want.cancel });
  } catch (err) {
    console.error('[billing] provider change failed:', err instanceof Error ? err.message : err);
    throw new BillingError('We could not reach the payment provider. Please try again in a moment.', 502, 'provider_error');
  }
}

export async function startCheckout(uid: string, planId: string, interval: Interval, origin: string, providerId?: string, shown?: { totalKobo: number; currency: string }): Promise<CheckoutResult> {
  const before = await loadSubscription(uid);
  const q = await quote(uid, planId, interval, providerId);
  if (shown && (q.kind === 'new' || q.kind === 'upgrade') && (q.totalKobo !== shown.totalKobo || q.currency !== shown.currency)) {
    throw new BillingError('The price has just changed. Close this and choose the plan again to see the new total.', 409, 'price_changed');
  }
  const sql = db();
  if (q.kind === 'cancel') {
    await cancelAtPeriodEnd(uid);
    return { action: 'cancelling', effectiveIso: q.effectiveIso };
  }
  if (q.kind === 'downgrade') {
    await tellProvider(await loadSubscription(uid), { planId: q.plan.id, priceMinor: q.priceKobo, cancel: false });
    await sql`UPDATE subscriptions SET pending_plan_id = ${q.plan.id}, pending_interval = ${q.interval}, pending_price_minor = ${q.priceKobo}, cancel_at_period_end = false, updated_at = now() WHERE user_id = ${uid}`;
    return { action: 'scheduled', planId: q.plan.id, interval: q.interval, effectiveIso: q.effectiveIso };
  }
  const account = await loadAccount(uid);
  return createPaymentAndRedirect(uid, account.email, origin, providerId, {
    purpose: q.kind,
    ...q,
    // Which period the credit comes from: once that changes, this checkout no longer counts.
    periodStart: q.kind === 'upgrade' ? before?.periodStart : undefined,
  });
}

/** Pays an overdue renewal by hand (new card, bank transfer, USSD...). */
export async function payOverdue(uid: string, origin: string, providerId?: string): Promise<CheckoutResult> {
  const sub = await loadSubscription(uid);
  if (!sub || sub.status !== 'past_due' || !inForce(sub)) throw new BillingError('There is no overdue payment on your account.', 409, 'no_overdue');
  // Our own charge for this period may still be on its way: do not take the money twice.
  const [open] = await db()`
    SELECT reference FROM payments WHERE user_id = ${uid} AND status = 'pending' AND initiated_by = 'system' AND purpose = 'renewal'
      AND period_start = ${sub.periodEnd.toISOString()} AND created_at > now() - interval '1 day' ORDER BY created_at DESC LIMIT 1`;
  if (open) {
    const outcome = await settleByReference(String(open.reference), undefined, origin);
    if (outcome === 'settled' || outcome === 'already_settled') throw new BillingError('This renewal has just been paid. Reload the page.', 409, 'no_overdue');
    if (outcome === 'pending') throw new BillingError('We are still waiting for the answer about your last payment. Please try again tomorrow.', 409, 'charge_pending');
  }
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
  const sub = await loadSubscription(uid);
  if (sub?.status === 'active' || sub?.status === 'past_due') await tellProvider(sub, { cancel: true });
  const [r] = await sql`
    UPDATE subscriptions SET cancel_at_period_end = true, pending_plan_id = NULL, pending_interval = NULL, pending_price_minor = NULL, updated_at = now()
    WHERE user_id = ${uid} AND status IN ('active', 'past_due') RETURNING *`;
  if (!r) throw new BillingError('You have no paid plan to cancel.', 409, 'no_subscription');
  return subRow(r);
}

export async function resume(uid: string): Promise<SubRow> {
  const sql = db();
  const sub = await loadSubscription(uid);
  if (sub?.status === 'active' && sub.cancelAtPeriodEnd && sub.periodEnd.getTime() > Date.now()) await tellProvider(sub, { cancel: false });
  const [r] = await sql`
    UPDATE subscriptions SET cancel_at_period_end = false, updated_at = now()
    WHERE user_id = ${uid} AND status = 'active' AND cancel_at_period_end AND current_period_end > now() RETURNING *`;
  if (!r) throw new BillingError('There is no ending plan to keep.', 409, 'no_change');
  return subRow(r);
}

export async function undoScheduledChange(uid: string): Promise<SubRow> {
  const sql = db();
  const sub = await loadSubscription(uid);
  if (sub?.pendingPlanId) await tellProvider(sub, { cancel: sub.cancelAtPeriodEnd });
  const [r] = await sql`
    UPDATE subscriptions SET pending_plan_id = NULL, pending_interval = NULL, pending_price_minor = NULL, updated_at = now()
    WHERE user_id = ${uid} AND pending_plan_id IS NOT NULL RETURNING *`;
  if (!r) throw new BillingError('There is no scheduled change.', 409, 'no_change');
  return subRow(r);
}

/* ────────────────────────────── Settlement ──────────────────────────────── */

export type SettleOutcome = 'settled' | 'already_settled' | 'failed' | 'pending' | 'unknown_reference' | 'mismatch' | 'held';

/** How long after it was opened a checkout may still be paid. After that its price and credit are out of date. */
const CHECKOUT_HOURS = 24;

/** The fee the company named, or null. Never a guess: a fee that cannot be right is left out. */
const feeOf = (tx: ProviderTransaction): number | null =>
  typeof tx.feeKobo === 'number' && Number.isInteger(tx.feeKobo) && tx.feeKobo >= 0 && tx.feeKobo <= tx.amountKobo ? tx.feeKobo : null;

/** Companies may name their fee a little later than the payment: asked again once a day, for 90 days. */
export async function fillFees(onlyUsers: string[] | null = null): Promise<number> {
  const sql = db();
  const rows = await sql`
    UPDATE payments SET fee_checked_at = now() WHERE id IN (
      SELECT id FROM payments
      WHERE status IN ('success', 'partially_refunded', 'refunded') AND fee_kobo IS NULL AND paid_at > now() - interval '90 days'
        AND (fee_checked_at IS NULL OR fee_checked_at < now() - interval '1 day') AND (${onlyUsers}::text[] IS NULL OR user_id = ANY(${onlyUsers}::text[]))
      ORDER BY fee_checked_at NULLS FIRST LIMIT 5 FOR UPDATE SKIP LOCKED)
    RETURNING id, reference, provider, provider_ref, currency, total_kobo`;
  let filled = 0;
  for (const p of rows) {
    try {
      const company = billingProvider(p.provider);
      if (!company.configured()) continue;
      const tx = await company.verify(String(p.reference), (p.provider_ref as string | null) ?? undefined);
      const fee = tx && tx.currency === p.currency && tx.amountKobo === Number(p.total_kobo) ? feeOf(tx) : null;
      if (fee !== null) filled += (await sql`UPDATE payments SET fee_kobo = ${fee} WHERE id = ${p.id} AND fee_kobo IS NULL RETURNING 1`).length;
    } catch (err) {
      console.error('[billing] fee check failed:', err instanceof Error ? err.message : err);
    }
  }
  return filled;
}

/**
 * Confirms a payment with the company that took it and, the first time it succeeds, applies it
 * (subscription + invoice) in one transaction. Safe to call any number of
 * times, from the callback, the webhook or the renewal job.
 *
 * 'held': the money arrived, but the plan it was for has changed since (already
 * renewed, cancelled, suspended...). The payment is kept and nothing is given
 * for it, so staff can refund it. Decided under a lock, one payment of a
 * person at a time, so two payments for one period cannot both count.
 */
export async function settleByReference(reference: string, known?: ProviderTransaction, origin?: string, transactionId?: string): Promise<SettleOutcome> {
  const sql = db();
  const [pay] = await sql`SELECT * FROM payments WHERE reference = ${reference}`;
  if (!pay) return 'unknown_reference';
  if (pay.status === 'success' || pay.status === 'refunded' || pay.status === 'partially_refunded') return pay.failure_reason ? 'held' : 'already_settled';

  // Always confirm with the provider: a webhook body or redirect alone is never proof.
  const tx = known && known.status !== 'success' ? known : await billingProvider(pay.provider).verify(reference, (pay.provider_ref as string | null) ?? transactionId);
  if (!tx) return 'unknown_reference';
  if (tx.status === 'pending') return 'pending';
  if (tx.status !== 'success') {
    await sql`
      UPDATE payments SET status = ${tx.status === 'abandoned' ? 'abandoned' : 'failed'}, gateway_response = ${tx.gatewayResponse},
        failure_reason = ${tx.gatewayResponse}, channel = ${tx.channel}, updated_at = now()
      WHERE id = ${pay.id} AND status IN ('pending', 'abandoned')`;
    return 'failed';
  }
  // Remembered first: whatever happens next, a subscription nobody uses gets cancelled.
  if (tx.subscriptionId) await sql`INSERT INTO paddle_subscriptions (id, user_id) VALUES (${tx.subscriptionId}, ${pay.user_id}) ON CONFLICT DO NOTHING`;
  // Tax added by the company is on top of the price we asked for.
  if (tx.taxKobo !== undefined) {
    const subtotal = Number(pay.subtotal_kobo);
    pay.vat_kobo = tx.taxKobo;
    pay.total_kobo = subtotal + tx.taxKobo;
    pay.vat_rate = Math.min(50, Math.round((tx.taxKobo / subtotal) * 10_000) / 100);
  }
  if (tx.amountKobo !== Number(pay.total_kobo) || tx.currency !== pay.currency) {
    console.error(`[billing] amount mismatch on ${reference}: expected ${pay.total_kobo} ${pay.currency}, got ${tx.amountKobo} ${tx.currency}`);
    await sql`
      UPDATE payments SET status = 'failed', failure_reason = ${`Amount mismatch: received ${tx.amountKobo} ${tx.currency}. Flagged for review.`}, updated_at = now()
      WHERE id = ${pay.id} AND status IN ('pending', 'abandoned', 'failed')`;
    // Money arrived and nothing was given for it: someone has to look.
    await tellAdmins(`payment_mismatch:${reference}`, 'A payment arrived with the wrong amount', `${reference}: we expected ${money(Number(pay.total_kobo), String(pay.currency), true)} and received ${money(tx.amountKobo, tx.currency, true)}. No plan was activated. Check it in the payment company's dashboard and refund it if needed.`);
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
  // Their dates, so our period ends when they charge again.
  if (tx.period && Date.parse(tx.period.endIso) > now.getTime()) {
    periodStart = new Date(tx.period.startIso);
    periodEnd = new Date(tx.period.endIso);
  }
  // Flutterwave only tells us when the payment was started, not when it was approved.
  const paidOn = pay.provider === 'flutterwave' || !tx.paidAtIso ? now.getTime() : Date.parse(tx.paidAtIso);
  const late = pay.purpose !== 'renewal' && paidOn > new Date(pay.created_at as string).getTime() + CHECKOUT_HOURS * 3_600_000;
  const auth = tx.authorization?.reusable ? tx.authorization : null;
  const authEnc = auth ? encryptSecret(auth.code) : null;
  // Someone who paid without leaving a card is not charged on an older one: the receipt says the plan does not renew.
  const keepCard = !auth && pay.initiated_by === 'system';
  const plan = await loadPlan(String(pay.plan_id));
  const description = plan ? `ChekueIT ${planLabel(plan, interval)}` : `ChekueIT plan ${pay.plan_id} (${interval})`;
  // Unique per call: only the call whose stamp landed applies the effects.
  const stamp = `${now.toISOString().slice(0, 23)}${crypto.randomInt(100, 999)}Z`;
  const paidAt = tx.paidAtIso ?? now.toISOString();

  const results = await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`billing:${pay.user_id}`}, 0))`,
    sql`WITH held AS (
          SELECT CASE
            WHEN u.status = 'suspended' THEN 'the account is suspended or deleted'
            WHEN s.status = 'suspended' THEN 'the subscription is suspended'
            WHEN ${late}::boolean THEN 'it was paid more than a day after the checkout was opened'
            WHEN p.purpose = 'renewal' AND (s.id IS NULL OR s.status = 'cancelled') THEN 'the plan had been cancelled'
            WHEN p.purpose = 'renewal' AND s.status = 'active' AND s.current_period_end > COALESCE(p.period_start, p.created_at) + interval '1 hour' THEN 'this renewal was already paid'
            WHEN p.purpose = 'new' AND ((s.status = 'active' AND s.current_period_end > now()) OR (s.status = 'past_due' AND s.grace_until > now())) THEN 'a plan was already running'
            WHEN p.purpose = 'upgrade' AND (s.id IS NULL OR s.status NOT IN ('active', 'past_due')
              OR date_trunc('milliseconds', s.current_period_start) <> date_trunc('milliseconds', p.period_start)) THEN 'the plan it was changing had already changed'
          END AS reason
          FROM payments p JOIN app_users u ON u.id = p.user_id LEFT JOIN subscriptions s ON s.user_id = p.user_id WHERE p.id = ${pay.id})
        UPDATE payments SET status = 'success', paid_at = ${paidAt}, channel = ${tx.channel}, gateway_response = ${tx.gatewayResponse},
          fee_kobo = ${feeOf(tx)}, fee_checked_at = now(), vat_kobo = ${Number(pay.vat_kobo)}, vat_rate = ${Number(pay.vat_rate)}, total_kobo = ${Number(pay.total_kobo)},
          failure_reason = 'Not applied: ' || held.reason,
          period_start = CASE WHEN held.reason IS NULL THEN ${periodStart.toISOString()}::timestamptz END,
          period_end = CASE WHEN held.reason IS NULL THEN ${periodEnd.toISOString()}::timestamptz END, updated_at = ${stamp}
        FROM held
        WHERE id = ${pay.id} AND status IN ('pending', 'abandoned', 'failed')`,
    sql`INSERT INTO subscriptions (id, user_id, plan_id, billing_interval, status, current_period_start, current_period_end,
          provider, authorization_enc, card_brand, card_last4, card_exp, customer_code, currency, price_minor, price_version_id, provider_subscription_id)
        SELECT ${newId('sub')}, p.user_id, p.plan_id, p.billing_interval, 'active', ${periodStart.toISOString()}, ${periodEnd.toISOString()},
          p.provider, ${authEnc}, ${auth?.brand ?? null}, ${auth?.last4 ?? null}, ${auth?.exp ?? null}, ${tx.customerCode}, p.currency, p.price_kobo, p.price_version_id, ${tx.subscriptionId ?? null}
        FROM payments p WHERE p.id = ${pay.id} AND p.updated_at = ${stamp} AND p.failure_reason IS NULL
        ON CONFLICT (user_id) DO UPDATE SET
          plan_id = EXCLUDED.plan_id, billing_interval = EXCLUDED.billing_interval, status = 'active',
          current_period_start = EXCLUDED.current_period_start, current_period_end = EXCLUDED.current_period_end,
          -- Cancelled while the renewal was on its way: this period is paid, the next one is not charged.
          cancel_at_period_end = (${pay.purpose === 'renewal'}::boolean AND subscriptions.cancel_at_period_end), pending_plan_id = NULL, pending_interval = NULL, pending_price_minor = NULL, grace_until = NULL,
          currency = EXCLUDED.currency, price_minor = EXCLUDED.price_minor,
          price_version_id = COALESCE(EXCLUDED.price_version_id, subscriptions.price_version_id),
          renewal_attempts = 0, renewal_attempt_at = NULL, ended_at = NULL, suspended_reason = NULL,
          -- The provider goes with the saved card. Only our own renewal charge keeps an older one, and
          -- never at a company that renews by itself: that subscription is cancelled.
          provider = CASE WHEN ${keepCard}::boolean AND subscriptions.provider_subscription_id IS NULL THEN subscriptions.provider ELSE EXCLUDED.provider END,
          authorization_enc = CASE WHEN ${keepCard}::boolean AND subscriptions.provider_subscription_id IS NULL THEN subscriptions.authorization_enc ELSE EXCLUDED.authorization_enc END,
          card_brand = CASE WHEN ${keepCard}::boolean AND subscriptions.provider_subscription_id IS NULL THEN subscriptions.card_brand ELSE EXCLUDED.card_brand END,
          card_last4 = CASE WHEN ${keepCard}::boolean AND subscriptions.provider_subscription_id IS NULL THEN subscriptions.card_last4 ELSE EXCLUDED.card_last4 END,
          card_exp = CASE WHEN ${keepCard}::boolean AND subscriptions.provider_subscription_id IS NULL THEN subscriptions.card_exp ELSE EXCLUDED.card_exp END,
          provider_subscription_id = EXCLUDED.provider_subscription_id,
          customer_code = COALESCE(EXCLUDED.customer_code, subscriptions.customer_code),
          updated_at = now()`,
    sql`INSERT INTO invoices (id, number, payment_id, user_id, bill_to_name, bill_to_email, description, price_kobo, credit_kobo,
          subtotal_kobo, vat_rate, vat_kobo, total_kobo, period_start, period_end, currency, bill_to_address, bill_to_tax_id)
        SELECT ${newId('inv')}, 'CHK-' || to_char(now() AT TIME ZONE 'Africa/Lagos', 'YYYY') || '-' || nextval('invoice_number_seq'),
          p.id, p.user_id, COALESCE(NULLIF(b.name, ''), NULLIF(trim(concat_ws(' ', u.first_name, u.last_name)), ''), u.display_name), u.email, ${description},
          p.price_kobo, p.credit_kobo, p.subtotal_kobo, p.vat_rate, p.vat_kobo, p.total_kobo, p.period_start, p.period_end, p.currency, NULLIF(b.address, ''), NULLIF(b.tax_id, '')
        FROM payments p JOIN app_users u ON u.id = p.user_id LEFT JOIN billing_details b ON b.user_id = p.user_id
        WHERE p.id = ${pay.id} AND p.updated_at = ${stamp} AND p.failure_reason IS NULL
        ON CONFLICT (payment_id) DO NOTHING`,
    sql`SELECT i.number, (p.updated_at = ${stamp}) AS mine, p.failure_reason FROM payments p LEFT JOIN invoices i ON i.payment_id = p.id WHERE p.id = ${pay.id}`,
  ]);
  const check = (results[4] as Array<Record<string, unknown>>)[0];
  if (!check?.mine) return check?.failure_reason ? 'held' : 'already_settled';
  if (check.failure_reason) {
    const paid = money(Number(pay.total_kobo), String(pay.currency), true);
    await tellAdmins(`payment_held:${pay.id}`, 'A payment arrived that no plan needed', `${reference}: ${paid} was received. ${check.failure_reason}. Nothing was activated for it. Refund it under Billing, or contact the customer.`);
    await notifyUser(String(pay.user_id), {
      kind: 'billing',
      title: 'We are checking your payment',
      body: `We received ${paid}, but your plan had already changed, so nothing was added for it. Our team will check it and contact you.`,
      page: 'billing',
      dedupeKey: `payment_held:${pay.id}`,
    });
    return 'held';
  }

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
        taxName: tx.taxKobo === undefined ? 'VAT' : 'Tax',
      });
      await sendEmail({ dedupeKey: `receipt:${pay.id}`, kind: 'billing_receipt', userId: String(pay.user_id), to: account.email, ...r });
    }
  } catch (err) {
    console.error('[billing] receipt email failed:', err);
  }
  return 'settled';
}

/* ───────────── Renewals charged by the company itself (Paddle) ───────────── */

/** A renewal the company has already taken: written down as a payment, then settled like any other. */
export async function recordRenewal(tx: ProviderTransaction): Promise<SettleOutcome | 'ignored' | 'unexpected_renewal'> {
  if (!tx.renewal || !tx.subscriptionId || tx.status !== 'success') return 'ignored';
  const sql = db();
  const [ours] = await sql`SELECT user_id FROM paddle_subscriptions WHERE id = ${tx.subscriptionId}`;
  if (!ours) return 'ignored'; // the account may sell other products too
  const [known] = await sql`SELECT 1 FROM payments WHERE reference = ${tx.reference}`;
  if (!known) {
    const [row] = await sql`SELECT * FROM subscriptions WHERE provider_subscription_id = ${tx.subscriptionId} AND status IN ('active', 'past_due')`;
    if (!row || !tx.period) {
      await tellAdmins(`unexpected_renewal:${tx.reference}`, 'A renewal was charged for a plan that had ended', `Paddle took ${money(tx.amountKobo, tx.currency, true)} (${tx.reference}) for a subscription that is no longer in use. Refund it in the Paddle dashboard.`);
      return 'unexpected_renewal';
    }
    const sub = subRow(row);
    const tax = tx.taxKobo ?? 0;
    const price = tx.amountKobo - tax;
    const agreed = sub.pendingPlanId ? sub.pendingPriceMinor : sub.priceMinor;
    if (agreed !== price) {
      await tellAdmins(`renewal_price:${tx.reference}`, 'A renewal was charged at a different price', `Paddle took ${money(price, tx.currency, true)} before tax (${tx.reference}). The price we have on record is ${money(agreed ?? 0, sub.currency, true)}.`);
    }
    await sql`
      INSERT INTO payments (id, user_id, reference, provider, provider_ref, purpose, plan_id, billing_interval, price_kobo, credit_kobo, subtotal_kobo, vat_rate, vat_kobo, total_kobo, period_start, period_end, initiated_by, currency)
      VALUES (${newId('pay')}, ${sub.userId}, ${tx.reference}, ${sub.provider}, ${tx.reference}, 'renewal', ${sub.pendingPlanId ?? sub.planId}, ${sub.pendingInterval ?? sub.interval}, ${price}, 0, ${price}, 0, ${tax}, ${price + tax},
              ${tx.period.startIso}, ${tx.period.endIso}, 'system', ${tx.currency})
      ON CONFLICT (reference) DO NOTHING`;
  }
  return settleByReference(tx.reference);
}

/** Something changed at the company (cancelled from its email, payment overdue): follow it. */
export async function syncProviderSubscription(id: string, providerId: BillingProviderId): Promise<string> {
  const sql = db();
  const [ours] = await sql`SELECT 1 FROM paddle_subscriptions WHERE id = ${id}`;
  if (!ours) return 'ignored';
  const s = await billingProvider(providerId).recurring!.state(id);
  if (s.status === 'past_due') {
    // The renewal step below tells the person and starts the grace period.
    await sql`UPDATE subscriptions SET renewal_attempt_at = NULL WHERE provider_subscription_id = ${id} AND status = 'active' AND current_period_end <= now()`;
    return 'past_due';
  }
  const cancelling = s.cancelling || s.status === 'ended';
  await sql`
    UPDATE subscriptions SET cancel_at_period_end = ${cancelling}, updated_at = now(),
      pending_plan_id = CASE WHEN ${cancelling} THEN NULL ELSE pending_plan_id END,
      pending_interval = CASE WHEN ${cancelling} THEN NULL ELSE pending_interval END,
      pending_price_minor = CASE WHEN ${cancelling} THEN NULL ELSE pending_price_minor END
    WHERE provider_subscription_id = ${id} AND status IN ('active', 'past_due') AND cancel_at_period_end <> ${cancelling}`;
  if (s.status === 'ended') await forgetProviderSubscription(id);
  return cancelling ? 'cancelling' : 'active';
}

/** It charges nobody any more, so the plan has no saved card either. */
async function forgetProviderSubscription(id: string): Promise<void> {
  const sql = db();
  await sql.transaction([
    sql`UPDATE subscriptions SET provider_subscription_id = NULL, authorization_enc = NULL, card_brand = NULL, card_last4 = NULL, card_exp = NULL, updated_at = now() WHERE provider_subscription_id = ${id}`,
    sql`UPDATE paddle_subscriptions SET ended_at = now() WHERE id = ${id} AND ended_at IS NULL`,
  ]);
}

/**
 * Cancels subscriptions at Paddle that no running plan uses: after an upgrade
 * (the new plan has its own), an expiry, a suspension, a refund or a deleted
 * account. New ones are left alone for an hour, while their payment settles.
 */
async function endUnusedSubscriptions(): Promise<number> {
  const paddle = billingProvider('paddle');
  if (!paddle.recurring || !paddle.configured()) return 0;
  const sql = db();
  const rows = await sql`
    SELECT p.id FROM paddle_subscriptions p
    WHERE p.ended_at IS NULL AND p.created_at < now() - interval '1 hour'
      AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.provider_subscription_id = p.id AND s.status IN ('active', 'past_due'))
    ORDER BY p.created_at LIMIT 10`;
  let ended = 0;
  for (const r of rows) {
    const id = String(r.id);
    try {
      await paddle.recurring.end(id);
      await forgetProviderSubscription(id);
      ended++;
    } catch (err) {
      console.error('[billing] could not end a Paddle subscription:', err instanceof Error ? err.message : err);
      await tellAdmins(`paddle_not_ended:${id}`, 'A Paddle subscription could not be cancelled', `${id} belongs to a plan that has ended, and Paddle may charge it again. We keep trying. If this stays, cancel it in the Paddle dashboard.`);
    }
  }
  return ended;
}

/**
 * Brings the refunded amount in line with the company's own record: several
 * partial refunds add up, a chargeback counts, and a refund that failed is
 * taken off again. `key` is our reference or the company's id.
 */
export async function syncRefunds(key: string, providerId: BillingProviderId): Promise<'refund_unmatched' | 'ignored' | 'refund_recorded' | 'refund_undone'> {
  const sql = db();
  const provider = billingProvider(providerId);
  const [p] = await sql`SELECT id, user_id, currency, reference, provider_ref, refunded_kobo, paid_at, created_at FROM payments WHERE provider = ${providerId} AND (provider_ref = ${key} OR reference = ${key})`;
  if (!p) return 'refund_unmatched';
  if (!provider.refunded) return 'ignored';
  const back = await provider.refunded({ reference: String(p.reference), providerRef: p.provider_ref as string | null, sinceIso: new Date((p.paid_at ?? p.created_at) as string).toISOString() });
  const [saved] = await sql`
    UPDATE payments SET refunded_kobo = LEAST(total_kobo, ${back}),
      status = CASE WHEN ${back} <= 0 THEN 'success' WHEN ${back} >= total_kobo THEN 'refunded' ELSE 'partially_refunded' END, updated_at = now()
    WHERE id = ${p.id} AND status IN ('success', 'partially_refunded', 'refunded') RETURNING refunded_kobo`;
  if (saved && Number(saved.refunded_kobo) > Number(p.refunded_kobo)) await tellRefunded(p, Number(saved.refunded_kobo));
  return back < Number(p.refunded_kobo) ? 'refund_undone' : 'refund_recorded';
}

/** Tells the customer, once for each total that went back. */
export async function tellRefunded(p: Record<string, unknown>, back: number): Promise<void> {
  const reference = String(p.reference);
  await tellAccount(String(p.user_id), 'refunded', ACCOUNT_NEWS.refunded(money(back, String(p.currency), true), reference), publicOrigin(), `${p.id}:${back}`);
}

/** Once a day: refunds no event told us about, and accepted ones that failed later. */
async function checkRefunds(): Promise<number> {
  const rows = await db()`
    SELECT reference, provider FROM payments
    WHERE provider <> 'paddle' AND status IN ('refunded', 'partially_refunded') AND paid_at > now() - interval '60 days' AND updated_at < now() - interval '20 hours'
    ORDER BY updated_at LIMIT 20`;
  const list = rows.map((r) => ({ reference: String(r.reference), provider: r.provider as BillingProviderId }));
  const flutterwave = billingProvider('flutterwave');
  if (flutterwave.configured() && flutterwave.recentlyRefunded) {
    const since = new Date(Date.now() - 3 * 86_400_000).toISOString();
    for (const reference of await flutterwave.recentlyRefunded(since)) if (!list.some((x) => x.reference === reference)) list.push({ reference, provider: 'flutterwave' });
  }
  let undone = 0;
  for (const x of list) {
    if ((await syncRefunds(x.reference, x.provider)) !== 'refund_undone') continue;
    undone++;
    await tellAdmins(`refund_undone:${x.reference}:${new Date().toISOString().slice(0, 10)}`, 'A refund did not reach the customer', `${billingProvider(x.provider).name} no longer lists the full refund for ${x.reference}. Check it in the ${billingProvider(x.provider).name} dashboard.`);
  }
  return undone;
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

  // No answer for almost a day: the days of grace start, so this ends instead of being tried for ever.
  const noAnswer = async (what: string) => {
    if (sub.periodEnd.getTime() < Date.now() - 20 * 3_600_000) await markPastDue('no answer from the payment company', price + vat);
    return what;
  };

  const own = billingProvider(sub.provider);
  if (own.recurring && sub.providerSubscriptionId) {
    // Usually the webhook was here first. Otherwise: has the company charged it, or failed to?
    const recent = (await own.recurring.renewals(sub.providerSubscriptionId)).filter((x) => x.period && Date.parse(x.period.endIso) > sub.periodEnd.getTime() + 3_600_000);
    const paid = recent.find((x) => x.status === 'success');
    if (paid) {
      const outcome = await recordRenewal(paid);
      return outcome === 'settled' || outcome === 'already_settled' ? 'renewed' : `settle_${outcome}`;
    }
    const { status } = await own.recurring.state(sub.providerSubscriptionId);
    if (status === 'active') {
      // It is still working on it. Ask again in an hour, not tomorrow.
      await sql`UPDATE subscriptions SET renewal_attempt_at = now() - interval '22 hours' WHERE id = ${sub.id}`;
      return 'charge_pending';
    }
    if (status === 'ended') await forgetProviderSubscription(sub.providerSubscriptionId);
    await markPastDue(recent[0]?.gatewayResponse ?? 'card declined', recent[0]?.amountKobo || price);
    return 'past_due_declined';
  }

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
    let outcome: SettleOutcome;
    try {
      outcome = await settleByReference(String(open.reference));
    } catch (err) {
      console.error('[billing] earlier renewal charge could not be checked:', err instanceof Error ? err.message : err);
      return noAnswer('charge_error');
    }
    if (outcome === 'settled' || outcome === 'already_settled') return 'renewed';
    if (outcome === 'pending') return noAnswer('charge_pending');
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
    return noAnswer('charge_error');
  }
  if (tx.status === 'success') {
    const outcome = await settleByReference(reference);
    return outcome === 'settled' || outcome === 'already_settled' ? 'renewed' : `settle_${outcome}`;
  }
  if (tx.status === 'pending') return noAnswer('charge_pending');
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

  // 0. Suspended accounts are never charged. Their plan ends with the period they paid for.
  const suspended = await sql`
    UPDATE subscriptions s SET status = 'expired', ended_at = now(), updated_at = now() FROM app_users u
    WHERE u.id = s.user_id AND u.status = 'suspended' AND s.status IN ('active', 'past_due') AND s.current_period_end <= now() RETURNING s.id`;
  if (suspended.length) counts.ended_suspended = suspended.length;
  // Paddle charges by itself, so it has to be told before the period ends.
  const stop = await sql`
    SELECT s.* FROM subscriptions s JOIN app_users u ON u.id = s.user_id
    WHERE u.status = 'suspended' AND s.status IN ('active', 'past_due') AND s.provider_subscription_id IS NOT NULL AND NOT s.cancel_at_period_end LIMIT 10`;
  for (const r of stop) {
    try {
      await tellProvider(subRow(r), { cancel: true });
      await sql`UPDATE subscriptions SET cancel_at_period_end = true, pending_plan_id = NULL, pending_interval = NULL, pending_price_minor = NULL, updated_at = now() WHERE id = ${r.id}`;
      bump('stopped_suspended');
    } catch {
      await tellAdmins(`suspended_not_stopped:${r.id}`, 'A suspended account may still be charged', `Paddle could not be told to stop charging ${r.provider_subscription_id}. We keep trying. If this stays, cancel it in the Paddle dashboard.`);
    }
  }

  // 1. Cancellations that reached their period end.
  const ended = await sql`
    UPDATE subscriptions s SET status = 'cancelled', ended_at = now(), updated_at = now()
    FROM api_plans p
    WHERE p.id = s.plan_id AND s.status IN ('active', 'past_due') AND s.cancel_at_period_end AND s.current_period_end <= now()
    RETURNING s.user_id, s.id, s.current_period_end, p.name, p.audience`;
  for (const r of ended) {
    bump('cancelled');
    await notify(String(r.user_id), `sub_ended:${r.id}:${new Date(String(r.current_period_end)).getTime()}`, 'billing_ended', { title: 'Your paid plan has ended', body: `${planLabel({ name: String(r.name), audience: r.audience as Audience })} ended as you asked. You're now on the free plan. Your history stays for 90 more days. After that, it is kept for as long as your plan allows.` }, (a) =>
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
    await notify(String(r.user_id), `sub_expired:${r.id}:${new Date(String(r.current_period_end)).getTime()}`, 'billing_ended', { title: 'Your paid plan has ended', body: `We couldn't collect the renewal for ${planLabel({ name: String(r.name), audience: r.audience as Audience })}. You're now on the free plan. Your history stays for 90 more days. After that, it is kept for as long as your plan allows.` }, (a) =>
      subscriptionEndedEmail({ ...a, planLabel: planLabel({ name: String(r.name), audience: r.audience as Audience }), why: 'expired' })
    );
  }

  // 3. Renewals due (claimed atomically).
  const due = await sql`
    UPDATE subscriptions SET renewal_attempt_at = now(), updated_at = now()
    WHERE id IN (
      SELECT id FROM subscriptions
      WHERE status IN ('active', 'past_due') AND NOT cancel_at_period_end AND current_period_end <= now()
        AND user_id NOT IN (SELECT id FROM app_users WHERE status = 'suspended')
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

  const unused = await endUnusedSubscriptions();
  if (unused) counts.paddle_ended = unused;

  // 4. Renewals coming up in the next three days: say so once per period.
  const soon = await sql`
    SELECT s.* FROM subscriptions s
    WHERE s.status = 'active' AND NOT s.cancel_at_period_end AND s.current_period_end > now() AND s.current_period_end <= now() + interval '3 days'
      AND s.user_id NOT IN (SELECT id FROM app_users WHERE status = 'suspended')
      AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.dedupe_key = 'renewal_due:' || s.id || ':' || floor(extract(epoch FROM s.current_period_end))::bigint)
    ORDER BY s.current_period_end LIMIT 50`;
  for (const r of soon) {
    const sub = subRow(r);
    const plan = await loadPlan(sub.pendingPlanId ?? sub.planId);
    const interval = sub.pendingInterval ?? sub.interval;
    if (!plan || priceFor(plan, interval) <= 0) continue;
    const price = await renewalPrice(sub, plan, (await loadAccount(sub.userId)).country);
    if (!price) continue;
    const plusTax = sub.providerSubscriptionId !== null;
    const total = plusTax ? price : price + vatOf(price, settings.vat_percent);
    const amount = money(total, sub.currency, true);
    const label = planLabel(plan, interval);
    await notify(sub.userId, `renewal_due:${sub.id}:${Math.floor(sub.periodEnd.getTime() / 1000)}`, 'billing_renewal_due', {
      title: 'Your plan renews soon',
      body: plusTax
        ? `${label} renews on ${longDay(sub.periodEnd)}. Paddle will charge ${amount}, plus any tax where you live, to your saved card.`
        : sub.hasCard
        ? `${label} renews on ${longDay(sub.periodEnd)}. We will charge ${amount}, VAT included, to your saved card.`
        : `${label} is due on ${longDay(sub.periodEnd)}: ${amount}, VAT included. You have no saved card, so you will need to pay by hand.`,
    }, (a) => renewalDueEmail({ ...a, planLabel: label, totalKobo: total, currency: sub.currency, dueIso: sub.periodEnd.toISOString(), hasCard: sub.hasCard, plusTax }));
    bump('renewal_notice');
  }

  // 5. Payments without an answer: people who paid and closed the page, and bank payments
  // that take hours. Asked once an hour, for a day (our own charges: two weeks).
  const open = await sql`
    UPDATE payments SET updated_at = now() WHERE id IN (
      SELECT id FROM payments
      WHERE status = 'pending' AND updated_at < now() - interval '1 hour' AND created_at < now() - interval '2 hours'
        AND created_at > now() - CASE WHEN initiated_by = 'user' THEN interval '25 hours' ELSE interval '14 days' END
      ORDER BY updated_at LIMIT 10 FOR UPDATE SKIP LOCKED)
    AND status = 'pending' RETURNING reference, initiated_by`;
  const neverSeen: string[] = [];
  for (const r of open) {
    try {
      const outcome = await settleByReference(String(r.reference));
      if (outcome === 'settled') bump('settled_late');
      if (outcome === 'unknown_reference' && r.initiated_by === 'user') neverSeen.push(String(r.reference));
    } catch (err) {
      console.error('[billing] late check failed:', err instanceof Error ? err.message : err);
    }
  }
  // A late success still settles (abandoned is not final).
  const stale = await sql`
    UPDATE payments SET status = 'abandoned', updated_at = now()
    WHERE status = 'pending' AND (reference = ANY(${neverSeen}::text[])
      OR created_at < now() - CASE WHEN initiated_by = 'user' THEN interval '25 hours' ELSE interval '14 days' END)
    RETURNING id`;
  if (stale.length) counts.abandoned = stale.length;

  const fees = await fillFees();
  if (fees) counts.fees_added = fees;

  // 6. Refunds, once a day.
  const at = new Date();
  if (at.getUTCHours() === 3 && at.getUTCMinutes() < 5) {
    try {
      const undone = await checkRefunds();
      if (undone) counts.refunds_undone = undone;
    } catch (err) {
      console.error('[billing] refund check failed:', err instanceof Error ? err.message : err);
    }
  }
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
    /** Its renewals are charged before tax, by the company that adds it. */
    plusTax: s.providerSubscriptionId !== null,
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
