/**
 * Subscription & Billing routes.
 *
 *   /api/billing/*            signed-in users: plans, quote, checkout, cancel, history
 *   /api/billing/{provider}/callback   where people arrive after paying (verified server-side)
 *   /api/billing/paddle/pay   the page that opens Paddle's checkout
 *   /api/webhooks/paystack    signed Paystack events (charge.success, refunds)
 *   /api/webhooks/flutterwave Flutterwave events (charge.completed), signed with the secret hash
 *   /api/webhooks/paddle      Paddle events (payments, renewals, cancellations, refunds), signed
 *
 * The browser sends only a plan id and an interval. Prices, VAT, credit and
 * access are decided here and in server/billing/service.ts.
 */
import { Hono } from 'hono';
import { db } from '../server/db.ts';
import { publicOrigin } from '../server/config.ts';
import { fromFlutterwaveRef } from '../server/billing/flutterwave.ts';
import { paddleClient } from '../server/billing/paddle.ts';
import { paddlePayPage } from './paddlePayPage.ts';
import { getSettings } from '../server/settings.ts';
import type { Audience } from '../server/plans.ts';
import { appUsageFor, sentryUsageFor, teamUsageFor } from '../server/usage.ts';
import { usedThisPeriod } from '../server/apiPlatform.ts';
import { hasGlobalDataAccess } from '../server/rbac.ts';
import { marketFor, providersFor, tellAdmins, waysToPay } from '../server/billing/pricing.ts';
import { billingProvider } from '../server/billing/providers.ts';
import {
  BillingError,
  INTERVALS,
  cancelAtPeriodEnd,
  loadPlan,
  loadSubscription,
  payOverdue,
  paymentOut,
  planLimits,
  planRow,
  quote,
  recordRenewal,
  resume,
  settleByReference,
  startCheckout,
  subscriptionOut,
  syncProviderSubscription,
  syncRefunds,
  undoScheduledChange,
  withVat,
  type Interval,
} from '../server/billing/service.ts';
import { audit, optionalAuth, requireUser, type DataEnv } from './dataRoutes.ts';

const PLAN_ID = /^[a-z0-9_]{2,32}$/;
const INVOICE_ID = /^inv_[a-f0-9]{24}$/;
const REFERENCE = /^[A-Za-z0-9_.=-]{8,100}$/;

function fail(c: { json: (b: unknown, s: number) => Response }, err: unknown): Response {
  if (err instanceof BillingError) return c.json({ error: err.message, code: err.code }, err.status);
  console.error('[billing] route failed:', err);
  return c.json({ error: 'Something went wrong with billing. Please try again.' }, 500);
}

export const billing = new Hono<DataEnv>();
billing.use('*', optionalAuth);

/* ───────────────────── Return from paying (no session needed) ─────────────── */

// Paystack adds ?reference=. For Flutterwave we put ?tx_ref= in the address ourselves.
// None of it is proof: we ask the provider before anything changes, then
// return the person to the Billing page.
const CALLBACK = /\/(paystack|flutterwave|paddle)\/callback$|\/paddle\/pay$/;
const PADDLE_TXN = /^txn_[a-z0-9]{10,40}$/;

// Our own link and Paddle's emails (its "default payment link") both open this.
billing.get('/paddle/pay', (c) => {
  const origin = publicOrigin(c.req.url);
  const txn = c.req.query('_ptxn') ?? '';
  const client = paddleClient();
  if (!client || !PADDLE_TXN.test(txn)) return c.redirect(`${origin}/#/billing?payment=unknown`, 302);
  return c.html(paddlePayPage({ ...client, txn, successUrl: `${origin}/api/billing/paddle/callback?txn=${txn}`, backUrl: `${origin}/#/billing` }));
});

billing.get('/paddle/callback', async (c) => {
  const origin = publicOrigin(c.req.url);
  const txn = c.req.query('txn') ?? '';
  const [p] = PADDLE_TXN.test(txn) ? await db()`SELECT reference FROM payments WHERE provider = 'paddle' AND provider_ref = ${txn}` : [];
  if (!p) return c.redirect(`${origin}/#/billing?payment=unknown`, 302);
  let outcome = 'pending';
  // Paddle finishes a payment a few seconds after the person is sent back.
  for (let i = 0; i < 4 && outcome === 'pending'; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1_500));
    try {
      outcome = await settleByReference(String(p.reference), undefined, origin);
    } catch (err) {
      console.error('[billing] paddle callback failed:', err);
      break;
    }
  }
  const result = outcome === 'settled' || outcome === 'already_settled' ? 'success' : outcome === 'mismatch' || outcome === 'held' ? 'review' : outcome === 'failed' ? 'failed' : 'pending';
  return c.redirect(`${origin}/#/billing?payment=${result}`, 302);
});

billing.get('/:provider{paystack|flutterwave}/callback', async (c) => {
  const origin = publicOrigin(c.req.url);
  const reference = c.req.query('reference') || c.req.query('trxref') || c.req.query('tx_ref') || '';
  if (!REFERENCE.test(reference)) return c.redirect(`${origin}/#/billing?payment=unknown`, 302);
  let outcome = 'pending';
  try {
    outcome = await settleByReference(reference, undefined, origin, c.req.query('transaction_id'));
  } catch (err) {
    console.error('[billing] callback verification failed:', err);
  }
  // Left the payment page without trying: the provider has never heard of it.
  if (outcome === 'unknown_reference' && c.req.query('status') === 'cancelled') outcome = 'failed';
  const result = outcome === 'settled' || outcome === 'already_settled' ? 'success' : outcome === 'mismatch' || outcome === 'held' ? 'review' : outcome === 'failed' ? 'failed' : outcome === 'unknown_reference' ? 'unknown' : 'pending';
  return c.redirect(`${origin}/#/billing?payment=${result}`, 302);
});

/* ─────────────────────────────── Signed-in ──────────────────────────────── */

billing.use('*', async (c, next) => {
  if (CALLBACK.test(c.req.path)) return next();
  return requireUser(c, next);
});

/** Billing needs a finished account setup so we know which plans apply. Staff are exempt. */
billing.use('*', async (c, next) => {
  const me = c.get('caller');
  if (!me) return next();
  if (!hasGlobalDataAccess(me.adminRole)) {
    const sql = db();
    const [u] = await sql`SELECT onboarding_completed_at FROM app_users WHERE id = ${me.uid}`;
    if (!u?.onboarding_completed_at) return c.json({ error: 'Finish setting up your account first.', code: 'onboarding_required' }, 403);
  }
  await next();
});

billing.get('/overview', async (c) => {
  const me = c.get('caller')!;
  const sql = db();
  const [[u], settings, sub, usage, liveUsed, testUsed, team, sentry, [counts]] = await Promise.all([
    sql`SELECT plan_audience_of(id) AS audience, developer_enabled, country FROM app_users WHERE id = ${me.uid}`,
    getSettings(),
    loadSubscription(me.uid),
    appUsageFor(me.uid),
    usedThisPeriod(me.uid, 'live').catch(() => 0),
    usedThisPeriod(me.uid, 'test').catch(() => 0),
    teamUsageFor(me.uid),
    sentryUsageFor(me.uid, me.adminRole !== null),
    sql`SELECT (SELECT count(*)::int FROM api_keys WHERE owner_id = ${me.uid} AND status = 'active') AS keys,
               (SELECT count(*)::int FROM webhook_endpoints WHERE owner_id = ${me.uid}) AS webhooks`,
  ]);
  const audience = (u?.audience ?? 'personal') as Audience;
  // Only the plans this account can buy (plus its current plan, e.g. one an admin gave it).
  const planRows = await sql`
    SELECT * FROM api_plans WHERE (audience = ${audience} AND active) OR id = effective_plan_id(${me.uid})
    ORDER BY sort_order, price_monthly_kobo`;
  const plans = planRows.map(planRow);
  const [[eff]] = await Promise.all([sql`SELECT effective_plan_id(${me.uid}) AS id`]);
  const subPlan = sub ? await loadPlan(sub.planId) : null;
  const pendingPlan = sub?.pendingPlanId ? await loadPlan(sub.pendingPlanId) : null;
  const effective = eff?.id ? await loadPlan(String(eff.id)) : null;
  const showApi = audience !== 'personal';
  const current = subscriptionOut(sub, subPlan, pendingPlan);
  const market = await marketFor(u?.country as string | null);
  // A running subscription keeps its currency, even after a move to another country.
  const payCurrency = current?.inForce ? current.currency : market.chargeCurrency;
  const ways = current?.inForce
    ? (await providersFor(payCurrency, billingProvider(sub!.provider))).map((provider) => ({ provider, currency: payCurrency }))
    : await waysToPay(market);
  return c.json({
    audience,
    /** Prices are shown in `currency` and paid in `payCurrency`. */
    market: { country: market.country, currency: market.currency, payCurrency, chargeCurrency: market.chargeCurrency },
    currentPlanId: effective?.id ?? null,
    /** Plan given by an administrator rather than a paid subscription. */
    complimentary: !!effective && !effective.isDefault && !current?.inForce,
    plans: plans.map((p) => ({
      id: p.id,
      audience: p.audience,
      name: p.name,
      description: p.description,
      isFree: p.isDefault,
      priceMonthlyKobo: p.priceMonthlyKobo,
      priceYearlyKobo: p.priceYearlyKobo,
      /** In the smallest unit of each currency. null = no price there. */
      local: market.priceOf(p),
      pay: market.priceOf(p, payCurrency),
      ...planLimits(p),
    })),
    subscription: current,
    /** The next renewal, VAT included. */
    nextPayment: current?.inForce && current.nextPriceMinor ? { currency: current.currency, totalKobo: current.plusTax ? current.nextPriceMinor : withVat(current.nextPriceMinor, settings.vat_percent) } : null,
    usage: {
      checksUsed: usage.used,
      checksLimit: me.adminRole ? null : usage.limit,
      periodStartIso: usage.periodStartIso,
      resetsAtIso: usage.resetsAtIso,
      team,
      sentry,
      ...(showApi && effective ? {
            apiLiveUsed: liveUsed, apiLiveLimit: effective.liveMonthlyQuota, apiTestUsed: testUsed, apiTestLimit: effective.testMonthlyQuota,
            keysUsed: Number(counts.keys), keysLimit: effective.maxKeys, webhooksUsed: Number(counts.webhooks), webhooksLimit: effective.maxWebhooks,
          } : {}),
    },
    vatPercent: settings.vat_percent,
    graceDays: settings.billing_grace_days,
    checkoutOpen: settings.billing_checkout_open,
    paymentsReady: ways.length > 0,
    testMode: ways.some((w) => w.provider.mode() === 'test'),
    /** Ways to pay, the default first, each with the currency it charges. */
    providers: ways.map(({ provider: p, currency }) => ({ id: p.id, name: p.name, addsTax: Boolean(p.recurring), currency })),
  });
});

function readChoice(planId: unknown, interval: unknown): { planId: string; interval: Interval } {
  if (typeof planId !== 'string' || !PLAN_ID.test(planId)) throw new BillingError('Choose a plan.');
  if (typeof interval !== 'string' || !INTERVALS.includes(interval as Interval)) throw new BillingError('Choose monthly or yearly billing.');
  return { planId, interval: interval as Interval };
}

/** The chosen way to pay. The service checks that it is on offer. */
const readProvider = (v: unknown): string | undefined => (typeof v === 'string' && v ? v.slice(0, 20) : undefined);

/** The total on the person's screen. If it is no longer right they see the new one before paying. */
const readShown = (b: Record<string, unknown>) => (typeof b.totalKobo === 'number' && typeof b.currency === 'string' ? { totalKobo: b.totalKobo, currency: b.currency } : undefined);

billing.get('/quote', async (c) => {
  const me = c.get('caller')!;
  try {
    const { planId, interval } = readChoice(c.req.query('planId'), c.req.query('interval'));
    const q = await quote(me.uid, planId, interval, readProvider(c.req.query('provider')));
    if (q.kind === 'cancel') return c.json({ kind: q.kind, effectiveIso: q.effectiveIso });
    if (q.kind === 'downgrade') return c.json({ kind: q.kind, planId: q.plan.id, interval: q.interval, currency: q.currency, priceKobo: q.priceKobo, effectiveIso: q.effectiveIso });
    const { plan, ...money } = q;
    return c.json({ ...money, planId: plan.id, renewalKobo: withVat(money.priceKobo, money.vatRate) });
  } catch (err) {
    return fail(c, err);
  }
});

billing.post('/checkout', async (c) => {
  const me = c.get('caller')!;
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    const { planId, interval } = readChoice(body.planId, body.interval);
    const sql = db();
    const [recent] = await sql`SELECT count(*)::int AS n FROM payments WHERE user_id = ${me.uid} AND created_at > now() - interval '1 hour'`;
    if (Number(recent.n) >= 10) throw new BillingError('Too many payment attempts. Please wait a while and try again.', 409, 'too_many_attempts');
    const result = await startCheckout(me.uid, planId, interval, publicOrigin(c.req.url), readProvider(body.provider), readShown(body));
    return c.json(result);
  } catch (err) {
    return fail(c, err);
  }
});

billing.post('/pay-overdue', async (c) => {
  const me = c.get('caller')!;
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    return c.json(await payOverdue(me.uid, publicOrigin(c.req.url), readProvider(body.provider)));
  } catch (err) {
    return fail(c, err);
  }
});

billing.post('/cancel', async (c) => {
  const me = c.get('caller')!;
  try {
    const s = await cancelAtPeriodEnd(me.uid);
    return c.json({ ok: true, endsAtIso: s.periodEnd.toISOString() });
  } catch (err) {
    return fail(c, err);
  }
});

billing.post('/resume', async (c) => {
  const me = c.get('caller')!;
  try {
    await resume(me.uid);
    return c.json({ ok: true });
  } catch (err) {
    return fail(c, err);
  }
});

billing.post('/undo-change', async (c) => {
  const me = c.get('caller')!;
  try {
    await undoScheduledChange(me.uid);
    return c.json({ ok: true });
  } catch (err) {
    return fail(c, err);
  }
});

/** Checks a payment the person just returned from (the callback already tried; this retries). */
billing.post('/verify', async (c) => {
  const me = c.get('caller')!;
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const reference = typeof body.reference === 'string' ? body.reference : '';
  if (!REFERENCE.test(reference)) return c.json({ error: 'Invalid reference.' }, 400);
  const sql = db();
  const [p] = await sql`SELECT user_id FROM payments WHERE reference = ${reference}`;
  if (!p || p.user_id !== me.uid) return c.json({ error: 'Payment not found.' }, 404);
  try {
    return c.json({ outcome: await settleByReference(reference, undefined, publicOrigin(c.req.url)) });
  } catch (err) {
    return fail(c, err);
  }
});

billing.get('/payments', async (c) => {
  const me = c.get('caller')!;
  const sql = db();
  const rows = await sql`
    SELECT p.*, pl.name AS plan_name, i.id AS invoice_id, i.number AS invoice_number
    FROM payments p JOIN api_plans pl ON pl.id = p.plan_id LEFT JOIN invoices i ON i.payment_id = p.id
    WHERE p.user_id = ${me.uid} AND p.status <> 'pending'
    ORDER BY p.created_at DESC LIMIT 50`;
  return c.json({ payments: rows.map(paymentOut) });
});

/* What the customer wants on invoices issued from now on. Issued ones never change. */

const DETAILS = { name: 160, address: 400, taxId: 40 } as const;

billing.get('/details', async (c) => {
  const [d] = await db()`SELECT name, address, tax_id FROM billing_details WHERE user_id = ${c.get('caller')!.uid}`;
  return c.json({ details: { name: d?.name ?? '', address: d?.address ?? '', taxId: d?.tax_id ?? '' } });
});

billing.put('/details', async (c) => {
  const me = c.get('caller')!;
  const body = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const v: Record<string, string> = {};
  for (const [k, max] of Object.entries(DETAILS)) {
    if (typeof body[k] !== 'string') return c.json({ error: 'Send name, address and taxId as text.' }, 400);
    // Lines only in the address; no other control characters anywhere.
    const text = (body[k] as string).replace(/\r\n?/g, '\n').replace(k === 'address' ? /[^\P{Cc}\n]/gu : /\p{Cc}/gu, ' ').trim();
    if (text.length > max) return c.json({ error: `That is too long: at most ${max} characters.` }, 400);
    v[k] = text;
  }
  const rows = await db()`
    INSERT INTO billing_details AS d (user_id, name, address, tax_id) VALUES (${me.uid}, ${v.name}, ${v.address}, ${v.taxId})
    ON CONFLICT (user_id) DO UPDATE SET name = EXCLUDED.name, address = EXCLUDED.address, tax_id = EXCLUDED.tax_id, updated_at = now()
      WHERE (d.name, d.address, d.tax_id) IS DISTINCT FROM (EXCLUDED.name, EXCLUDED.address, EXCLUDED.tax_id) RETURNING 1`;
  if (rows.length) await audit(me, 'BILLING_DETAILS_UPDATED', 'account', me.uid, 'Changed the details printed on new invoices.');
  return c.json({ details: v });
});

billing.get('/invoices/:id', async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  if (!INVOICE_ID.test(id)) return c.json({ error: 'Invoice not found.' }, 404);
  const sql = db();
  // Owners see their own invoices; staff with billing access use the admin API.
  const [i] = await sql`
    SELECT i.*, p.reference, p.provider, p.channel, p.paid_at, p.status AS payment_status, p.refunded_kobo
    FROM invoices i JOIN payments p ON p.id = i.payment_id WHERE i.id = ${id} AND i.user_id = ${me.uid}`;
  if (!i) return c.json({ error: 'Invoice not found.' }, 404);
  const settings = await getSettings();
  return c.json({ invoice: invoiceOut(i), seller: { name: 'ChekueIT', supportEmail: settings.support_email || null } });
});

export function invoiceOut(i: Record<string, unknown>) {
  const iso = (v: unknown) => (v ? new Date(v instanceof Date ? v.toISOString() : String(v)).toISOString() : null);
  return {
    id: String(i.id),
    number: String(i.number),
    billToName: String(i.bill_to_name),
    billToEmail: String(i.bill_to_email),
    billToAddress: (i.bill_to_address as string | null) ?? null,
    billToTaxId: (i.bill_to_tax_id as string | null) ?? null,
    description: String(i.description),
    currency: String(i.currency ?? 'NGN'),
    priceKobo: Number(i.price_kobo),
    creditKobo: Number(i.credit_kobo),
    subtotalKobo: Number(i.subtotal_kobo),
    vatRate: Number(i.vat_rate),
    vatKobo: Number(i.vat_kobo),
    totalKobo: Number(i.total_kobo),
    refundedKobo: Number(i.refunded_kobo ?? 0),
    paymentStatus: String(i.payment_status ?? 'success'),
    reference: String(i.reference ?? ''),
    provider: billingProvider(i.provider).name,
    /** The company was the seller, so the tax and the tax invoice are its own. */
    soldByProvider: Boolean(billingProvider(i.provider).recurring),
    channel: (i.channel as string | null) ?? null,
    periodStartIso: iso(i.period_start),
    periodEndIso: iso(i.period_end),
    issuedAtIso: iso(i.issued_at),
    paidAtIso: iso(i.paid_at),
  };
}

/* ──────────────────────────────── Webhook ───────────────────────────────── */

export const billingWebhooks = new Hono();

/**
 * One delivery of an event does the work. A claim without an outcome after two
 * minutes was cut off, so the next delivery takes it over. Until then the
 * company is asked to try again: answering "ok" would lose the payment.
 */
export async function claimEvent(provider: string, key: string, type: string, reference: string | null): Promise<'mine' | 'done' | 'busy'> {
  const sql = db();
  const mine = await sql`
    INSERT INTO billing_events (provider, event_key, event_type, reference) VALUES (${provider}, ${key}, ${type}, ${reference})
    ON CONFLICT (provider, event_key) DO UPDATE SET received_at = now()
      WHERE billing_events.outcome IS NULL AND billing_events.received_at < now() - interval '2 minutes'
    RETURNING 1`;
  if (mine.length) return 'mine';
  const [e] = await sql`SELECT outcome FROM billing_events WHERE provider = ${provider} AND event_key = ${key}`;
  return e?.outcome ? 'done' : 'busy';
}

/** Things only a person can settle. Nothing about the payment or the plan is changed here. */
async function tellAboutDispute(provider: string, key: string, reference: string | null, what: 'dispute' | 'refund_failed'): Promise<string> {
  const ref = reference ?? 'unknown';
  if (what === 'dispute') await tellAdmins(`chargeback:${provider}:${key}`, 'A customer disputed a payment', `${provider} reported a dispute about ${ref}. Answer it in the ${provider} dashboard before the deadline.`);
  else await tellAdmins(`refund_failed:${provider}:${key}`, 'A refund did not reach the customer', `${provider} could not complete the refund for ${ref}. Check it in the ${provider} dashboard.`);
  return what;
}

billingWebhooks.post('/paystack', async (c) => {
  const raw = await c.req.text();
  if (raw.length > 200_000) return c.json({ error: 'Too large.' }, 413);
  if (!billingProvider('paystack').verifyWebhook(raw, c.req.header('x-paystack-signature'))) {
    return c.json({ error: 'Invalid signature.' }, 401);
  }
  let evt: { event?: string; data?: Record<string, unknown> };
  try {
    evt = JSON.parse(raw);
  } catch {
    return c.json({ error: 'Invalid JSON.' }, 400);
  }
  const type = String(evt.event ?? 'unknown').slice(0, 60);
  const d = evt.data ?? {};
  const reference = String(d.reference ?? d.transaction_reference ?? (d.transaction as Record<string, unknown> | undefined)?.reference ?? '').slice(0, 100) || null;
  const key = `${type}:${String(d.id ?? reference ?? '').slice(0, 120)}:${String(d.status ?? '')}`;
  const sql = db();
  const claim = await claimEvent('paystack', key, type, reference);
  if (claim === 'done') return c.json({ ok: true, duplicate: true });
  if (claim === 'busy') return c.json({ error: 'This event is being processed. Send it again later.' }, 503);

  try {
    let outcome = 'ignored';
    if (type === 'charge.success' && reference) {
      outcome = await settleByReference(reference, undefined, publicOrigin(c.req.url));
    } else if (type === 'refund.processed' && reference) {
      // One payment can have several partial refunds: Paystack's own list says how much went back in all.
      outcome = await syncRefunds(reference, 'paystack');
    } else if (type === 'charge.dispute.create') {
      outcome = await tellAboutDispute('Paystack', key, reference, 'dispute');
    } else if (type === 'refund.failed') {
      outcome = await tellAboutDispute('Paystack', key, reference, 'refund_failed');
      if (reference) await syncRefunds(reference, 'paystack'); // it no longer counts as refunded
    } else if (type === 'refund.pending') {
      outcome = type;
    }
    await sql`UPDATE billing_events SET outcome = ${outcome} WHERE provider = 'paystack' AND event_key = ${key}`;
    return c.json({ ok: true });
  } catch (err) {
    // Let Paystack retry: forget the claim so the retry is processed.
    await sql`DELETE FROM billing_events WHERE provider = 'paystack' AND event_key = ${key}`.catch(() => {});
    console.error('[billing] webhook processing failed:', err);
    return c.json({ error: 'Processing failed.' }, 500);
  }
});

billingWebhooks.post('/flutterwave', async (c) => {
  const raw = await c.req.text();
  if (raw.length > 200_000) return c.json({ error: 'Too large.' }, 413);
  if (!billingProvider('flutterwave').verifyWebhook(raw, c.req.header('flutterwave-signature'))) {
    return c.json({ error: 'Invalid signature.' }, 401);
  }
  let evt: { type?: string; data?: Record<string, unknown> | null };
  try {
    evt = JSON.parse(raw);
  } catch {
    return c.json({ error: 'Invalid JSON.' }, 400);
  }
  const type = String(evt?.type ?? 'unknown').slice(0, 60);
  const d = evt?.data ?? {};
  const reference = typeof d.reference === 'string' ? fromFlutterwaveRef(d.reference.slice(0, 100)) : null;
  const id = String(d.id ?? '').slice(0, 64);
  const key = `${type}:${id || reference || ''}:${String(d.status ?? '').slice(0, 40)}`;
  const sql = db();
  const claim = await claimEvent('flutterwave', key, type, reference);
  if (claim === 'done') return c.json({ ok: true, duplicate: true });
  if (claim === 'busy') return c.json({ error: 'This event is being processed. Send it again later.' }, 503);
  try {
    // Only names a payment to look up: the amount and result come from Flutterwave's API.
    const outcome = type === 'charge.completed' && reference
      ? await settleByReference(reference, undefined, publicOrigin(c.req.url), id)
      : /dispute|chargeback/i.test(type)
      ? await tellAboutDispute('Flutterwave', key, reference, 'dispute')
      : 'ignored';
    await sql`UPDATE billing_events SET outcome = ${outcome} WHERE provider = 'flutterwave' AND event_key = ${key}`;
    return c.json({ ok: true });
  } catch (err) {
    // Let Flutterwave retry: forget the claim so the retry is processed.
    await sql`DELETE FROM billing_events WHERE provider = 'flutterwave' AND event_key = ${key}`.catch(() => {});
    console.error('[billing] flutterwave webhook failed:', err);
    return c.json({ error: 'Processing failed.' }, 500);
  }
});

billingWebhooks.post('/paddle', async (c) => {
  const raw = await c.req.text();
  if (raw.length > 500_000) return c.json({ error: 'Too large.' }, 413);
  if (!billingProvider('paddle').verifyWebhook(raw, c.req.header('paddle-signature'))) {
    return c.json({ error: 'Invalid signature.' }, 401);
  }
  let evt: { event_id?: string; event_type?: string; data?: Record<string, unknown> | null };
  try {
    evt = JSON.parse(raw);
  } catch {
    return c.json({ error: 'Invalid JSON.' }, 400);
  }
  const type = String(evt?.event_type ?? 'unknown').slice(0, 60);
  const d = evt?.data ?? {};
  const id = String(d.id ?? '').slice(0, 64);
  const key = String(evt?.event_id ?? `${type}:${id}`).slice(0, 200);
  const sql = db();
  const claim = await claimEvent('paddle', key, type, id);
  if (claim === 'done') return c.json({ ok: true, duplicate: true });
  if (claim === 'busy') return c.json({ error: 'This event is being processed. Send it again later.' }, 503);
  try {
    // An event only says where to look: every figure and state is read from Paddle's API.
    let outcome = 'ignored';
    if (type === 'transaction.completed' && PADDLE_TXN.test(id)) {
      if (d.origin === 'subscription_recurring') {
        const tx = await billingProvider('paddle').verify(id);
        if (tx) outcome = await recordRenewal(tx);
      } else {
        const [p] = await sql`SELECT reference FROM payments WHERE provider = 'paddle' AND provider_ref = ${id}`;
        if (p) outcome = await settleByReference(String(p.reference), undefined, publicOrigin(c.req.url));
      }
    } else if (/^subscription\.(updated|canceled|past_due|paused|resumed)$/.test(type) && id) {
      outcome = await syncProviderSubscription(id, 'paddle');
    } else if ((type === 'adjustment.created' || type === 'adjustment.updated') && PADDLE_TXN.test(String(d.transaction_id))) {
      const txn = String(d.transaction_id);
      outcome = await syncRefunds(txn, 'paddle');
      if (outcome !== 'refund_unmatched' && (d.action === 'chargeback' || d.action === 'chargeback_warning')) {
        await tellAdmins(`chargeback:${id}`, 'A customer disputed a payment', `The bank opened a dispute about ${txn}. Paddle handles it. See the payment in the Paddle dashboard.`);
      }
    }
    await sql`UPDATE billing_events SET outcome = ${outcome} WHERE provider = 'paddle' AND event_key = ${key}`;
    return c.json({ ok: true });
  } catch (err) {
    // Let Paddle retry: forget the claim so the retry is processed.
    await sql`DELETE FROM billing_events WHERE provider = 'paddle' AND event_key = ${key}`.catch(() => {});
    console.error('[billing] paddle webhook failed:', err);
    return c.json({ error: 'Processing failed.' }, 500);
  }
});
