/**
 * Flutterwave end to end: the app's own routes, with payments made in
 * Flutterwave's sandbox (test card, no real money).
 * Run: npm run test:flutterwave   (development database, FLWSECK_TEST key only)
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { call, fetchRaw, finish, makeAdmin, run, sql, t, user } from './lib/worker-harness.mts';

const { flutterwave, flutterwaveTx } = await import('../src/server/billing/flutterwave.ts');
const { offeredProviders, setBillingProvidersForTests } = await import('../src/server/billing/providers.ts');
const { loadSubscription, runBillingCycle } = await import('../src/server/billing/service.ts');

const key = process.env.FLUTTERWAVE_SECRET_KEY ?? '';
const encryption = process.env.FLUTTERWAVE_ENCRYPTION_KEY ?? '';
if (!key.startsWith('FLWSECK_TEST') || !encryption) {
  console.log('Skipped: needs a FLWSECK_TEST key and its encryption key.');
  await finish();
}
const hash = crypto.randomBytes(24).toString('hex');
process.env.FLUTTERWAVE_SECRET_HASH = hash;

/** Pays one of our references with Flutterwave's test card, as their payment page would. */
async function payInSandbox(reference: string, kobo: number): Promise<string> {
  const post = async (path: string, body: unknown) =>
    (await (await fetch(`https://api.flutterwave.com/v3${path}`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) })).json()) as any;
  const card = { card_number: '5531886652142950', cvv: '564', expiry_month: '09', expiry_year: '32', currency: 'NGN', amount: String(kobo / 100), email: 'payer@example.com', tx_ref: reference, redirect_url: 'https://example.com/', authorization: { mode: 'pin', pin: '3310' } };
  const c = crypto.createCipheriv('des-ede3', encryption, null);
  const started = await post('/charges?type=card', { client: c.update(JSON.stringify(card), 'utf8', 'base64') + c.final('base64') });
  const done = await post('/validate-charge', { otp: '12345', flw_ref: started.data?.flw_ref, type: 'card' });
  assert.equal(done.data?.status, 'successful', JSON.stringify(done).slice(0, 200));
  return String(done.data.id);
}
const webhook = (body: unknown, header?: string) => fetchRaw(null, 'POST', '/api/webhooks/flutterwave', body, header ? { 'verif-hash': header } : {});
const lastPayment = async (uid: string) => (await sql`SELECT * FROM payments WHERE user_id = ${uid} ORDER BY created_at DESC LIMIT 1`)[0];
const back = async (query: string) => (await fetchRaw(null, 'GET', `/api/billing/flutterwave/callback?${query}`)).headers.get('location')?.split('payment=')[1];
const buy = (u: Parameters<typeof call>[0], provider?: string) => call(u, 'POST', '/api/billing/checkout', { planId: 'personal_plus', interval: 'monthly', provider });

const [ada, bola, chidi, admin] = await Promise.all(['ada', 'bola', 'chidi', 'boss'].map(user));
try {
  await sql`UPDATE app_users SET account_type = 'personal' WHERE id IN (${ada.id}, ${bola.id}, ${chidi.id})`;
  await makeAdmin(admin, 'SUPER_ADMIN');

  await t('naira to kobo is exact, and paying less than the price is caught', async () => {
    const tx = { id: 1, tx_ref: 'chk_x', status: 'successful', amount: 5450.25, charged_amount: 5450.25, currency: 'NGN' };
    assert.equal(flutterwaveTx(tx).amountKobo, 545_025);
    assert.equal(flutterwaveTx({ ...tx, charged_amount: 100 }).amountKobo, 10_000);
    assert.equal(flutterwaveTx({ ...tx, charged_amount: 5600 }).amountKobo, 545_025);
    assert.equal(flutterwaveTx({ ...tx, status: 'anything' }).status, 'pending');
  });
  await t('webhook: refused with no hash, a wrong hash, or none configured', async () => {
    const body = { event: 'charge.completed', data: { id: 1, tx_ref: `chk_none_${run}`, status: 'successful' } };
    assert.equal((await webhook(body)).status, 401);
    assert.equal((await webhook(body, `${hash}x`)).status, 401);
    delete process.env.FLUTTERWAVE_SECRET_HASH;
    assert.equal((await webhook(body, '')).status, 401);
    assert.equal((await webhook(body, 'undefined')).status, 401);
    process.env.FLUTTERWAVE_SECRET_HASH = hash;
  });
  await t('a company on test keys is not offered next to one with live keys', async () => {
    const fake = (id: 'paystack' | 'flutterwave', mode: 'test' | 'live') => ({ ...flutterwave, id, mode: () => mode, configured: () => true });
    const ids = (enabled = true) => offeredProviders({ flutterwave_enabled: enabled }).map((p) => p.id);
    setBillingProvidersForTests({ paystack: fake('paystack', 'live'), flutterwave: fake('flutterwave', 'test') });
    assert.deepEqual(ids(), ['paystack']);
    setBillingProvidersForTests({ paystack: fake('paystack', 'live'), flutterwave: fake('flutterwave', 'live') });
    assert.deepEqual(ids(), ['paystack', 'flutterwave']);
    assert.deepEqual(ids(false), ['paystack'], 'switched off in Administration');
    setBillingProvidersForTests({});
  });
  await t('Paystack stays the default, and an unknown choice is refused', async () => {
    const o = (await call(ada, 'GET', '/api/billing/overview')).json;
    assert.deepEqual(o.providers.map((p: { id: string }) => p.id), ['paystack', 'flutterwave']);
    assert.equal((await buy(ada, 'stripe')).status, 409);
    const r = await buy(chidi);
    assert.match(r.json.authorizationUrl, /paystack/);
    assert.equal((await lastPayment(chidi.id)).provider, 'paystack');
  });

  await t('leaving the payment page without paying changes nothing', async () => {
    const r = await buy(ada, 'flutterwave');
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.match(r.json.authorizationUrl, /^https:\/\/[a-z0-9.-]*flutterwave\.com\//);
    const p = await lastPayment(ada.id);
    assert.equal(p.provider, 'flutterwave');
    assert.equal(await back(`status=cancelled&tx_ref=${p.reference}`), 'failed');
    assert.equal(await back(`status=successful&tx_ref=${p.reference}&transaction_id=1`), 'unknown', 'the address bar is not proof');
    assert.equal(await loadSubscription(ada.id), null);
  });
  await t('a payment for a smaller amount is refused', async () => {
    const p = await lastPayment(ada.id);
    const id = await payInSandbox(p.reference, 10_000);
    assert.equal(await back(`status=successful&tx_ref=${p.reference}&transaction_id=${id}`), 'failed');
    assert.match(String((await lastPayment(ada.id)).failure_reason), /mismatch/);
    assert.equal(await loadSubscription(ada.id), null);
  });
  await t('paid in the sandbox: plan active, one invoice, card kept with Flutterwave', async () => {
    await buy(ada, 'flutterwave');
    const p = await lastPayment(ada.id);
    const id = await payInSandbox(p.reference, Number(p.total_kobo));
    const q = `status=successful&tx_ref=${p.reference}&transaction_id=${id}`;
    assert.deepEqual(await Promise.all([back(q), back(q)]), ['success', 'success']);
    const sub = await loadSubscription(ada.id);
    assert.deepEqual([sub?.status, sub?.provider, sub?.cardLast4, sub?.cardBrand], ['active', 'flutterwave', '2950', 'mastercard']);
    const inv = await sql`SELECT id FROM invoices WHERE user_id = ${ada.id}`;
    assert.equal(inv.length, 1);
    assert.equal((await call(ada, 'GET', `/api/billing/invoices/${inv[0].id}`)).json.invoice.provider, 'Flutterwave');
    assert.ok(!JSON.stringify((await call(ada, 'GET', '/api/billing/overview')).json).includes('flw-t'), 'the card token never reaches the browser');
  });
  await t('webhook alone confirms a payment, once', async () => {
    await buy(bola, 'flutterwave');
    const p = await lastPayment(bola.id);
    const id = await payInSandbox(p.reference, Number(p.total_kobo));
    const body = { event: 'charge.completed', data: { id: Number(id), tx_ref: p.reference, status: 'successful', amount: 1 } };
    const first = await webhook(body, hash);
    assert.deepEqual([first.status, await first.json()], [200, { ok: true }]);
    assert.equal((await loadSubscription(bola.id))?.status, 'active');
    assert.deepEqual(await (await webhook(body, hash)).json(), { ok: true, duplicate: true });
    assert.equal((await sql`SELECT 1 FROM invoices WHERE user_id = ${bola.id}`).length, 1);
  });
  await t('renewal the bank wants approved: nothing granted, the person is asked to pay by hand', async () => {
    await sql`UPDATE subscriptions SET current_period_end = now() - interval '1 minute' WHERE user_id = ${ada.id}`;
    await runBillingCycle();
    const [sub, p] = [await loadSubscription(ada.id), await lastPayment(ada.id)];
    assert.deepEqual([p.purpose, p.provider, p.status], ['renewal', 'flutterwave', 'failed']);
    assert.match(String(p.failure_reason), /approve/);
    assert.equal(sub?.status, 'past_due');
    const r = await call(ada, 'POST', '/api/billing/pay-overdue', { provider: 'flutterwave' });
    assert.equal(r.json.action, 'redirect', JSON.stringify(r.json));
  });
  await t('administration: both companies shown, and a refused refund changes nothing', async () => {
    const o = (await call(admin, 'GET', '/api/admin/billing/overview')).json;
    assert.deepEqual(o.providers.map((p: { name: string }) => p.name), ['Paystack', 'Flutterwave']);
    const p = await lastPayment(bola.id);
    const r = await call(admin, 'POST', `/api/admin/billing/payments/${p.id}/refund`, { reason: 'Automated test' });
    const after = await lastPayment(bola.id);
    // The sandbox balance decides whether Flutterwave accepts it.
    if (r.status === 200) assert.equal(after.status, 'refunded');
    else {
      assert.match(r.json.error, /^Flutterwave refused the refund: ./);
      assert.equal(after.status, 'success');
    }
    console.log(`     refund answer: ${r.status} ${r.json.error ?? r.json.providerStatus}`);
  });
} finally {
  await sql`DELETE FROM billing_events WHERE provider = 'flutterwave' AND reference IN (SELECT reference FROM payments WHERE user_id IN (${ada.id}, ${bola.id}, ${chidi.id}))`;
  await finish();
}
