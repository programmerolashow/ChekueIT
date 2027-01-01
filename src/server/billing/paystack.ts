/**
 * Paystack, behind the BillingProvider interface (https://paystack.com/docs/api).
 *
 * - Secret key: PAYSTACK_SECRET_KEY (production) or PAYSTACK_TEST_SECRET_KEY,
 *   a Worker secret. It never reaches the browser.
 * - Amounts are in kobo, currency NGN.
 * - Webhooks are signed: x-paystack-signature = HMAC-SHA512(secret key, raw body).
 * - Nothing here decides access. The billing service verifies every
 *   transaction with Paystack before it changes a subscription.
 */
import crypto from 'node:crypto';
import { ProviderError, type BillingProvider, type ProviderTransaction } from './types.ts';

const BASE = 'https://api.paystack.co';

function secretKey(): string | undefined {
  const k = (process.env.PAYSTACK_SECRET_KEY || process.env.PAYSTACK_TEST_SECRET_KEY || '').trim();
  return k || undefined;
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ httpStatus: number; json: { status?: boolean; message?: string; data?: T } }> {
  const key = secretKey();
  if (!key) throw new ProviderError('Payments are not set up yet.');
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as { status?: boolean; message?: string; data?: T };
  return { httpStatus: res.status, json };
}

type PaystackTx = {
  reference: string;
  status: string;
  amount: number;
  currency: string;
  /** In kobo, like amount. */
  fees?: number | null;
  channel?: string | null;
  gateway_response?: string | null;
  paid_at?: string | null;
  paidAt?: string | null;
  customer?: { customer_code?: string | null } | null;
  authorization?: {
    authorization_code?: string;
    reusable?: boolean;
    brand?: string | null;
    card_type?: string | null;
    last4?: string | null;
    exp_month?: string | null;
    exp_year?: string | null;
  } | null;
};

/** Exported for the tests. */
export function txOut(d: PaystackTx): ProviderTransaction {
  const s = String(d.status);
  const status: ProviderTransaction['status'] =
    s === 'success' ? 'success' : s === 'failed' ? 'failed' : s === 'abandoned' ? 'abandoned' : s === 'reversed' ? 'reversed' : 'pending';
  const a = d.authorization;
  const last4 = a?.last4 && /^[0-9]{4}$/.test(a.last4) ? a.last4 : null;
  return {
    reference: String(d.reference),
    status,
    amountKobo: Number(d.amount),
    currency: String(d.currency || ''),
    feeKobo: d.fees ?? null,
    channel: d.channel ?? null,
    gatewayResponse: d.gateway_response ? String(d.gateway_response).slice(0, 300) : null,
    paidAtIso: d.paid_at || d.paidAt ? new Date(String(d.paid_at || d.paidAt)).toISOString() : null,
    customerCode: d.customer?.customer_code ?? null,
    authorization: a?.authorization_code
      ? {
          code: a.authorization_code,
          reusable: a.reusable === true,
          brand: (a.brand || a.card_type || null)?.toString().trim().slice(0, 30) ?? null,
          last4,
          exp: a.exp_month && a.exp_year ? `${String(a.exp_month).padStart(2, '0')}/${String(a.exp_year).slice(-2)}` : null,
        }
      : null,
  };
}

export const paystack: BillingProvider = {
  id: 'paystack',
  name: 'Paystack',

  configured: () => Boolean(secretKey()),

  mode() {
    const k = secretKey();
    if (!k) return 'unset';
    return k.startsWith('sk_live_') ? 'live' : 'test';
  },

  async initialize(input) {
    const { httpStatus, json } = await call<{ authorization_url?: string }>('POST', '/transaction/initialize', {
      email: input.email,
      amount: input.amountKobo,
      currency: input.currency,
      reference: input.reference,
      callback_url: input.callbackUrl,
      metadata: input.metadata,
    });
    if (!json.status || !json.data?.authorization_url) {
      throw new ProviderError(json.message || `Paystack could not start the payment (HTTP ${httpStatus}).`, httpStatus);
    }
    return { authorizationUrl: json.data.authorization_url };
  },

  async verify(reference) {
    const { httpStatus, json } = await call<PaystackTx>('GET', `/transaction/verify/${encodeURIComponent(reference)}`);
    if (httpStatus === 404 || (json.status === false && /not found/i.test(json.message ?? ''))) return null;
    if (!json.status || !json.data) throw new ProviderError(json.message || `Paystack verification failed (HTTP ${httpStatus}).`, httpStatus);
    return txOut(json.data);
  },

  async chargeAuthorization(input) {
    const { httpStatus, json } = await call<PaystackTx>('POST', '/transaction/charge_authorization', {
      email: input.email,
      amount: input.amountKobo,
      currency: input.currency,
      reference: input.reference,
      authorization_code: input.authorizationCode,
      metadata: input.metadata,
    });
    if (json.data?.reference) return txOut(json.data);
    // Declines come back as status false with a message: treat as a failed charge.
    return {
      reference: input.reference,
      status: httpStatus >= 500 ? 'pending' : 'failed',
      amountKobo: input.amountKobo,
      currency: input.currency,
      channel: 'card',
      gatewayResponse: (json.message || `HTTP ${httpStatus}`).slice(0, 300),
      paidAtIso: null,
      customerCode: null,
      authorization: null,
    };
  },

  async refund(input) {
    const { httpStatus, json } = await call<{ status?: string }>('POST', '/refund', {
      transaction: input.reference,
      ...(input.amountKobo ? { amount: input.amountKobo } : {}),
    });
    if (!json.status) throw new ProviderError(json.message || `Paystack refused the refund (HTTP ${httpStatus}).`, httpStatus);
    return { status: String(json.data?.status ?? 'pending') };
  },

  async refunded({ reference, sinceIso }) {
    type Refund = { transaction_reference?: string | null; amount?: number; status?: string };
    const from = encodeURIComponent(new Date(Date.parse(sinceIso) - 86_400_000).toISOString());
    let sum = 0;
    for (let page = 1; page <= 50; page++) {
      const { httpStatus, json } = await call<Refund[]>('GET', `/refund?perPage=100&page=${page}&from=${from}`);
      if (!json.status || !Array.isArray(json.data)) throw new ProviderError(json.message || `Paystack could not list the refunds (HTTP ${httpStatus}).`, httpStatus);
      for (const r of json.data) if (r.transaction_reference === reference && r.status !== 'failed') sum += Math.max(0, Math.floor(Number(r.amount ?? 0)));
      if (json.data.length < 100) return sum;
    }
    // Half a list would look like a refund that failed.
    throw new ProviderError('Paystack lists too many refunds to read at once.');
  },

  verifyWebhook(rawBody, signature) {
    const key = secretKey();
    if (!key || !signature || !/^[a-f0-9]{128}$/i.test(signature)) return false;
    const expected = crypto.createHmac('sha512', key).update(rawBody).digest();
    const given = Buffer.from(signature, 'hex');
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  },
};
