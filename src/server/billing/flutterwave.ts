/**
 * Flutterwave (v3 API), behind the BillingProvider interface.
 *
 * - Secret key: FLUTTERWAVE_SECRET_KEY, a Worker secret. It never reaches the
 *   browser. The public and encryption keys are not needed: people pay on
 *   Flutterwave's own page.
 * - Their amounts are in naira, ours in kobo. Converted here and nowhere else.
 * - Webhooks carry the "secret hash" set in the Flutterwave dashboard in the
 *   verif-hash header (FLUTTERWAVE_SECRET_HASH). The body itself is not signed,
 *   so it is only ever a hint: the billing service asks Flutterwave again.
 * - A saved card works only with the email Flutterwave recorded for it, so the
 *   two are stored together.
 */
import crypto from 'node:crypto';
import { decimalsOf } from '../../shared/currencies.ts';
import { ProviderError, type BillingProvider, type ProviderTransaction } from './types.ts';

const BASE = 'https://api.flutterwave.com/v3';

const env = (name: string): string | undefined => (process.env[name] || '').trim() || undefined;
const secretKey = () => env('FLUTTERWAVE_SECRET_KEY');

type Reply<T> = { httpStatus: number; json: { status?: string; message?: string; data?: T | null } };

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Reply<T>> {
  const key = secretKey();
  if (!key) throw new ProviderError('Payments are not set up yet.');
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  return { httpStatus: res.status, json: (await res.json().catch(() => ({}))) as Reply<T>['json'] };
}

export type FlutterwaveTx = {
  id: number;
  tx_ref: string;
  status: string;
  amount: number;
  charged_amount?: number | null;
  currency: string;
  payment_type?: string | null;
  processor_response?: string | null;
  created_at?: string | null;
  customer?: { id?: number | null; email?: string | null } | null;
  card?: { token?: string | null; type?: string | null; last_4digits?: string | null; expiry?: string | null } | null;
  meta?: { authorization?: { mode?: string; redirect?: string } | null } | null;
};

// Flutterwave counts in whole units (5450.25), we count in the smallest one.
const toMinor = (amount: unknown, currency: string) => Math.round(Number(amount) * 10 ** decimalsOf(currency));
const toMajor = (minor: number, currency: string) => minor / 10 ** decimalsOf(currency);

/** Exported for the tests. */
export function flutterwaveTx(d: FlutterwaveTx): ProviderTransaction {
  const s = String(d.status);
  const card = d.card;
  const email = d.customer?.email;
  const currency = String(d.currency || '');
  return {
    reference: String(d.tx_ref),
    status: s === 'successful' ? 'success' : s === 'failed' ? 'failed' : 'pending',
    // The lower of the two, so paying less than the price can never pass.
    amountKobo: Math.min(toMinor(d.amount, currency), d.charged_amount == null ? Infinity : toMinor(d.charged_amount, currency)),
    currency,
    channel: d.payment_type ?? null,
    gatewayResponse: d.processor_response ? String(d.processor_response).slice(0, 300) : null,
    paidAtIso: d.created_at && !Number.isNaN(Date.parse(d.created_at)) ? new Date(d.created_at).toISOString() : null,
    customerCode: d.customer?.id != null ? String(d.customer.id) : null,
    authorization:
      card?.token && email
        ? {
            code: JSON.stringify({ token: card.token, email }),
            reusable: true,
            brand: card.type?.trim().toLowerCase().slice(0, 30) || null,
            last4: card.last_4digits && /^[0-9]{4}$/.test(card.last_4digits) ? card.last_4digits : null,
            exp: card.expiry && /^\d{2}\/\d{2}$/.test(card.expiry) ? card.expiry : null,
          }
        : null,
  };
}

/** Their record of one of our payments, or null when they have never seen it. */
async function find(reference: string, transactionId?: string): Promise<FlutterwaveTx | null> {
  // Someone can try several cards for one payment. The id names the exact try,
  // and is believed only when it belongs to our reference.
  if (transactionId && /^\d{1,18}$/.test(transactionId)) {
    const { json } = await call<FlutterwaveTx>('GET', `/transactions/${transactionId}/verify`);
    if (json.status === 'success' && json.data?.tx_ref === reference) return json.data;
  }
  const { httpStatus, json } = await call<FlutterwaveTx>('GET', `/transactions/verify_by_reference?tx_ref=${encodeURIComponent(reference)}`);
  if (json.status === 'success' && json.data) {
    if (json.data.tx_ref !== reference) throw new ProviderError('Flutterwave answered about a different payment.');
    return json.data;
  }
  if (/no transaction was found/i.test(json.message ?? '')) return null;
  throw new ProviderError(json.message || `Flutterwave verification failed (HTTP ${httpStatus}).`, httpStatus);
}

export const flutterwave: BillingProvider = {
  id: 'flutterwave',
  name: 'Flutterwave',

  configured: () => Boolean(secretKey()),

  mode() {
    const k = secretKey();
    if (!k) return 'unset';
    return k.startsWith('FLWSECK_TEST') ? 'test' : 'live';
  },

  async initialize(input) {
    const { httpStatus, json } = await call<{ link?: string }>('POST', '/payments', {
      tx_ref: input.reference,
      amount: toMajor(input.amountKobo, input.currency),
      currency: input.currency,
      redirect_url: input.callbackUrl,
      customer: { email: input.email },
      meta: input.metadata,
      customizations: { title: 'ChekueIT' },
    });
    if (json.status !== 'success' || !json.data?.link) {
      throw new ProviderError(json.message || `Flutterwave could not start the payment (HTTP ${httpStatus}).`, httpStatus);
    }
    return { authorizationUrl: json.data.link };
  },

  async verify(reference, transactionId) {
    const d = await find(reference, transactionId);
    return d ? flutterwaveTx(d) : null;
  },

  async chargeAuthorization(input) {
    const saved = JSON.parse(input.authorizationCode) as { token: string; email: string };
    const { httpStatus, json } = await call<FlutterwaveTx>('POST', '/tokenized-charges', {
      token: saved.token,
      email: saved.email,
      currency: input.currency,
      country: 'NG', // where our merchant account is
      amount: toMajor(input.amountKobo, input.currency),
      tx_ref: input.reference,
      redirect_url: input.callbackUrl,
      meta: input.metadata,
    });
    const failed = (why: string): ProviderTransaction => ({
      reference: input.reference,
      status: httpStatus >= 500 ? 'pending' : 'failed',
      amountKobo: input.amountKobo,
      currency: input.currency,
      channel: 'card',
      gatewayResponse: why.slice(0, 300),
      paidAtIso: null,
      customerCode: null,
      authorization: null,
    });
    if (json.status !== 'success' || !json.data) return failed(json.message || `HTTP ${httpStatus}`);
    const tx = flutterwaveTx(json.data);
    // The bank wants the person to approve this charge. Nobody is there during
    // a renewal, so it cannot finish: they are asked to pay by hand instead.
    if (tx.status === 'pending' && json.data.meta?.authorization?.redirect) return failed('Your bank asked you to approve this payment');
    return tx;
  },

  async refund(input) {
    const d = await find(input.reference);
    if (!d) throw new ProviderError('Flutterwave has no record of this payment.');
    if (d.status !== 'successful') throw new ProviderError('Flutterwave does not show this payment as successful.');
    const { httpStatus, json } = await call<{ status?: string } | string>('POST', `/transactions/${d.id}/refund`, {
      amount: input.amountKobo ? toMajor(input.amountKobo, d.currency) : d.amount,
    });
    if (json.status !== 'success') {
      // The reason, such as "Insufficient Wallet Balance", comes in data.
      throw new ProviderError((typeof json.data === 'string' && json.data) || json.message || `HTTP ${httpStatus}`, httpStatus);
    }
    return { status: String((typeof json.data === 'object' && json.data?.status) || 'pending') };
  },

  verifyWebhook(_rawBody, header) {
    const secret = env('FLUTTERWAVE_SECRET_HASH');
    if (!secret || !header) return false;
    const digest = (s: string) => crypto.createHash('sha256').update(s).digest();
    return crypto.timingSafeEqual(digest(secret), digest(header));
  },
};
