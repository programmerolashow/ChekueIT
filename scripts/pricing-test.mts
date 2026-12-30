/**
 * Regional prices, end to end: the real Worker and database, a fake payment
 * company, and made-up exchange rates. No money moves.
 * Run: npm run test:pricing   (development database)
 *
 * Rules, overrides and payment currencies on this database are put back at the
 * end, and the price versions made here are removed.
 */
import assert from 'node:assert/strict';
import { call, finish, makeAdmin, run, sql, t, user } from './lib/worker-harness.mts';

const pricing = await import('../src/server/billing/pricing.ts');
const { computePrices, drift, fetchRates, forgetPrices, loadPriceInputs, localPrice, parseRate, publishPrices, readRounding, refreshRates, roundPrice, runPricing } = pricing;
const { setBillingProvidersForTests } = await import('../src/server/billing/providers.ts');
const { flutterwaveTx } = await import('../src/server/billing/flutterwave.ts');
const { runBillingCycle, settleByReference, loadSubscription } = await import('../src/server/billing/service.ts');
const { ALL_CURRENCIES, currencyOf, decimalsOf, money } = await import('../src/shared/currencies.ts');
const { COUNTRY_CODES } = await import('../src/shared/regions.ts');
type Provider = import('../src/server/billing/types.ts').BillingProvider;

/** What the payment company was asked for, by reference. */
const asked = new Map<string, { amountKobo: number; currency: string }>();
let answer: { currency?: string } = {};
const fake = (id: 'paystack' | 'flutterwave'): Provider => {
  const tx = (reference: string) => ({
    reference, status: 'success' as const, amountKobo: asked.get(reference)!.amountKobo, currency: answer.currency ?? asked.get(reference)!.currency, channel: 'card', gatewayResponse: 'Approved',
    paidAtIso: new Date().toISOString(), customerCode: null, authorization: { code: 'AUTH_x', reusable: true, brand: 'visa', last4: '4081', exp: '12/30' },
  });
  return {
    id, name: id === 'paystack' ? 'Paystack' : 'Flutterwave', configured: () => true, mode: () => 'test', verifyWebhook: () => true,
    initialize: async (i) => (asked.set(i.reference, i), { authorizationUrl: `https://pay.example/${i.reference}` }),
    verify: async (reference) => (asked.has(reference) ? tx(reference) : null),
    chargeAuthorization: async (i) => (asked.set(i.reference, i), tx(i.reference)),
    refund: async () => ({ status: 'pending' }),
  };
};
setBillingProvidersForTests({ paystack: fake('paystack'), flutterwave: fake('flutterwave') });

const [ada, kofi, boss, clerk] = await Promise.all(['ada', 'kofi', 'boss', 'clerk'].map(user));
const live = async (country: string) => (await call(null, 'GET', `/api/public-plans?country=${country}`)).json;
const plus = (d: any) => d.plans.find((p: any) => p.id === 'personal_plus');
const lastPayment = async (uid: string) => (await sql`SELECT * FROM payments WHERE user_id = ${uid} ORDER BY created_at DESC LIMIT 1`)[0];
const setCountry = async (uid: string, c: string) => void (await sql`UPDATE app_users SET country = ${c} WHERE id = ${uid}`);
const quote = async (u: typeof ada, planId: string, interval = 'monthly') => (await call(u, 'GET', `/api/billing/quote?planId=${planId}&interval=${interval}`)).json;
const reason = `pricing test ${run}`;
const startedAt = new Date().toISOString();

const [{ v: versionBefore }] = await sql`SELECT COALESCE(max(id), 0)::bigint AS v FROM price_versions`;
const [{ v: runBefore }] = await sql`SELECT COALESCE(max(id), 0)::bigint AS v FROM exchange_rate_runs`;
const saved = {
  rules: await sql`SELECT * FROM regional_rules WHERE currency IN ('KES', 'EUR', 'JPY')`,
  overrides: await sql`SELECT * FROM regional_overrides WHERE currency IN ('KES', 'EUR', 'JPY')`,
  allowed: await sql`SELECT * FROM provider_currencies WHERE currency IN ('KES', 'JPY')`,
};

try {
  await sql`UPDATE app_users SET account_type = 'personal' WHERE id IN (${ada.id}, ${kofi.id})`;
  await Promise.all([makeAdmin(boss, 'BILLING_ADMIN'), makeAdmin(clerk, 'SUPPORT_ADMIN')]);

  await t('every country has a currency, from the ISO lists', async () => {
    const expected = { NG: 'NGN', US: 'USD', GB: 'GBP', GH: 'GHS', KE: 'KES', ZA: 'ZAR', CA: 'CAD', DE: 'EUR', FR: 'EUR', IN: 'INR', AU: 'AUD', AE: 'AED', SA: 'SAR', JP: 'JPY', CH: 'CHF', BR: 'BRL', SG: 'SGD', NZ: 'NZD', SN: 'XOF', CM: 'XAF', HR: 'EUR', BG: 'EUR', EC: 'USD' };
    for (const [c, code] of Object.entries(expected)) assert.equal(currencyOf(c), code, c);
    const known = new Set(Intl.supportedValuesOf('currency'));
    for (const c of COUNTRY_CODES) assert.match(currencyOf(c), /^[A-Z]{3}$/, c);
    assert.deepEqual(ALL_CURRENCIES.filter((c) => !known.has(c) && !['XCG', 'SLE'].includes(c)), []);
    // Only these countries share the dollar; a missing line in the table would add one.
    assert.equal(COUNTRY_CODES.filter((c) => currencyOf(c) === 'USD').length, 20);
    for (const c of ALL_CURRENCIES.filter((x) => known.has(x))) {
      const intl = new Intl.NumberFormat('en', { style: 'currency', currency: c }).resolvedOptions().maximumFractionDigits;
      if (intl !== decimalsOf(c)) assert.ok(intl === 0 && decimalsOf(c) >= 2, `${c}: ${intl} against ${decimalsOf(c)}`);
    }
  });
  await t('amounts are written with their currency, and naira as before', async () => {
    assert.equal(money(200_000, 'NGN'), '₦2,000');
    assert.equal(money(545_025, 'NGN'), '₦5,450.25');
    assert.equal(money(149, 'USD'), '$1.49 USD');
    assert.equal(money(230, 'JPY'), '¥230 JPY');
    assert.equal(money(18_600, 'KES'), 'KES 186');
    assert.equal(money(490, 'KWD'), 'KWD 0.490');
  });
  await t('arithmetic is exact: no floating point, free stays free, paid never becomes free', async () => {
    assert.equal(parseRate('0.000716'), 716_000_000_000_000n);
    assert.equal(parseRate('7.16e-4'), parseRate('0.000716'));
    assert.throws(() => parseRate('NaN'));
    const rate = parseRate('0.1');
    assert.deepEqual(localPrice({ monthlyKobo: 0, yearlyKobo: 0 }, 'USD', rate), { monthly: 0, yearly: 0 });
    assert.deepEqual(localPrice({ monthlyKobo: 200_000, yearlyKobo: 2_160_000 }, 'KES', parseRate('0.09')), { monthly: 18_000, yearly: 194_000 }); // 180 × 10.8 = 1,944 → 1,940
    const tiny = localPrice({ monthlyKobo: 200_000, yearlyKobo: 2_160_000 }, 'KWD', parseRate('0.00000001'));
    assert.ok(tiny.monthly > 0 && tiny.yearly > 0);
    assert.equal(localPrice({ monthlyKobo: 100_000_000_000, yearlyKobo: 1_080_000_000_000 }, 'USD', parseRate('1')).monthly, 100_000_000_000);
  });
  await t('rounding follows the currency: endings, whole units, larger steps', async () => {
    assert.equal(roundPrice(143n, 'USD'), 149n);
    assert.equal(roundPrice(3_521n, 'USD'), 3_499n);
    assert.equal(roundPrice(46_580n, 'KES'), 46_600n);
    assert.equal(roundPrice(2_293n, 'JPY'), 2_290n);
    assert.equal(roundPrice(66_123n, 'XOF'), 66_100n);
    assert.equal(readRounding([{ below: null, step: 0.5, minus: 0 }], 'JPY'), null, 'yen has no decimals');
    assert.equal(readRounding([{ below: 10, step: 1, minus: 1 }, { below: null, step: 1, minus: 0 }], 'USD'), null, 'must leave something');
  });

  await t('real rates load, and a source that fails, lies or goes quiet changes nothing', async () => {
    const real = await refreshRates();
    assert.ok(real.ok, real.detail);
    const before = await pricing.latestRates();
    assert.ok(before.rates.size > 140);
    const bad = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    for (const f of [bad({}, 500), bad({ result: 'success', time_last_update_unix: 1, rates: { NGN: 0, USD: 1 } }), bad({ result: 'success', time_last_update_unix: 1, rates: { NGN: 1500, USD: 1 } }), (async () => Promise.reject(new Error('offline'))) as unknown as typeof fetch]) {
      assert.equal((await refreshRates(f)).ok, false);
    }
    assert.deepEqual([...(await pricing.latestRates()).rates], [...before.rates], 'the last good rates stay');
    const rates: Record<string, number> = { USD: 1, NGN: 1500 };
    for (const c of ALL_CURRENCIES) rates[c] ??= 2;
    rates.JPY = 0;
    rates.KES = null as never;
    const got = await fetchRates(bad({ result: 'success', time_last_update_unix: 1_800_000_000, rates }));
    assert.equal(got.rates.has('JPY'), false, 'a zero is no rate');
    assert.equal(got.rates.has('KES'), false, 'nor is an empty one');
  });

  await t('every plan keeps its yearly saving in every currency, with no price at zero', async () => {
    const x = await loadPriceInputs();
    const rows = computePrices({ ...x, rules: new Map(), overrides: [] });
    assert.ok(rows.length > 140 * x.plans.length);
    for (const r of rows) {
      const saving = 1 - r.yearly / (r.monthly * 12);
      assert.ok(r.monthly > 0 && Number.isSafeInteger(r.monthly) && Number.isSafeInteger(r.yearly), `${r.currency} ${r.planId}`);
      assert.ok(saving >= 0.0999 && saving < 0.2, `${r.currency} ${r.planId}: ${(saving * 100).toFixed(1)}%`);
    }
  });

  await publishPrices('system', reason);
  await t('each country sees its own currency; Nigeria sees the plan prices exactly', async () => {
    const [ng, us, gb, de, ke, gh] = await Promise.all(['NG', 'US', 'GB', 'DE', 'KE', 'GH'].map(live));
    assert.equal(ng.market.currency, 'NGN');
    assert.deepEqual(plus(ng).local, { monthly: plus(ng).priceMonthlyKobo, yearly: plus(ng).priceYearlyKobo });
    for (const [d, code] of [[us, 'USD'], [gb, 'GBP'], [de, 'EUR'], [ke, 'KES'], [gh, 'GHS']] as const) {
      assert.equal(d.market.currency, code);
      assert.ok(plus(d).local.monthly > 0 && plus(d).local.monthly !== plus(ng).local.monthly);
      assert.deepEqual(d.plans.filter((p: any) => p.isFree).map((p: any) => p.local), d.plans.filter((p: any) => p.isFree).map(() => ({ monthly: 0, yearly: 0 })));
      assert.equal(plus(d).priceMonthlyKobo, plus(ng).priceMonthlyKobo, 'the baseline is untouched');
    }
    assert.equal((await live('KP')).market.currency, 'NGN', 'no rate: naira, never a guess');
    assert.equal((await live('xx')).market.currency, 'NGN');
  });

  await t('a currency nobody can charge is shown as a guide, and checkout is in naira', async () => {
    await sql`UPDATE provider_currencies SET enabled = false WHERE currency IN ('KES', 'JPY')`;
    forgetPrices();
    await setCountry(kofi.id, 'KE');
    const o = (await call(kofi, 'GET', '/api/billing/overview')).json;
    assert.deepEqual(o.market, { country: 'KE', currency: 'KES', payCurrency: 'NGN', chargeCurrency: 'NGN' });
    const q = await quote(kofi, 'personal_plus');
    assert.equal(q.currency, 'NGN');
    assert.equal(q.totalKobo, 215_000);
    assert.equal(q.local.currency, 'KES');
    const r = (await call(kofi, 'POST', '/api/billing/checkout', { planId: 'personal_plus', interval: 'monthly' })).json;
    assert.deepEqual([asked.get(r.reference)!.currency, asked.get(r.reference)!.amountKobo], ['NGN', 215_000]);
  });

  const put = (path: string, body: unknown, who = boss) => call(who, 'PUT', `/api/admin/billing/regional${path}`, body);
  await t('only billing administrators can change prices, and must say why', async () => {
    assert.ok([403, 404].includes((await put('/rules', { currency: 'KES', enabled: true, reason }, ada)).status));
    assert.equal((await put('/rules', { currency: 'KES', enabled: true, reason }, clerk)).status, 403);
    assert.equal((await call(clerk, 'POST', '/api/admin/billing/regional/publish', { reason })).status, 403);
    assert.equal((await put('/rules', { currency: 'KES', enabled: true })).status, 400);
    assert.equal((await put('/rules', { currency: 'NGN', enabled: true, reason })).status, 400, 'naira is the baseline');
    assert.equal((await put('/rules', { currency: 'KES', country: 'DE', enabled: true, reason })).status, 400);
    assert.equal((await put('/overrides', { currency: 'KES', planId: 'free', monthly: 100, yearly: 100, reason })).status, 400, 'free stays free');
    assert.equal((await put('/overrides', { currency: 'KES', planId: 'personal_plus', monthly: 100, yearly: 5000, reason })).status, 400);
  });
  await t('an adjustment or a fixed price is seen only after publishing, and is in the audit trail', async () => {
    const before = plus(await live('KE')).local;
    assert.equal((await put('/rules', { currency: 'KES', enabled: true, adjustmentBps: -2000, reason })).status, 200);
    assert.equal((await put('/overrides', { currency: 'EUR', country: 'DE', planId: 'personal_plus', monthly: 299, yearly: 2999, reason })).status, 200);
    assert.deepEqual(plus(await live('KE')).local, before);
    const p = await call(boss, 'POST', '/api/admin/billing/regional/publish', { reason });
    assert.equal(p.status, 200, JSON.stringify(p.json));
    const after = plus(await live('KE')).local;
    assert.ok(Math.abs(after.monthly / before.monthly - 0.8) < 0.02, `${before.monthly} to ${after.monthly}`);
    assert.deepEqual(plus(await live('DE')).local, { monthly: 299, yearly: 2999 });
    assert.notDeepEqual(plus(await live('FR')).local, { monthly: 299, yearly: 2999 }, 'only Germany');
    const logs = await sql`SELECT action FROM admin_audit_logs WHERE actor_id = ${boss.id} AND result = 'success' ORDER BY action`;
    assert.deepEqual(logs.map((l) => l.action), ['REGIONAL_OVERRIDE_SET', 'REGIONAL_PRICES_PUBLISH', 'REGIONAL_RULE_UPDATE']);
    const view = await call(boss, 'GET', '/api/admin/billing/regional');
    assert.equal(view.status, 200);
    assert.ok(view.json.preview.every((x: any) => x.monthly === x.liveMonthly && x.yearly === x.liveYearly), 'nothing left to publish');
  });

  let agreed = 0;
  await t('once approved, checkout asks for exactly the price shown, in that currency', async () => {
    assert.equal((await put('/provider-currencies', { provider: 'flutterwave', currency: 'KES', enabled: true, reason })).status, 200);
    await setCountry(ada.id, 'KE');
    const o = (await call(ada, 'GET', '/api/billing/overview')).json;
    assert.deepEqual([o.market.payCurrency, o.providers.map((p: any) => p.id)], ['KES', ['flutterwave', 'paystack']], 'Paystack cannot charge it, so it comes second and asks for naira');
    assert.deepEqual(o.providers.map((p: any) => p.currency), ['KES', 'NGN']);
    const shown = o.plans.find((p: any) => p.id === 'personal_plus').local;
    assert.deepEqual(shown, plus(await live('KE')).local, 'the public page and the billing page agree');
    const [m, y] = [await quote(ada, 'personal_plus'), await quote(ada, 'personal_plus', 'yearly')];
    assert.deepEqual([m.priceKobo, y.priceKobo, m.currency, m.local], [shown.monthly, shown.yearly, 'KES', null]);
    assert.equal(m.totalKobo, m.priceKobo + Math.round((m.priceKobo * 75) / 1000));
    const stale = await call(ada, 'POST', '/api/billing/checkout', { planId: 'personal_plus', interval: 'monthly', totalKobo: m.totalKobo - 1, currency: 'KES' });
    assert.deepEqual([stale.status, stale.json.code], [409, 'price_changed']);
    const r = (await call(ada, 'POST', '/api/billing/checkout', { planId: 'personal_plus', interval: 'monthly', totalKobo: m.totalKobo, currency: 'KES' })).json;
    assert.deepEqual([asked.get(r.reference)!.currency, asked.get(r.reference)!.amountKobo], ['KES', m.totalKobo]);
    agreed = m.priceKobo;
  });
  await t('the right number in the wrong currency is refused', async () => {
    const p = await lastPayment(ada.id);
    answer = { currency: 'NGN' };
    assert.equal(await settleByReference(String(p.reference)), 'mismatch');
    answer = {};
    assert.equal(await loadSubscription(ada.id), null);
  });
  await t('a confirmed payment keeps its currency on the plan, the payment and the invoice', async () => {
    await call(ada, 'POST', '/api/billing/checkout', { planId: 'personal_plus', interval: 'monthly' });
    const p = await lastPayment(ada.id);
    assert.equal(await settleByReference(String(p.reference)), 'settled');
    const s = (await loadSubscription(ada.id))!;
    assert.deepEqual([s.currency, s.priceMinor, s.provider], ['KES', agreed, 'flutterwave']);
    const pay = (await call(ada, 'GET', '/api/billing/payments')).json.payments[0];
    const inv = (await call(ada, 'GET', `/api/billing/invoices/${pay.invoiceId}`)).json.invoice;
    assert.deepEqual([pay.currency, inv.currency, inv.totalKobo], ['KES', 'KES', Number(p.total_kobo)]);
  });
  await t('a new price, a move abroad and a currency switched off leave the subscription alone', async () => {
    await put('/overrides', { currency: 'KES', planId: 'personal_plus', monthly: 99_900, yearly: 999_000, reason });
    await call(boss, 'POST', '/api/admin/billing/regional/publish', { reason });
    await put('/provider-currencies', { provider: 'flutterwave', currency: 'KES', enabled: false, reason });
    await setCountry(ada.id, 'NG');
    const o = (await call(ada, 'GET', '/api/billing/overview')).json;
    assert.deepEqual([o.market.currency, o.market.payCurrency, o.subscription.priceMinor, o.nextPayment.currency], ['NGN', 'KES', agreed, 'KES']);
    await sql`UPDATE subscriptions SET current_period_end = now() - interval '1 minute' WHERE user_id = ${ada.id}`;
    await runBillingCycle();
    const p = await lastPayment(ada.id);
    assert.deepEqual([p.purpose, p.currency, Number(p.price_kobo), p.status], ['renewal', 'KES', agreed, 'success']);
    assert.equal((await loadSubscription(ada.id))!.priceMinor, agreed);
  });
  await t('an upgrade stays in the same currency, credits unused time and never goes below the least charge', async () => {
    const q = await quote(ada, 'personal_unlimited');
    assert.equal(q.currency, 'KES');
    assert.ok(q.creditKobo > 0 && q.creditKobo <= agreed && q.subtotalKobo === q.priceKobo - q.creditKobo && q.subtotalKobo > 0);
    assert.equal((await quote(ada, 'personal_unlimited')).totalKobo, q.totalKobo, 'the same total a moment later');
  });
  await t('a currency with no decimals is charged in whole units', async () => {
    await sql`INSERT INTO provider_currencies (provider, currency, enabled) VALUES ('flutterwave', 'JPY', true) ON CONFLICT (provider, currency) DO UPDATE SET enabled = true`;
    forgetPrices();
    await setCountry(kofi.id, 'JP');
    const r = (await call(kofi, 'POST', '/api/billing/checkout', { planId: 'personal_plus', interval: 'yearly' })).json;
    const a = asked.get(r.reference)!;
    assert.equal(a.currency, 'JPY');
    assert.ok(a.amountKobo > 1_000 && a.amountKobo < 10_000, String(a.amountKobo));
    const tx = { id: 'chg_1', reference: 'chk-x', status: 'succeeded', amount: 2470, currency: 'JPY' };
    assert.equal(flutterwaveTx(tx).amountKobo, 2470);
    assert.equal(flutterwaveTx({ ...tx, amount: 1.49, currency: 'USD' }).amountKobo, 149);
  });
  await t('revenue is never added up across currencies', async () => {
    const r = (await call(boss, 'GET', '/api/admin/billing/overview')).json.revenue;
    const kes = r.otherCurrencies.find((x: any) => x.currency === 'KES');
    const [n] = await sql`SELECT COALESCE(sum(total_kobo - refunded_kobo), 0)::bigint AS n FROM payments WHERE currency = 'NGN' AND status IN ('success', 'partially_refunded', 'refunded')`;
    assert.equal(kes.mrr, agreed);
    assert.equal(r.grossAllKobo, Number(n.n));
  });

  await t('automatic updates: small moves wait, larger ones publish, jumps ask a person, a dead source keeps prices', async () => {
    const x = await loadPriceInputs();
    const old = new Map(computePrices(x).filter((p) => !p.country).map((p) => [`${p.currency}:${p.planId}`, { rate: parseRate(p.rate), baseMonthlyKobo: p.baseMonthlyKobo, baseYearlyKobo: p.baseYearlyKobo }]));
    assert.deepEqual(drift(old, x), { rate: 0, baseline: false });
    assert.equal(drift(old, { ...x, rates: new Map([...x.rates].map(([c, r]) => [c, (r * 110n) / 100n])) }).rate.toFixed(0), '10');
    assert.equal(drift(old, { ...x, plans: x.plans.map((p) => ({ ...p, monthlyKobo: p.monthlyKobo + 1 })) }).baseline, true);
    const count = async () => Number((await sql`SELECT count(*)::int AS n FROM price_versions`)[0].n);
    const n = await count();
    let calls = 0;
    const offline = (async () => (calls++, Promise.reject(new Error('offline')))) as unknown as typeof fetch;
    const soon = new Date();
    assert.deepEqual(await runPricing(soon, offline), []);
    assert.equal(calls, 0, 'rates fetched today are not fetched again');
    const published = (factor: string) => sql`UPDATE regional_prices SET rate = rate * ${factor}::numeric WHERE version_id = (SELECT max(id) FROM price_versions)`;
    await published('1.02');
    assert.deepEqual(await runPricing(soon, offline), [], 'a 2% move waits');
    await published('1.5');
    assert.deepEqual(await runPricing(soon, offline), ['waiting'], 'a jump needs a person');
    assert.equal(await count(), n);
    await published('0.72');
    assert.deepEqual(await runPricing(soon, offline), ['published']);
    assert.equal(await count(), n + 1);
    const nextWeek = new Date(Date.now() + 7 * 86_400_000);
    assert.deepEqual(await runPricing(nextWeek, offline), ['rates_failed']);
    assert.equal(await count(), n + 1);
    assert.ok(plus(await live('KE')).local.monthly > 0);
    const told = await sql`SELECT user_id FROM notifications WHERE dedupe_key = ${`rates_stale:${nextWeek.toISOString().slice(0, 10)}:${boss.id}`}`;
    assert.equal(told.length, 1, 'administrators are told');
  });
} finally {
  setBillingProvidersForTests({});
  await sql`DELETE FROM notifications WHERE dedupe_key LIKE ${`rates_stale:${new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10)}%`}`;
  await sql`DELETE FROM notifications WHERE dedupe_key LIKE 'prices_waiting:%' AND created_at >= ${startedAt}`;
  await sql`DELETE FROM payments WHERE user_id IN (${ada.id}, ${kofi.id})`.catch(() => undefined);
  await sql`DELETE FROM regional_overrides WHERE currency IN ('KES', 'EUR', 'JPY')`;
  await sql`DELETE FROM regional_rules WHERE currency IN ('KES', 'EUR', 'JPY')`;
  for (const o of saved.overrides) await sql`INSERT INTO regional_overrides SELECT * FROM jsonb_populate_record(NULL::regional_overrides, ${JSON.stringify(o)}::jsonb)`;
  for (const o of saved.rules) await sql`INSERT INTO regional_rules SELECT * FROM jsonb_populate_record(NULL::regional_rules, ${JSON.stringify(o)}::jsonb)`;
  await sql`DELETE FROM provider_currencies WHERE currency IN ('KES', 'JPY')`;
  for (const o of saved.allowed) await sql`INSERT INTO provider_currencies SELECT * FROM jsonb_populate_record(NULL::provider_currencies, ${JSON.stringify(o)}::jsonb)`;
  await sql`DELETE FROM price_versions WHERE id > ${versionBefore} AND published_by IN ('system', ${boss.id})`;
  await sql`DELETE FROM exchange_rate_runs WHERE id > ${runBefore} AND NOT ok`;
}
await finish();
