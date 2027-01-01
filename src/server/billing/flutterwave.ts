/**
 * Flutterwave (v4 API), behind the BillingProvider interface.
 * https://developer.flutterwave.com/v4/docs/ng-bank-account
 *
 * - v4 has no payment page of its own for cards: we would have to collect card
 *   numbers. So people pay from their bank account: Flutterwave gives a page
 *   where they choose their bank and approve. Naira only.
 * - Nothing is saved that could be charged again, so these plans are renewed by
 *   hand. Paystack is the way to pay by card.
 * - Keys: the v4 client ID (FLUTTERWAVE_PUBLIC_KEY) and client secret
 *   (FLUTTERWAVE_SECRET_KEY), Worker secrets, exchanged for a 10-minute token.
 *   v4 keys do not say whether they are live: FLUTTERWAVE_ENVIRONMENT=sandbox
 *   marks test keys.
 * - Their amounts are in naira, ours in kobo. Converted here and nowhere else.
 * - Webhooks are signed: flutterwave-signature = base64(HMAC-SHA256(secret
 *   hash, raw body)). Even so, the billing service asks Flutterwave again.
 */
import crypto from 'node:crypto';
import { decimalsOf } from '../../shared/currencies.ts';
import { ProviderError, type BillingProvider, type ProviderTransaction } from './types.ts';

const TOKEN_URL = 'https://idp.flutterwave.com/realms/flutterwave/protocol/openid-connect/token';

const env = (name: string): string | undefined => (process.env[name] || '').trim() || undefined;
const sandbox = () => env('FLUTTERWAVE_ENVIRONMENT')?.toLowerCase() === 'sandbox';
const base = () => (sandbox() ? 'https://developersandbox-api.flutterwave.com' : 'https://f4bexperience.flutterwave.com');
const keys = () => {
  const id = env('FLUTTERWAVE_PUBLIC_KEY');
  const secret = env('FLUTTERWAVE_SECRET_KEY');
  // v3 keys (FLWSECK-..., FLWPUBK-...) cannot be used with v4.
  return id && secret && ![id, secret].some((k) => k.startsWith('FLW')) ? { id, secret } : null;
};

let token: { value: string; for: string; until: number } | null = null;
async function accessToken(): Promise<string> {
  const k = keys();
  if (!k) throw new ProviderError('Payments are not set up yet.');
  const owner = crypto.createHash('sha256').update(`${k.id}:${k.secret}`).digest('hex');
  if (token && token.for === owner && token.until > Date.now()) return token.value;
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: k.id, client_secret: k.secret, grant_type: 'client_credentials' }).toString(),
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
  if (!res.ok || !json.access_token) throw new ProviderError(`Flutterwave did not accept our keys (HTTP ${res.status}).`, res.status);
  // Replaced a minute early, so it cannot run out during a request.
  token = { value: json.access_token, for: owner, until: Date.now() + (Number(json.expires_in ?? 600) - 60) * 1000 };
  return token.value;
}

type Reply<T> = {
  httpStatus: number;
  json: { status?: string; message?: string; data?: T | null; error?: { type?: string; message?: string; validation_errors?: Array<{ field_name?: string; message?: string }> } };
};

/** key: makes a repeated POST return the first answer instead of doing it twice. */
async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown, key?: string): Promise<Reply<T>> {
  const res = await fetch(`${base()}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${await accessToken()}`,
      'content-type': 'application/json',
      'X-Trace-Id': crypto.randomUUID().replaceAll('-', ''),
      ...(method === 'POST' ? { 'X-Idempotency-Key': key ? crypto.createHash('sha256').update(key).digest('hex') : crypto.randomUUID().replaceAll('-', '') } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  return { httpStatus: res.status, json: (await res.json().catch(() => ({}))) as Reply<T>['json'] };
}

function refused(what: string, r: Reply<unknown>): ProviderError {
  const e = r.json.error;
  const field = e?.validation_errors?.[0];
  const why = [e?.message || r.json.message, field && `${field.field_name}: ${field.message}`].filter(Boolean).join(' ');
  return new ProviderError(`${what}: ${why || `HTTP ${r.httpStatus}`}`, r.httpStatus);
}

/** Free, read-only: whether our keys work. For Administration → Integrations. */
export async function flutterwaveStatus(): Promise<number> {
  try {
    return (await call('GET', '/banks?country=NG')).httpStatus;
  } catch (e) {
    if (e instanceof ProviderError && e.status) return e.status;
    throw e;
  }
}

export type FlutterwaveCharge = {
  id: string;
  reference: string;
  status: string;
  amount: number;
  currency: string;
  /** One line for each kind (app, vat, stamp_duty...), in whole units like amount. */
  fees?: Array<{ type?: string; amount?: number }> | null;
  customer_id?: string | null;
  created_datetime?: string | null;
  payment_method_details?: { type?: string | null } | null;
  processor_response?: { type?: string | null; code?: string | null; message?: string | null } | null;
  next_action?: { type?: string; redirect_url?: { url?: string } } | null;
};

// Flutterwave counts in whole units (5450.25), we count in the smallest one.
const toMinor = (amount: unknown, currency: string) => Math.round(Number(amount) * 10 ** decimalsOf(currency));
const toMajor = (minor: number, currency: string) => minor / 10 ** decimalsOf(currency);

// Our references are chk_..._...; v4 allows no underscore, and ours never hold a dash.
export const toFlutterwaveRef = (ours: string) => ours.replaceAll('_', '-');
export const fromFlutterwaveRef = (theirs: string) => theirs.replaceAll('-', '_');

/** Exported for the tests. */
export function flutterwaveTx(d: FlutterwaveCharge): ProviderTransaction {
  const currency = String(d.currency || '');
  const says = d.processor_response?.message || d.processor_response?.type;
  return {
    reference: fromFlutterwaveRef(String(d.reference)),
    status: d.status === 'succeeded' ? 'success' : d.status === 'failed' || d.status === 'voided' ? 'failed' : 'pending',
    amountKobo: toMinor(d.amount, currency),
    currency,
    feeKobo: d.fees?.length ? d.fees.reduce((n, f) => n + toMinor(f.amount, currency), 0) : null,
    channel: d.payment_method_details?.type ?? null,
    gatewayResponse: says ? String(says).slice(0, 300) : null,
    paidAtIso: d.created_datetime && !Number.isNaN(Date.parse(d.created_datetime)) ? new Date(d.created_datetime).toISOString() : null,
    customerCode: d.customer_id ?? null,
    authorization: null,
  };
}

/** Their record of one of our payments, or null when they have never seen it. */
async function find(reference: string, chargeId?: string): Promise<FlutterwaveCharge | null> {
  const theirs = toFlutterwaveRef(reference);
  // An id from a webhook is believed only when it belongs to our reference.
  if (chargeId && /^chg_[A-Za-z0-9]{1,60}$/.test(chargeId)) {
    const { json } = await call<FlutterwaveCharge>('GET', `/charges/${chargeId}`);
    if (json.status === 'success' && json.data?.reference === theirs) return json.data;
  }
  const r = await call<FlutterwaveCharge[]>('GET', `/charges?reference=${encodeURIComponent(theirs)}`);
  if (r.json.status !== 'success' || !Array.isArray(r.json.data)) throw refused('Flutterwave verification failed', r);
  const mine = r.json.data.filter((d) => d.reference === theirs);
  if (r.json.data.length && !mine.length) throw new ProviderError('Flutterwave answered about a different payment.');
  return mine.find((d) => d.status === 'succeeded') ?? mine[0] ?? null;
}

/** Their id for this person, made the first time they pay. */
async function customerId(email: string): Promise<string> {
  const search = async () => {
    const { json } = await call<Array<{ id: string; email?: string }>>('POST', '/customers/search?page=1&size=10', { email });
    return Array.isArray(json.data) ? json.data.find((c) => c.email?.toLowerCase() === email.toLowerCase())?.id : undefined;
  };
  const known = await search();
  if (known) return known;
  const made = await call<{ id?: string }>('POST', '/customers', { email });
  if (made.json.data?.id) return made.json.data.id;
  // Two checkouts at once: the other one made it.
  const now = made.httpStatus === 409 ? await search() : undefined;
  if (now) return now;
  throw refused('Flutterwave could not register the customer', made);
}

type FlutterwaveRefund = { charge_id?: string; amount_refunded?: number; status?: string; created_datetime?: string | null };

/** Their list has no filter by payment, so all of it is read. */
async function allRefunds(): Promise<FlutterwaveRefund[]> {
  const out: FlutterwaveRefund[] = [];
  for (let page = 1; page <= 50; page++) {
    const r = await call<FlutterwaveRefund[]>('GET', `/refunds?page=${page}&size=50`);
    if (r.json.status !== 'success' || !Array.isArray(r.json.data)) throw refused('Flutterwave could not list the refunds', r);
    out.push(...r.json.data.filter((x) => x.status !== 'failed' && x.status !== 'cancelled'));
    if (r.json.data.length < 50) return out;
  }
  throw new ProviderError('Flutterwave lists too many refunds to read at once.');
}

export const flutterwave: BillingProvider = {
  id: 'flutterwave',
  name: 'Flutterwave',

  configured: () => Boolean(keys()),

  mode: () => (!keys() ? 'unset' : sandbox() ? 'test' : 'live'),

  async initialize(input) {
    if (input.currency !== 'NGN') throw new ProviderError('Flutterwave bank payments are in naira only.');
    const customer = await customerId(input.email);
    const method = await call<{ id?: string }>('POST', '/payment-methods', { type: 'bank_account', bank_account: {} });
    if (!method.json.data?.id) throw refused('Flutterwave could not start the payment', method);
    // They document no parameters on the way back, so our reference goes along.
    const back = new URL(input.callbackUrl);
    back.searchParams.set('tx_ref', input.reference);
    const charge = await call<FlutterwaveCharge>(
      'POST',
      '/charges',
      {
        reference: toFlutterwaveRef(input.reference),
        amount: toMajor(input.amountKobo, input.currency),
        currency: input.currency,
        customer_id: customer,
        payment_method_id: method.json.data.id,
        redirect_url: back.toString(),
        meta: input.metadata,
      },
      `charge:${input.reference}`
    );
    const url = charge.json.data?.next_action?.redirect_url?.url;
    if (charge.json.status !== 'success' || !url?.startsWith('https://')) throw refused('Flutterwave could not start the payment', charge);
    return { authorizationUrl: url };
  },

  async verify(reference, chargeId) {
    const d = await find(reference, chargeId);
    return d ? flutterwaveTx(d) : null;
  },

  // Bank payments leave nothing to charge again; the billing service asks the
  // person to pay by hand and never gets here.
  async chargeAuthorization() {
    throw new ProviderError('Flutterwave plans are renewed by hand.');
  },

  async refund(input) {
    const d = await find(input.reference);
    if (!d) throw new ProviderError('Flutterwave has no record of this payment.');
    if (d.status !== 'succeeded') throw new ProviderError('Flutterwave does not show this payment as successful.');
    const amount = input.amountKobo ? toMajor(input.amountKobo, d.currency) : d.amount;
    const r = await call<{ status?: string }>('POST', '/refunds', { charge_id: d.id, amount, reason: 'requested_by_customer' }, `refund:${d.id}:${amount}`);
    if (r.json.status !== 'success' || !r.json.data || r.json.data.status === 'failed') throw refused('Refund not accepted', r);
    return { status: String(r.json.data.status || 'pending') };
  },

  async refunded({ reference }) {
    const d = await find(reference);
    if (!d) throw new ProviderError('Flutterwave has no record of this payment.');
    return (await allRefunds()).filter((r) => r.charge_id === d.id).reduce((n, r) => n + toMinor(r.amount_refunded ?? 0, d.currency), 0);
  },

  async recentlyRefunded(sinceIso) {
    const ids = new Set((await allRefunds()).filter((r) => r.charge_id && Date.parse(r.created_datetime ?? '') >= Date.parse(sinceIso)).map((r) => r.charge_id!));
    const refs: string[] = [];
    for (const id of [...ids].slice(0, 20)) {
      const { json } = await call<FlutterwaveCharge>('GET', `/charges/${encodeURIComponent(id)}`);
      if (json.status === 'success' && json.data?.reference) refs.push(fromFlutterwaveRef(json.data.reference));
    }
    return refs;
  },

  verifyWebhook(rawBody, header) {
    const secret = env('FLUTTERWAVE_SECRET_HASH');
    if (!secret || !header) return false;
    const want = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest();
    const given = Buffer.from(header.trim(), 'base64');
    return given.length === want.length && crypto.timingSafeEqual(given, want);
  },
};
