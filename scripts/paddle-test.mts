/**
 * Paddle end to end: the app's own routes and billing job, against a stand-in
 * for Paddle written from its documentation. It never calls out, and never uses
 * the keys in .env. What only the real sandbox can show is in docs/paddle.md.
 * Run: npm run test:paddle   (development database)
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { call, fetchRaw, finish, makeAdmin, run, sql, t, user, type User } from './lib/worker-harness.mts';

const { paddle, paddleTx } = await import('../src/server/billing/paddle.ts');
const { offeredProviders, setBillingProvidersForTests } = await import('../src/server/billing/providers.ts');
const { loadSubscription, runBillingCycle } = await import('../src/server/billing/service.ts');
const { COUNTRY_CODES } = await import('../src/shared/regions.ts');
const { forgetPrices, marketFor, waysToPay } = await import('../src/server/billing/pricing.ts');

const secret = `pdl_ntfset_${crypto.randomBytes(12).toString('hex')}`;
const KEYS = { PADDLE_API_KEY: 'pdl_sdbx_apikey_test', PADDLE_CLIENT_TOKEN: 'test_token', PADDLE_WEBHOOK_SECRET: secret };
Object.assign(process.env, KEYS);

/* ───────────────────────────── The stand-in ───────────────────────────── */

const id = (p: string) => `${p}_01${crypto.randomBytes(12).toString('hex')}`;
type Json = Record<string, any>;
const txns = new Map<string, Json>();
const subs = new Map<string, Json>();
const customers: Json[] = [];
const adjustments: Json[] = [];
let down = ''; // the subscription Paddle does not answer about
const TAX = 0.2; // the buyer is somewhere with 20%
const totals = (price: number, discount = 0) => {
  const tax = Math.round((price - discount) * TAX);
  return { subtotal: String(price), discount: String(discount), tax: String(tax), total: String(price - discount + tax) };
};
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (/paystack|flutterwave/.test(url.hostname)) throw new Error(`This test must not call ${url.hostname}.`);
  if (!/paddle/.test(url.hostname)) return realFetch(input as RequestInfo, init);
  assert.equal(url.hostname, 'sandbox-api.paddle.com', 'test keys must stay in the sandbox');
  const say = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const ok = (data: unknown, status = 200) => say(status, { data, meta: {} });
  const no = (status: number, code: string) => say(status, { error: { type: 'request_error', code, detail: code } });
  const method = init?.method ?? 'GET';
  if (down && url.pathname.includes(down)) return no(503, 'service_unavailable');
  if (new Headers(init?.headers).get('authorization') !== `Bearer ${KEYS.PADDLE_API_KEY}`) return no(403, 'forbidden');
  const body: Json = init?.body ? JSON.parse(String(init.body)) : {};
  const [, kind, one, action] = url.pathname.split('/');
  if (kind === 'customers') {
    if (method === 'GET') return ok(customers.filter((c) => c.email === url.searchParams.get('email')));
    customers.push({ id: id('ctm'), email: body.email });
    return ok(customers.at(-1), 201);
  }
  if (kind === 'transactions' && method === 'POST') {
    const p = body.items[0].price;
    if (typeof p.unit_price.amount !== 'string' || p.unit_price.currency_code !== body.currency_code || p.tax_mode !== 'external') return no(400, 'bad_request');
    // The real one refuses fields it does not know. The currency is the payment's.
    if (Object.keys(body.discount ?? {}).some((k) => !['description', 'type', 'amount', 'recur', 'maximum_recurring_intervals', 'custom_data', 'restrict_to'].includes(k))) return no(400, 'bad_request');
    const x = { id: id('txn'), status: 'draft', origin: 'api', subscription_id: null, billing_period: null, payments: [], created_at: new Date().toISOString(), ...body, details: { totals: totals(Number(p.unit_price.amount), Number(body.discount?.amount ?? 0)) } };
    txns.set(x.id, x);
    return ok(x, 201);
  }
  if (kind === 'transactions' && one) return txns.has(one) ? ok(txns.get(one)) : no(404, 'not_found');
  if (kind === 'transactions') return ok([...txns.values()].filter((x) => x.subscription_id === url.searchParams.get('subscription_id') && x.origin === url.searchParams.get('origin')).reverse());
  if (kind === 'subscriptions') {
    const s = subs.get(one);
    if (!s) return no(404, 'not_found');
    if (method === 'GET') return ok(s);
    if (s.status === 'canceled') return no(400, 'subscription_update_when_canceled');
    if (action === 'cancel') {
      if (body.effective_from === 'immediately') Object.assign(s, { status: 'canceled', scheduled_change: null });
      else s.scheduled_change = { action: 'cancel' };
      return ok(s);
    }
    if (body.scheduled_change === null) s.scheduled_change = null;
    else if (s.scheduled_change) return no(400, 'subscription_scheduled_change_invalid_update');
    if (body.items) {
      if (body.proration_billing_mode !== 'do_not_bill') return no(400, 'bad_request');
      s.items = body.items;
    }
    return ok(s);
  }
  if (kind === 'adjustments' && method === 'POST') {
    const a = { id: id('adj'), action: body.action, status: 'pending_approval', transaction_id: body.transaction_id, totals: { total: txns.get(body.transaction_id)!.details.totals.total } };
    adjustments.push(a);
    return ok(a, 201);
  }
  if (kind === 'adjustments') return ok(adjustments.filter((a) => a.transaction_id === url.searchParams.get('transaction_id')));
  return no(404, 'not_found');
}) as typeof fetch;

const month = (from: number) => ({ starts_at: new Date(from).toISOString(), ends_at: new Date(from + 30 * 86_400_000).toISOString() });
const card = () => [{ status: 'captured', captured_at: new Date().toISOString(), method_details: { type: 'card', card: { type: 'visa', last4: '4242', expiry_month: 3, expiry_year: 2030 } } }];
/** The person pays on Paddle's checkout. */
function pay(x: Json) {
  const s = { id: id('sub'), status: 'active', scheduled_change: null, items: x.items };
  subs.set(s.id, s);
  Object.assign(x, { status: 'completed', subscription_id: s.id, billing_period: month(Date.now()), payments: card() });
  return s;
}
/** Paddle charges the next period by itself. It carries the first payment's data along. */
function renew(s: Json, first: Json, from = Date.now()) {
  const x = { id: id('txn'), status: 'completed', origin: 'subscription_recurring', subscription_id: s.id, currency_code: first.currency_code, custom_data: first.custom_data, billing_period: month(from), payments: card(), details: { totals: totals(Number(s.items[0].price.unit_price.amount)) } };
  txns.set(x.id, x);
  return x;
}

const events: string[] = [];
const webhook = async (type: string, data: Json, o: { signature?: string | null; at?: number; eventId?: string } = {}) => {
  const event_id = o.eventId ?? `evt_${run}_${events.length}`;
  events.push(event_id);
  const body = { event_id, event_type: type, occurred_at: new Date().toISOString(), data };
  const ts = o.at ?? Math.floor(Date.now() / 1000);
  const h1 = crypto.createHmac('sha256', secret).update(`${ts}:${JSON.stringify(body)}`).digest('hex');
  const signature = o.signature === undefined ? `ts=${ts};h1=${h1}` : o.signature?.replace('{ts}', String(ts)).replace('{h1}', h1);
  const r = await fetchRaw(null, 'POST', '/api/webhooks/paddle', body, signature ? { 'paddle-signature': signature } : {});
  return { status: r.status, json: (await r.json()) as Json };
};
const last = async (u: User) => (await sql`SELECT * FROM payments WHERE user_id = ${u.id} ORDER BY created_at DESC LIMIT 1`)[0];
const buy = async (u: User, planId = 'personal_plus', interval = 'monthly') => {
  const r = await call(u, 'POST', '/api/billing/checkout', { planId, interval, provider: 'paddle' });
  assert.equal(r.json.action, 'redirect', JSON.stringify(r.json));
  return { r: r.json, x: txns.get(String((await last(u)).provider_ref))! };
};
const comeBack = async (x: Json) => (await fetchRaw(null, 'GET', `/api/billing/paddle/callback?txn=${x.id}`)).headers.get('location')?.split('payment=')[1];
const subscribe = async (u: User, planId?: string) => {
  const { x } = await buy(u, planId);
  const s = pay(x);
  assert.equal(await comeBack(x), 'success');
  return { x, s };
};
const periodOver = (u: User) => sql`UPDATE subscriptions SET current_period_end = now() - interval '1 minute', renewal_attempt_at = NULL WHERE user_id = ${u.id}`;
const aged = (...who: User[]) => sql`UPDATE paddle_subscriptions SET created_at = now() - interval '2 hours' WHERE user_id = ANY(${who.map((p) => p.id)})`;

const people = await Promise.all(['ada', 'bola', 'chi', 'dayo', 'eze'].map(user));
const [ada, bola, chi, dayo, eze] = people;
const admin = await user('boss');
const [before] = await sql`SELECT enabled FROM provider_currencies WHERE provider = 'paddle' AND currency = 'USD'`;
try {
  await sql`UPDATE app_users SET account_type = 'personal', country = 'US' WHERE id = ANY(${people.map((p) => p.id)})`;
  await sql`UPDATE app_users SET country = 'NG' WHERE id = ${eze.id}`;
  await makeAdmin(admin, 'SUPER_ADMIN');
  setBillingProvidersForTests({ paystack: { ...paddle, id: 'paystack', name: 'Paystack', recurring: undefined, mode: () => 'test' } });

  await t('keys: both needed, of the same kind; test keys never next to live ones', async () => {
    assert.deepEqual([paddle.configured(), paddle.mode()], [true, 'test']);
    process.env.PADDLE_CLIENT_TOKEN = 'live_token';
    assert.deepEqual([paddle.configured(), paddle.mode()], [false, 'unset']);
    process.env.PADDLE_CLIENT_TOKEN = '';
    assert.equal(paddle.configured(), false);
    process.env.PADDLE_CLIENT_TOKEN = KEYS.PADDLE_CLIENT_TOKEN;
    const ids = (on: boolean) => offeredProviders({ flutterwave_enabled: false, paddle_enabled: on }).map((p) => p.id);
    assert.deepEqual([ids(true), ids(false)], [['paystack', 'paddle'], ['paystack']]);
    setBillingProvidersForTests({ paystack: { ...paddle, id: 'paystack', mode: () => 'live' } });
    assert.deepEqual(ids(true), ['paystack']);
    setBillingProvidersForTests({ paystack: { ...paddle, id: 'paystack', name: 'Paystack', recurring: undefined, mode: () => 'test' } });
  });
  await t('only "completed" counts as paid', async () => {
    const x = { id: 'txn_1', origin: 'api', currency_code: 'USD', status: '' };
    assert.deepEqual(['completed', 'paid', 'draft', 'ready', 'canceled'].map((status) => paddleTx({ ...x, status }, 'r').status), ['success', 'pending', 'pending', 'pending', 'failed']);
  });
  await t('webhook: unsigned, wrong, old or changed is refused; one good signature of two is enough', async () => {
    const d = { id: 'txn_00000000000000' };
    assert.equal((await webhook('x.y', d, { signature: null })).status, 401);
    assert.equal((await webhook('x.y', d, { signature: `ts={ts};h1=${'0'.repeat(64)}` })).status, 401);
    assert.equal((await webhook('x.y', d, { at: Math.floor(Date.now() / 1000) - 3600 })).status, 401);
    assert.equal((await webhook('x.y', d, { signature: 'ts=1;h1={h1}' })).status, 401);
    assert.equal((await webhook('x.y', d, { signature: `ts={ts};h1=${'0'.repeat(64)};h1={h1}` })).status, 200);
  });

  await t('while the currency is off, people abroad pay naira and Paddle is not offered', async () => {
    await sql`UPDATE provider_currencies SET enabled = false WHERE provider = 'paddle' AND currency = 'USD'`;
    forgetPrices();
    const o = (await call(ada, 'GET', '/api/billing/overview')).json;
    assert.deepEqual([o.market.chargeCurrency, o.providers.some((p: Json) => p.id === 'paddle')], ['NGN', false]);
  });
  await sql`UPDATE provider_currencies SET enabled = true WHERE provider = 'paddle' AND currency = 'USD'`;
  forgetPrices();

  await t('checkout: price before tax in dollars, our reference, our own page', async () => {
    const o = (await call(ada, 'GET', '/api/billing/overview')).json;
    assert.deepEqual([o.market.chargeCurrency, o.providers.map((p: Json) => [p.id, p.addsTax, p.currency])], ['USD', [['paddle', true, 'USD'], ['paystack', false, 'NGN']]]);
    const { r, x } = await buy(ada);
    const p = await last(ada);
    assert.equal(x.items[0].price.unit_price.amount, String(o.plans.find((q: Json) => q.id === 'personal_plus').pay.monthly));
    assert.deepEqual([Number(p.vat_kobo), Number(p.total_kobo), p.currency, x.custom_data.reference, x.discount], [0, Number(x.items[0].price.unit_price.amount), 'USD', p.reference, undefined]);
    assert.ok(r.authorizationUrl.endsWith(`/api/billing/paddle/pay?_ptxn=${x.id}`), r.authorizationUrl);
    const page = await fetchRaw(null, 'GET', `/api/billing/paddle/pay?_ptxn=${x.id}`);
    const text = await page.text();
    assert.ok(text.includes(x.id) && text.includes('"test_token"') && text.includes("Environment.set('sandbox')"));
    assert.ok(!text.includes(KEYS.PADDLE_API_KEY) && !text.includes(secret));
    assert.equal(page.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
    assert.equal((await fetchRaw(null, 'GET', '/api/billing/paddle/pay?_ptxn=%3Cscript%3E')).status, 302);
  });
  await t('in Nigeria: naira by default, Paddle by choice in dollars; the total shown is the one charged', async () => {
    const o = (await call(eze, 'GET', '/api/billing/overview')).json;
    assert.deepEqual([o.market.payCurrency, o.providers.map((p: Json) => [p.id, p.currency])], ['NGN', [['paystack', 'NGN'], ['paddle', 'USD']]]);
    const ask = async (provider: string) => (await call(eze, 'GET', `/api/billing/quote?planId=personal_plus&interval=monthly${provider}`)).json;
    const [usual, naira, dollars] = [await ask(''), await ask('&provider=paystack'), await ask('&provider=paddle')];
    assert.deepEqual([usual.currency, naira.currency, naira.local, dollars.currency, dollars.local.currency], ['NGN', 'NGN', null, 'USD', 'NGN']);
    assert.ok(Math.abs(dollars.local.totalMinor - naira.priceKobo) <= 1, 'the naira guide leaves our VAT out: Paddle adds the tax');
    const pick = (shown: Json) => call(eze, 'POST', '/api/billing/checkout', { planId: 'personal_plus', interval: 'monthly', provider: 'paddle', totalKobo: shown.totalKobo, currency: shown.currency });
    assert.equal((await pick(naira)).json.code, 'price_changed', 'a naira total is never charged in dollars');
    assert.equal((await pick(dollars)).json.action, 'redirect');
    const p = await last(eze);
    assert.deepEqual([p.provider, p.currency, Number(p.total_kobo)], ['paddle', 'USD', dollars.priceKobo]);
    assert.equal((await call(eze, 'GET', '/api/billing/quote?planId=personal_plus&interval=monthly&provider=flutterwave')).status, 409);
  });
  await t('all three companies are offered to a new subscriber in every country', async () => {
    const own = { ...paddle, recurring: undefined, mode: () => 'test' as const };
    setBillingProvidersForTests({ paystack: { ...own, id: 'paystack', name: 'Paystack' }, flutterwave: { ...own, id: 'flutterwave', name: 'Flutterwave' } });
    try {
      const asked = [null, ...COUNTRY_CODES];
      const missing = await Promise.all(asked.map(async (c) => [c, (await waysToPay(await marketFor(c))).map((w) => w.provider.id).sort().join()]));
      assert.ok(asked.length > 190, String(asked.length));
      assert.deepEqual(missing.filter(([, ids]) => ids !== 'flutterwave,paddle,paystack'), []);
    } finally {
      setBillingProvidersForTests({ paystack: { ...own, id: 'paystack', name: 'Paystack' } });
    }
  });
  await t('coming back unpaid or with a made-up address gives nothing', async () => {
    assert.equal(await comeBack(txns.get(String((await last(ada)).provider_ref))!), 'pending');
    assert.equal(await comeBack({ id: 'txn_0000000000000000' }), 'unknown');
    assert.equal(await loadSubscription(ada.id), null);
  });
  await t('a different price or currency is refused', async () => {
    const { x } = await buy(ada);
    const good = x.details;
    pay(x);
    x.details = { totals: totals(5) };
    assert.equal(await comeBack(x), 'review');
    x.details = good;
    x.currency_code = 'JPY';
    assert.equal(await comeBack(x), 'review');
    assert.equal(await loadSubscription(ada.id), null);
  });

  // Bola's checks never run the billing job, so they can go alongside the others.
  const bolas = (async () => {
  await t('webhook alone confirms a payment, once', async () => {
    const { x } = await buy(bola);
    pay(x);
    const eventId = `evt_${run}_same`;
    assert.deepEqual((await webhook('transaction.completed', x, { eventId })).json, { ok: true });
    assert.deepEqual((await webhook('transaction.completed', x, { eventId })).json, { ok: true, duplicate: true });
    await webhook('transaction.completed', x);
    assert.equal((await loadSubscription(bola.id))?.status, 'active');
    assert.equal((await sql`SELECT 1 FROM invoices WHERE user_id = ${bola.id}`).length, 1);
  });
  await t('cancel and keep reach Paddle; if Paddle is down nothing changes here', async () => {
    const s = subs.get((await loadSubscription(bola.id))!.providerSubscriptionId!)!;
    down = s.id;
    assert.equal((await call(bola, 'POST', '/api/billing/cancel', {})).status, 502);
    assert.equal((await loadSubscription(bola.id))?.cancelAtPeriodEnd, false);
    down = '';
    assert.equal((await call(bola, 'POST', '/api/billing/cancel', {})).status, 200);
    assert.equal(s.scheduled_change?.action, 'cancel');
    assert.equal((await call(bola, 'POST', '/api/billing/resume', {})).status, 200);
    assert.deepEqual([s.scheduled_change, s.status], [null, 'active']);
  });
  await t('cancelled from Paddle\'s own email: we follow', async () => {
    const s = subs.get((await loadSubscription(bola.id))!.providerSubscriptionId!)!;
    s.scheduled_change = { action: 'cancel' };
    await webhook('subscription.updated', s);
    assert.equal((await loadSubscription(bola.id))?.cancelAtPeriodEnd, true);
    s.scheduled_change = null;
    await webhook('subscription.updated', s);
    assert.equal((await loadSubscription(bola.id))?.cancelAtPeriodEnd, false);
  });
  await t('a subscription that is not ours is left alone', async () => {
    const s = { id: id('sub'), status: 'active', scheduled_change: null, items: [] };
    subs.set(s.id, s);
    const x = renew({ ...s, items: [{ price: { unit_price: { amount: '900' } } }] }, { currency_code: 'USD', custom_data: null });
    assert.equal((await webhook('transaction.completed', x)).status, 200);
    assert.equal((await webhook('subscription.updated', s)).status, 200);
    assert.equal((await sql`SELECT 1 FROM payments WHERE reference = ${x.id}`).length, 0);
  });
  await t('refund: recorded only once Paddle approves it', async () => {
    const [p] = await sql`SELECT * FROM payments WHERE user_id = ${bola.id} AND status = 'success'`;
    const r = await call(admin, 'POST', `/api/admin/billing/payments/${p.id}/refund`, { reason: 'Automated test' });
    assert.deepEqual([r.status, r.json.providerStatus], [200, 'pending_approval']);
    const status = async () => (await sql`SELECT status FROM payments WHERE id = ${p.id}`)[0].status;
    await webhook('adjustment.created', adjustments[0]);
    assert.equal(await status(), 'success');
    adjustments[0].status = 'approved';
    await webhook('adjustment.updated', adjustments[0]);
    assert.equal(await status(), 'refunded');
  });
  })();

  let first: Awaited<ReturnType<typeof subscribe>>;
  await t('paid: plan active until the day Paddle charges again, their tax on the invoice', async () => {
    first = await subscribe(ada);
    const sub = (await loadSubscription(ada.id))!;
    assert.deepEqual([sub.status, sub.provider, sub.providerSubscriptionId, sub.cardLast4, sub.cardExp, sub.currency], ['active', 'paddle', first.s.id, '4242', '03/30', 'USD']);
    assert.equal(sub.periodEnd.toISOString(), first.x.billing_period.ends_at);
    const inv = await sql`SELECT id, vat_kobo, vat_rate, total_kobo FROM invoices WHERE user_id = ${ada.id}`;
    assert.deepEqual([inv.length, String(inv[0].vat_kobo), Number(inv[0].vat_rate) > 19, String(inv[0].total_kobo)], [1, first.x.details.totals.tax, true, first.x.details.totals.total]);
    assert.equal((await call(ada, 'GET', `/api/billing/invoices/${inv[0].id}`)).json.invoice.soldByProvider, true);
    const o = (await call(ada, 'GET', '/api/billing/overview')).json;
    assert.deepEqual([o.nextPayment.totalKobo, o.subscription.plusTax], [Number(first.x.items[0].price.unit_price.amount), true]);
  });


  await t('renewal by webhook: recorded once, new period, nothing charged by us', async () => {
    const x = renew(first.s, first.x, Date.now() + 30 * 86_400_000);
    await webhook('transaction.completed', x);
    await webhook('transaction.completed', x);
    const p = await last(ada);
    assert.deepEqual([p.reference, p.purpose, p.initiated_by, p.status, String(p.total_kobo)], [x.id, 'renewal', 'system', 'success', x.details.totals.total]);
    assert.equal((await sql`SELECT 1 FROM payments WHERE user_id = ${ada.id} AND purpose = 'renewal'`).length, 1);
    assert.equal((await loadSubscription(ada.id))?.periodEnd.toISOString(), x.billing_period.ends_at);
  });
  await t('renewal without a webhook: the billing job waits, then finds it', async () => {
    await periodOver(ada);
    await runBillingCycle();
    assert.equal((await loadSubscription(ada.id))?.status, 'active', 'Paddle has not charged yet');
    const x = renew(first.s, first.x);
    await sql`UPDATE subscriptions SET renewal_attempt_at = NULL WHERE user_id = ${ada.id}`;
    await runBillingCycle();
    assert.equal((await loadSubscription(ada.id))?.periodEnd.toISOString(), x.billing_period.ends_at);
    assert.equal((await last(ada)).reference, x.id, 'recorded, not charged by us');
  });
  await t('upgrade: credit on the first payment only, then the old subscription is cancelled at Paddle', async () => {
    const { x } = await buy(ada, 'personal_unlimited');
    const p = await last(ada);
    assert.ok(Number(p.credit_kobo) > 0);
    assert.deepEqual([x.discount.amount, x.discount.recur, Number(p.subtotal_kobo)], [String(p.credit_kobo), false, Number(p.price_kobo) - Number(p.credit_kobo)]);
    const s = pay(x);
    assert.equal(await comeBack(x), 'success');
    assert.equal((await loadSubscription(ada.id))?.providerSubscriptionId, s.id);
    await aged(ada);
    await runBillingCycle();
    assert.deepEqual([first.s.status, s.status], ['canceled', 'active']);
  });
  await t('downgrade: the next renewal is at the lower price; yearly and monthly do not mix', async () => {
    const s = subs.get((await loadSubscription(ada.id))!.providerSubscriptionId!)!;
    const high = s.items[0].price.unit_price.amount;
    assert.equal((await call(ada, 'GET', '/api/billing/quote?planId=personal_plus&interval=yearly')).status, 409);
    const down1 = await call(ada, 'POST', '/api/billing/checkout', { planId: 'personal_plus', interval: 'monthly' });
    assert.equal(down1.json.action, 'scheduled', JSON.stringify(down1.json));
    assert.ok(Number(s.items[0].price.unit_price.amount) < Number(high));
    assert.equal((await call(ada, 'POST', '/api/billing/undo-change', {})).status, 200);
    assert.equal(s.items[0].price.unit_price.amount, high);
    await call(ada, 'POST', '/api/billing/checkout', { planId: 'personal_plus', interval: 'monthly' });
    await webhook('transaction.completed', renew(s, first.x, Date.now() + 30 * 86_400_000));
    const sub = await loadSubscription(ada.id);
    assert.deepEqual([sub?.planId, sub?.pendingPlanId, String(sub?.priceMinor)], ['personal_plus', null, s.items[0].price.unit_price.amount]);
  });

  await t('declined renewal: grace period, paying by hand starts a new one, the old one ends', async () => {
    const { x, s } = await subscribe(chi);
    await periodOver(chi);
    s.status = 'past_due';
    Object.assign(renew(s, x), { status: 'past_due', payments: [{ status: 'error', error_code: 'declined' }] });
    await webhook('subscription.past_due', s);
    await runBillingCycle();
    assert.equal((await loadSubscription(chi.id))?.status, 'past_due');
    const r = await call(chi, 'POST', '/api/billing/pay-overdue', { provider: 'paddle' });
    assert.equal(r.json.action, 'redirect', JSON.stringify(r.json));
    const again = txns.get(String((await last(chi)).provider_ref))!;
    const s2 = pay(again);
    assert.equal(await comeBack(again), 'success');
    const sub = await loadSubscription(chi.id);
    assert.deepEqual([sub?.status, sub?.providerSubscriptionId, sub?.periodEnd.toISOString()], ['active', s2.id, again.billing_period.ends_at]);
    await aged(chi);
    await runBillingCycle();
    assert.deepEqual([s.status, s2.status], ['canceled', 'active']);
  });
  await t('suspended or deleted account: Paddle stops charging', async () => {
    const s = subs.get((await loadSubscription(chi.id))!.providerSubscriptionId!)!;
    await sql`DELETE FROM subscriptions WHERE user_id = ${chi.id}`; // what deleting an account does
    const d = await subscribe(dayo);
    await sql`UPDATE subscriptions SET status = 'suspended' WHERE user_id = ${dayo.id}`;
    await aged(chi, dayo);
    await runBillingCycle();
    assert.deepEqual([s.status, d.s.status, (await loadSubscription(dayo.id))?.hasCard], ['canceled', 'canceled', false]);
  });
  await bolas;
} finally {
  setBillingProvidersForTests({});
  await sql`UPDATE provider_currencies SET enabled = ${before?.enabled === true} WHERE provider = 'paddle' AND currency = 'USD'`;
  await sql`DELETE FROM billing_events WHERE provider = 'paddle' AND event_key LIKE ${`evt_${run}_%`}`;
  await sql`DELETE FROM paddle_subscriptions WHERE user_id = ANY(${people.map((p) => p.id)})`;
  await finish();
}
