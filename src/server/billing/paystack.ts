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

const BASE = 'https://api.paystack.co';

export interface ProviderTransaction {
  reference: string;
  status: 'success' | 'failed' | 'abandoned' | 'pending' | 'reversed';
  amountKobo: number;
  currency: string;
  channel: string | null;
  gatewayResponse: string | null;
  paidAtIso: string | null;
  customerCode: string | null;
  /** Present when the payment left a card that can be charged again. */
  authorization: { code: string; reusable: boolean; brand: string | null; last4: string | null; exp: string | null } | null;
}

export interface BillingProvider {
  readonly id: 'paystack';
  configured(): boolean;
  mode(): 'test' | 'live' | 'unset';
  initialize(input: { email: string; amountKobo: number; reference: string; callbackUrl: string; metadata: Record<string, unknown> }): Promise<{ authorizationUrl: string }>;
  verify(reference: string): Promise<ProviderTransaction | null>;
  chargeAuthorization(input: { email: string; amountKobo: number; reference: string; authorizationCode: string; metadata: Record<string, unknown> }): Promise<ProviderTransaction>;
  refund(input: { reference: string; amountKobo?: number }): Promise<{ status: string }>;
  verifyWebhook(rawBody: string, signature: string | undefined): boolean;
}

export class ProviderError extends Error {
  constructor(message: string, readonly status: number | null = null) {
    super(message);
  }
}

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

function txOut(d: PaystackTx): ProviderTransaction {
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
      currency: 'NGN',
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
      currency: 'NGN',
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
      currency: 'NGN',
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

  verifyWebhook(rawBody, signature) {
    const key = secretKey();
    if (!key || !signature || !/^[a-f0-9]{128}$/i.test(signature)) return false;
    const expected = crypto.createHmac('sha512', key).update(rawBody).digest();
    const given = Buffer.from(signature, 'hex');
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  },
};

let override: BillingProvider | null = null;

/** The active provider. Flutterwave or Stripe would be added here behind the same interface. */
export function billingProvider(): BillingProvider {
  return override ?? paystack;
}

/** Tests only (scripts/billing-test.mts): swap in a fake provider. */
export function setBillingProviderForTests(p: BillingProvider | null): void {
  override = p;
}
