/**
 * Flutterwave v4 end to end: the app's own routes, against a stand-in for
 * Flutterwave written from its documentation. v4 keys do not say whether they
 * are live, so this test never uses the ones in .env and never calls out.
 * Run: npm run test:flutterwave   (development database)
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { call, fetchRaw, finish, makeAdmin, run, sql, t, user } from './lib/worker-harness.mts';

const { flutterwave, flutterwaveTx } = await import('../src/server/billing/flutterwave.ts');
const { offeredProviders, setBillingProvidersForTests } = await import('../src/server/billing/providers.ts');
const { loadSubscription, runBillingCycle } = await import('../src/server/billing/service.ts');

const ID = 'test-client-id';
const hash = crypto.randomBytes(24).toString('hex');
Object.assign(process.env, { FLUTTERWAVE_PUBLIC_KEY: ID, FLUTTERWAVE_SECRET_KEY: 'test-client-secret', FLUTTERWAVE_ENVIRONMENT: 'sandbox', FLUTTERWAVE_SECRET_HASH: hash });

/* ───────────────────────────── The stand-in ───────────────────────────── */

type Charge = { id: string; reference: string; status: string; amount: number; currency: string; customer_id: string; redirect_url: string; created_datetime: string; payment_method_details: { type: string } };
const charges: Charge[] = [];
const customers: Array<{ id: string; email: string }> = [];
const refunds: Array<Record<string, unknown>> = [];
const seen: Array<{ host: string; path: string; headers: Headers }> = [];
let tokens = 0;
let refuseRefund = false;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (/paystack/.test(url.hostname)) throw new Error('This test must not call Paystack.');
  if (!/flutterwave/.test(url.hostname)) return realFetch(input as RequestInfo, init);
  const headers = new Headers(init?.headers);
  seen.push({ host: url.hostname, path: `${init?.method ?? 'GET'} ${url.pathname}`, headers });
  const say = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const ok = (data: unknown, status = 200) => say(status, { status: 'success', message: 'ok', data });
  const no = (status: number, type: string, message: string) => say(status, { status: 'failed', error: { type, code: '1', message, validation_errors: [] } });
  if (url.hostname === 'idp.flutterwave.com') {
    const f = new URLSearchParams(String(init?.body));
    if (f.get('client_id') !== ID || f.get('grant_type') !== 'client_credentials') return say(401, { error: 'invalid_client' });
    return say(200, { access_token: `token-${++tokens}`, expires_in: 600, token_type: 'Bearer' });
  }
  if (!headers.get('authorization')?.startsWith('Bearer token-')) return no(401, 'UNAUTHORIZED', 'No token');
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  if (init?.method === 'POST' && !/^[A-Za-z0-9]{12,255}$/.test(headers.get('x-idempotency-key') ?? '')) return no(400, 'REQUEST_NOT_VALID', 'Bad idempotency key');
  switch (`${init?.method ?? 'GET'} ${url.pathname}`) {
    case 'GET /banks': return ok([]);
    case 'POST /customers/search': return ok(customers.filter((c) => c.email === body.email));
    case 'POST /customers': {
      if (customers.some((c) => c.email === body.email)) return no(409, 'RESOURCE_CONFLICT', 'Exists');
      customers.push({ id: `cus_${customers.length + 1}`, email: body.email });
      return ok(customers.at(-1), 201);
    }
    case 'POST /payment-methods': return body.type === 'bank_account' ? ok({ id: 'pmd_1', type: body.type }, 201) : no(400, 'REQUEST_NOT_VALID', 'type');
    case 'POST /charges': {
      if (!/^[a-zA-Z0-9-]{6,42}$/.test(body.reference)) return no(400, 'REQUEST_NOT_VALID', 'reference');
      if (charges.some((c) => c.reference === body.reference)) return no(409, 'CHARGE_ALREADY_EXISTS', 'Charge with reference already exists');
      const c = { ...body, id: `chg_${crypto.randomBytes(5).toString('hex')}`, status: 'pending', created_datetime: new Date().toISOString(), payment_method_details: { type: 'bank_account' } };
      charges.push(c);
      return ok({ ...c, next_action: { type: 'redirect_url', redirect_url: { url: `https://developersandbox.flutterwave.com/redirects?bank_account&token=${c.id}` } } }, 201);
    }
    case 'GET /charges': return ok(charges.filter((c) => c.reference === url.searchParams.get('reference')));
    case 'POST /refunds': {
      if (refuseRefund) return no(400, 'REFUND_FAILED', 'Insufficient balance');
      refunds.push(body);
      return ok({ id: 'rfd_1', status: 'pending', charge_id: body.charge_id }, 201);
    }
  }
  const one = charges.find((c) => url.pathname === `/charges/${c.id}`);
  return one ? ok(one) : no(404, 'RESOURCE_NOT_FOUND', 'Not found');
}) as typeof fetch;

/* ───────────────────────────────── Tests ──────────────────────────────── */

const webhook = (body: unknown, o: { signature?: string | null } = {}) => {
  const signature = o.signature === undefined ? crypto.createHmac('sha256', hash).update(JSON.stringify(body)).digest('base64') : o.signature;
  return fetchRaw(null, 'POST', '/api/webhooks/flutterwave', body, signature ? { 'flutterwave-signature': signature } : {});
};
const lastPayment = async (uid: string) => (await sql`SELECT * FROM payments WHERE user_id = ${uid} ORDER BY created_at DESC LIMIT 1`)[0];
const chargeFor = (reference: string) => charges.find((c) => c.reference === reference.replaceAll('_', '-'))!;
/** The person comes back from their bank, to the address we gave Flutterwave. */
const comeBack = async (c: Charge) => {
  const u = new URL(c.redirect_url);
  return (await fetchRaw(null, 'GET', `${u.pathname}${u.search}`)).headers.get('location')?.split('payment=')[1];
};
const buy = (u: Parameters<typeof call>[0], provider?: string) => call(u, 'POST', '/api/billing/checkout', { planId: 'personal_plus', interval: 'monthly', provider });
const fake = (id: 'paystack' | 'flutterwave', mode: 'test' | 'live') => ({ ...flutterwave, id, mode: () => mode, configured: () => true });

const [ada, bola, admin] = await Promise.all(['ada', 'bola', 'boss'].map(user));
try {
  await sql`UPDATE app_users SET account_type = 'personal' WHERE id IN (${ada.id}, ${bola.id})`;
  await makeAdmin(admin, 'SUPER_ADMIN');
  setBillingProvidersForTests({ paystack: { ...fake('paystack', 'test'), name: 'Paystack' } });

  await t('naira to kobo is exact; only "succeeded" counts as paid', async () => {
    const tx = { id: 'chg_1', reference: 'chk-a-b', status: 'succeeded', amount: 5450.25, currency: 'NGN' };
    assert.deepEqual([flutterwaveTx(tx).amountKobo, flutterwaveTx(tx).status, flutterwaveTx(tx).reference], [545_025, 'success', 'chk_a_b']);
    assert.deepEqual(['pending', 'failed', 'voided', 'successful'].map((status) => flutterwaveTx({ ...tx, status }).status), ['pending', 'failed', 'failed', 'pending']);
  });
  await t('keys: v3 keys and half a pair are "not set up"; live unless marked sandbox', async () => {
    assert.deepEqual([flutterwave.configured(), flutterwave.mode()], [true, 'test']);
    delete process.env.FLUTTERWAVE_ENVIRONMENT;
    assert.equal(flutterwave.mode(), 'live');
    process.env.FLUTTERWAVE_SECRET_KEY = 'FLWSECK_TEST-x';
    assert.deepEqual([flutterwave.configured(), flutterwave.mode()], [false, 'unset']);
    process.env.FLUTTERWAVE_SECRET_KEY = 'test-client-secret';
    delete process.env.FLUTTERWAVE_PUBLIC_KEY;
    assert.equal(flutterwave.configured(), false);
    Object.assign(process.env, { FLUTTERWAVE_PUBLIC_KEY: ID, FLUTTERWAVE_ENVIRONMENT: 'sandbox' });
  });
  await t('a company on test keys is not offered next to one with live keys', async () => {
    const ids = (enabled = true) => offeredProviders({ flutterwave_enabled: enabled, paddle_enabled: true }).map((p) => p.id);
    setBillingProvidersForTests({ paystack: fake('paystack', 'live'), flutterwave: fake('flutterwave', 'test') });
    assert.deepEqual(ids(), ['paystack']);
    setBillingProvidersForTests({ paystack: fake('paystack', 'live'), flutterwave: fake('flutterwave', 'live') });
    assert.deepEqual(ids(), ['paystack', 'flutterwave']);
    assert.deepEqual(ids(false), ['paystack'], 'switched off in Administration');
    setBillingProvidersForTests({ paystack: { ...fake('paystack', 'test'), name: 'Paystack' } });
  });
  await t('webhook: refused when unsigned, wrongly signed, changed, or not configured', async () => {
    const body = { type: 'charge.completed', data: { id: 'chg_none', reference: `chk-none-${run}`, status: 'succeeded' } };
    assert.equal((await webhook(body, { signature: null })).status, 401);
    assert.equal((await webhook(body, { signature: hash })).status, 401, 'the hash itself is not a signature');
    const other = crypto.createHmac('sha256', hash).update('{}').digest('base64');
    assert.equal((await webhook(body, { signature: other })).status, 401);
    delete process.env.FLUTTERWAVE_SECRET_HASH;
    assert.equal((await webhook(body)).status, 401);
    process.env.FLUTTERWAVE_SECRET_HASH = hash;
  });

  await t('checkout: exact amount, our way back, one customer, one token, test address', async () => {
    const r = await buy(ada, 'flutterwave');
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.match(r.json.authorizationUrl, /^https:\/\/developersandbox\.flutterwave\.com\/redirects/);
    await buy(ada, 'flutterwave');
    const p = await lastPayment(ada.id);
    const c = chargeFor(p.reference);
    assert.deepEqual([c.amount * 100, c.currency], [Number(p.total_kobo), 'NGN']);
    assert.equal(new URL(c.redirect_url).searchParams.get('tx_ref'), p.reference);
    assert.deepEqual([customers.length, tokens], [1, 1]);
    assert.ok(seen.every((s) => ['idp.flutterwave.com', 'developersandbox-api.flutterwave.com'].includes(s.host)));
  });
  await t('coming back without paying, or with a made-up address, gives nothing', async () => {
    const p = await lastPayment(ada.id);
    assert.equal(await comeBack(chargeFor(p.reference)), 'pending');
    const guess = await fetchRaw(null, 'GET', '/api/billing/flutterwave/callback?tx_ref=chk_made_up&status=successful');
    assert.match(String(guess.headers.get('location')), /payment=unknown/);
    assert.equal(await loadSubscription(ada.id), null);
  });
  await t('a payment for a smaller amount is refused', async () => {
    const p = await lastPayment(ada.id);
    Object.assign(chargeFor(p.reference), { status: 'succeeded', amount: 100 });
    assert.equal(await comeBack(chargeFor(p.reference)), 'failed');
    assert.match(String((await lastPayment(ada.id)).failure_reason), /mismatch/);
    assert.equal(await loadSubscription(ada.id), null);
  });
  await t('paid: plan active, one invoice, no card kept', async () => {
    await buy(ada, 'flutterwave');
    const c = chargeFor((await lastPayment(ada.id)).reference);
    c.status = 'succeeded';
    assert.deepEqual(await Promise.all([comeBack(c), comeBack(c)]), ['success', 'success']);
    const sub = await loadSubscription(ada.id);
    assert.deepEqual([sub?.status, sub?.provider, sub?.hasCard], ['active', 'flutterwave', false]);
    const inv = await sql`SELECT id FROM invoices WHERE user_id = ${ada.id}`;
    assert.equal(inv.length, 1);
    assert.equal((await call(ada, 'GET', `/api/billing/invoices/${inv[0].id}`)).json.invoice.provider, 'Flutterwave');
  });
  await t('webhook alone confirms a payment, once, and only if Flutterwave agrees', async () => {
    await buy(bola, 'flutterwave');
    const c = chargeFor((await lastPayment(bola.id)).reference);
    const body = (status: string) => ({ id: 'wbk_1', timestamp: 1, type: 'charge.completed', data: { id: c.id, reference: c.reference, status, amount: c.amount, currency: 'NGN' } });
    await webhook(body('early'));
    assert.equal(await loadSubscription(bola.id), null, 'their API still says pending');
    c.status = 'succeeded';
    const first = await webhook(body('succeeded'));
    assert.deepEqual([first.status, await first.json()], [200, { ok: true }]);
    assert.equal((await loadSubscription(bola.id))?.status, 'active');
    assert.deepEqual(await (await webhook(body('succeeded'))).json(), { ok: true, duplicate: true });
    assert.equal((await sql`SELECT 1 FROM invoices WHERE user_id = ${bola.id}`).length, 1);
  });
  await t('renewal: nothing is charged, the person is asked to pay by hand', async () => {
    await sql`UPDATE subscriptions SET current_period_end = now() - interval '1 minute' WHERE user_id = ${ada.id}`;
    // An unfinished checkout holds renewal back for two hours: make ours older.
    await sql`UPDATE payments SET created_at = now() - interval '3 hours' WHERE user_id = ${ada.id} AND status = 'pending'`;
    const before = charges.length;
    await runBillingCycle();
    assert.equal(charges.length, before);
    assert.equal((await loadSubscription(ada.id))?.status, 'past_due');
    const r = await call(ada, 'POST', '/api/billing/pay-overdue', { provider: 'flutterwave' });
    assert.equal(r.json.action, 'redirect', JSON.stringify(r.json));
    const c = chargeFor((await lastPayment(ada.id)).reference);
    c.status = 'succeeded';
    assert.equal(await comeBack(c), 'success');
    assert.equal((await loadSubscription(ada.id))?.status, 'active');
  });
  await t('refund: a refusal changes nothing, an accepted one is recorded', async () => {
    const p = await lastPayment(bola.id);
    const ask = () => call(admin, 'POST', `/api/admin/billing/payments/${p.id}/refund`, { reason: 'Automated test' });
    refuseRefund = true;
    const no = await ask();
    assert.equal(no.status, 502);
    assert.match(no.json.error, /^Flutterwave refused the refund: .*Insufficient balance/);
    assert.equal((await lastPayment(bola.id)).status, 'success');
    refuseRefund = false;
    assert.equal((await ask()).status, 200);
    assert.equal((await lastPayment(bola.id)).status, 'refunded');
    assert.deepEqual(refunds, [{ charge_id: chargeFor(p.reference).id, amount: Number(p.total_kobo) / 100, reason: 'requested_by_customer' }]);
  });
} finally {
  setBillingProvidersForTests({});
  await sql`DELETE FROM billing_events WHERE provider = 'flutterwave' AND (reference IN (SELECT reference FROM payments WHERE user_id IN (${ada.id}, ${bola.id})) OR reference = ${`chk_none_${run}`})`;
  await finish();
}
