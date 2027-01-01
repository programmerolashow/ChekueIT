/**
 * Paddle Billing, behind the BillingProvider interface.
 * https://developer.paddle.com/api-reference/overview
 *
 * - For customers outside Nigeria: Paddle cannot charge naira. It is the seller
 *   (merchant of record), so it adds the buyer's sales tax and pays it. We never
 *   add our VAT to a Paddle payment.
 * - Paddle charges renewals itself. The billing service records them, and tells
 *   Paddle about cancellations and plan changes (`recurring`).
 * - Nothing is set up in Paddle's catalogue: every price is sent with the
 *   payment, so our plans and regional prices stay the only price list.
 * - Paddle has no page of its own: people pay on /api/billing/paddle/pay, which
 *   loads Paddle.js. That address must be the default payment link in Paddle,
 *   and the domain must be approved there.
 * - Keys: PADDLE_API_KEY (pdl_live_... or pdl_sdbx_...), PADDLE_CLIENT_TOKEN
 *   (live_... or test_..., the one key a browser may see) and
 *   PADDLE_WEBHOOK_SECRET. The first two must be of the same kind.
 * - Webhooks: Paddle-Signature: ts=...;h1=HMAC-SHA256(secret, "ts:body"). Even
 *   so, the billing service asks Paddle again.
 */
import crypto from 'node:crypto';
import { ProviderError, type BillingProvider, type ProviderTransaction, type RecurringTerms } from './types.ts';

const env = (name: string): string => (process.env[name] || '').trim();
const TXN = /^txn_[a-z0-9]{10,40}$/;
/** A repeated webhook changes nothing, so this only has to stop very old ones. */
const WEBHOOK_AGE_S = 300;

function keys(): { api: string; token: string; live: boolean } | null {
  const api = env('PADDLE_API_KEY');
  const token = env('PADDLE_CLIENT_TOKEN');
  if (api.startsWith('pdl_live_') && token.startsWith('live_')) return { api, token, live: true };
  if (api.startsWith('pdl_sdbx_') && token.startsWith('test_')) return { api, token, live: false };
  return null;
}

/** For the payment page. */
export const paddleClient = () => {
  const k = keys();
  return k && { token: k.token, sandbox: !k.live };
};

type Reply<T> = { httpStatus: number; data: T | null; code: string | null; why: string };

async function call<T>(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<Reply<T>> {
  const k = keys();
  if (!k) throw new ProviderError('Payments are not set up yet.');
  const res = await fetch(`${k.live ? 'https://api.paddle.com' : 'https://sandbox-api.paddle.com'}${path}`, {
    method,
    headers: { authorization: `Bearer ${k.api}`, 'content-type': 'application/json', 'paddle-version': '1' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as { data?: T; error?: { code?: string; detail?: string; errors?: Array<{ field?: string; message?: string }> } };
  const field = json.error?.errors?.[0];
  const why = [json.error?.detail, field && `${field.field}: ${field.message}`].filter(Boolean).join(' ') || `HTTP ${res.status}`;
  return { httpStatus: res.status, data: res.ok ? (json.data ?? null) : null, code: json.error?.code ?? null, why };
}

async function must<T>(what: string, r: Promise<Reply<T>>): Promise<T> {
  const x = await r;
  if (x.data === null) throw new ProviderError(`${what}: ${x.why}`, x.httpStatus);
  return x.data;
}

/** Free, read-only: whether our keys work. For Administration → Integrations. */
export const paddleStatus = async (): Promise<number> => (await call('GET', '/transactions?per_page=1')).httpStatus;

export type PaddleTx = {
  id: string;
  status: string;
  origin: string;
  customer_id?: string | null;
  subscription_id?: string | null;
  currency_code: string;
  custom_data?: { reference?: unknown } | null;
  billed_at?: string | null;
  created_at?: string;
  billing_period?: { starts_at: string; ends_at: string } | null;
  details?: { totals?: { total?: string; tax?: string; fee?: string | null } | null } | null;
  payments?: Array<{
    status: string;
    error_code?: string | null;
    captured_at?: string | null;
    method_details?: { type?: string | null; card?: { type?: string | null; last4?: string | null; expiry_month?: number | null; expiry_year?: number | null } | null } | null;
  }> | null;
};

/** Exported for the tests. */
export function paddleTx(d: PaddleTx, reference: string): ProviderTransaction {
  const taken = d.payments?.find((p) => p.status === 'captured');
  const last = taken ?? d.payments?.[0];
  const card = taken?.method_details?.card;
  return {
    reference,
    // "paid" is not the end: the subscription exists only once it is "completed", seconds later.
    status: d.status === 'completed' ? 'success' : d.status === 'canceled' || d.status === 'past_due' ? 'failed' : 'pending',
    amountKobo: Number(d.details?.totals?.total ?? NaN),
    taxKobo: Number(d.details?.totals?.tax ?? NaN),
    currency: d.currency_code,
    feeKobo: d.details?.totals?.fee ? Number(d.details.totals.fee) : null,
    channel: last?.method_details?.type ?? null,
    gatewayResponse: taken ? null : (last?.error_code ?? null),
    paidAtIso: taken?.captured_at ?? d.billed_at ?? null,
    customerCode: d.customer_id ?? null,
    subscriptionId: d.subscription_id ?? null,
    renewal: d.origin === 'subscription_recurring',
    period: d.billing_period ? { startIso: d.billing_period.starts_at, endIso: d.billing_period.ends_at } : null,
    authorization: d.subscription_id
      ? {
          code: d.subscription_id,
          reusable: true,
          brand: card?.type?.replaceAll('_', ' ') ?? last?.method_details?.type?.replaceAll('_', ' ') ?? null,
          last4: card?.last4 && /^[0-9]{4}$/.test(card.last4) ? card.last4 : null,
          exp: card?.expiry_month && card.expiry_year ? `${String(card.expiry_month).padStart(2, '0')}/${String(card.expiry_year).slice(-2)}` : null,
        }
      : null,
  };
}

/** Their id for this person, so the email is filled in. Paying works without it. */
async function customerId(email: string): Promise<string | null> {
  const search = async () => (await call<Array<{ id: string }>>('GET', `/customers?email=${encodeURIComponent(email)}`)).data?.[0]?.id ?? null;
  return (await search()) ?? (await call<{ id: string }>('POST', '/customers', { email })).data?.id ?? (await search());
}

const price = (t: Omit<RecurringTerms, 'cancel'>) => ({
  quantity: 1,
  price: {
    description: t.name,
    name: t.interval === 'yearly' ? 'Yearly' : 'Monthly',
    billing_cycle: { interval: t.interval === 'yearly' ? 'year' : 'month', frequency: 1 },
    // Our prices are before tax; Paddle adds the buyer's.
    tax_mode: 'external',
    unit_price: { amount: String(t.priceMinor), currency_code: t.currency },
    quantity: { minimum: 1, maximum: 1 },
    product: { name: t.name, tax_category: 'saas' },
  },
});

type PaddleSub = {
  id: string;
  status: string;
  scheduled_change?: { action: string } | null;
  items?: Array<{ price?: { description?: string; unit_price?: { amount?: string } } | null }>;
};
const subscription = (id: string) => must('Paddle could not find the subscription', call<PaddleSub>('GET', `/subscriptions/${encodeURIComponent(id)}`));

export const paddle: BillingProvider = {
  id: 'paddle',
  name: 'Paddle',

  configured: () => keys() !== null,

  mode() {
    const k = keys();
    return !k ? 'unset' : k.live ? 'live' : 'test';
  },

  async initialize(input) {
    if (input.currency === 'NGN') throw new ProviderError('Paddle cannot charge naira.');
    const { item } = input;
    const customer = await customerId(input.email);
    const tx = await must(
      'Paddle could not start the payment',
      call<PaddleTx>('POST', '/transactions', {
        items: [price({ name: item.name, interval: item.interval, currency: input.currency, priceMinor: item.priceKobo })],
        currency_code: input.currency,
        collection_mode: 'automatic',
        ...(customer ? { customer_id: customer } : {}),
        // First payment only: renewals are at the full price.
        ...(item.creditKobo > 0 ? { discount: { description: 'Credit for unused time', type: 'flat', amount: String(item.creditKobo), recur: false } } : {}),
        custom_data: { ...input.metadata, reference: input.reference },
      })
    );
    return { authorizationUrl: `${new URL(input.callbackUrl).origin}/api/billing/paddle/pay?_ptxn=${tx.id}`, providerRef: tx.id };
  },

  /** Renewals have no reference of ours: theirs is used for both. */
  async verify(reference, id = reference) {
    if (!TXN.test(id)) return null;
    const r = await call<PaddleTx>('GET', `/transactions/${id}`);
    if (r.httpStatus === 404) return null;
    if (!r.data) throw new ProviderError(`Paddle verification failed: ${r.why}`, r.httpStatus);
    // A renewal may carry the first payment's reference along: it is not that payment.
    if (reference !== id && (r.data.custom_data?.reference !== reference || r.data.origin === 'subscription_recurring')) throw new ProviderError('Paddle answered about a different payment.');
    return paddleTx(r.data, reference);
  },

  // The billing service records Paddle's own renewals and never gets here.
  async chargeAuthorization() {
    throw new ProviderError('Paddle charges renewals itself.');
  },

  async refund(input) {
    if (!input.providerRef) throw new ProviderError('Paddle has no record of this payment.');
    if (input.amountKobo) throw new ProviderError('Only full refunds can be made here. Use the Paddle dashboard for a part.');
    const r = await must('Refund not accepted', call<{ status: string }>('POST', '/adjustments', { action: 'refund', type: 'full', transaction_id: input.providerRef, reason: 'requested_by_customer' }));
    return { status: r.status };
  },

  verifyWebhook(rawBody, header) {
    const secret = env('PADDLE_WEBHOOK_SECRET');
    if (!secret || !header) return false;
    const parts = header.split(';').map((p) => p.trim().split('='));
    const ts = parts.find(([k]) => k === 'ts')?.[1] ?? '';
    if (!/^\d{1,12}$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > WEBHOOK_AGE_S) return false;
    const want = crypto.createHmac('sha256', secret).update(`${ts}:${rawBody}`, 'utf8').digest();
    // While a secret is being replaced there is one h1 for each.
    return parts.some(([k, v]) => {
      const given = k === 'h1' && /^[a-f0-9]{64}$/i.test(v ?? '') ? Buffer.from(v, 'hex') : null;
      return given !== null && crypto.timingSafeEqual(given, want);
    });
  },

  recurring: {
    async apply(id, t) {
      const path = `/subscriptions/${encodeURIComponent(id)}`;
      const now = await subscription(id);
      if (now.status === 'canceled') throw new ProviderError('This subscription has already ended at Paddle.');
      if (now.status === 'past_due') {
        // Paddle allows no other change while a payment is overdue.
        if (!t.cancel) throw new ProviderError('Paddle allows no change while a payment is overdue.');
        return paddle.recurring!.end(id);
      }
      const item = now.items?.[0]?.price;
      const same = item?.description === t.name && item?.unit_price?.amount === String(t.priceMinor);
      const cancelling = now.scheduled_change?.action === 'cancel';
      if (same && cancelling === t.cancel) return;
      if (now.scheduled_change) await must('Paddle could not keep the subscription', call('PATCH', path, { scheduled_change: null }));
      if (!same) await must('Paddle could not change the plan', call('PATCH', path, { items: [price(t)], proration_billing_mode: 'do_not_bill' }));
      if (t.cancel) await must('Paddle could not cancel the subscription', call('POST', `${path}/cancel`, { effective_from: 'next_billing_period' }));
    },

    async end(id) {
      if ((await subscription(id)).status === 'canceled') return;
      await must('Paddle could not cancel the subscription', call('POST', `/subscriptions/${encodeURIComponent(id)}/cancel`, { effective_from: 'immediately' }));
    },

    async state(id) {
      const s = await subscription(id);
      return { status: s.status === 'canceled' || s.status === 'paused' ? 'ended' : s.status === 'past_due' ? 'past_due' : 'active', cancelling: s.scheduled_change?.action === 'cancel' };
    },

    async renewals(id) {
      const list = await must('Paddle could not list the payments', call<PaddleTx[]>('GET', `/transactions?subscription_id=${encodeURIComponent(id)}&origin=subscription_recurring&order_by=created_at[DESC]&per_page=5`));
      return list.map((d) => paddleTx(d, d.id));
    },
  },

  async refunded({ providerRef }) {
    type Adjustment = { action: string; status: string; totals?: { total?: string } };
    const list = await must('Paddle could not list the refunds', call<Adjustment[]>('GET', `/adjustments?transaction_id=${encodeURIComponent(providerRef ?? '')}&per_page=50`));
    const sum = (action: string) => list.filter((a) => a.action === action && a.status === 'approved').reduce((n, a) => n + Number(a.totals?.total ?? 0), 0);
    return Math.max(0, sum('refund') + sum('chargeback') - sum('chargeback_reverse'));
  },
};
