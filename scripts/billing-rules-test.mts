/**
 * Money rules (npm run test:billing-rules): one period is paid once, an old
 * checkout does not count, nobody is charged after leaving, and refunds follow
 * the payment company's record. Database in .env, simulated payment company.
 */
import 'dotenv/config';
import './lib/no-live-payments.mts';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { db } from '../src/server/db.ts';
import { flutterwave, flutterwaveTx } from '../src/server/billing/flutterwave.ts';
import { churn, last30Rows, revenueFigures } from '../src/server/billing/figures.ts';
import { paddleTx } from '../src/server/billing/paddle.ts';
import { paystack, txOut } from '../src/server/billing/paystack.ts';
import { setBillingProvidersForTests } from '../src/server/billing/providers.ts';
import type { BillingProvider, ProviderTransaction } from '../src/server/billing/types.ts';
import { cancelAtPeriodEnd, fillFees, loadSubscription, payOverdue, quote, runBillingCycle, settleByReference, startCheckout, syncRefunds } from '../src/server/billing/service.ts';

const sql = db();
const run = crypto.randomBytes(4).toString('hex');
const ORIGIN = 'http://localhost:3000';
let failed = 0;
async function t(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.error(`FAIL ${name}: ${(e as Error).message}`);
  }
}

/** What the payment company does, per person (their email), so cases can run at the same time. */
type Mode = { fee?: number | null; verify?: 'success' | 'pending' | 'error' | 'unknown'; charge?: 'success' | 'pending' | 'error'; card?: boolean; paidAt?: string };
const modes = new Map<string, Mode>();
const seen = new Map<string, { email: string; amount: number }>();
const charges: string[] = []; // emails
const given = new Map<string, number>(); // refunded, by reference
const answer = (reference: string, status: ProviderTransaction['status'], m: Mode): ProviderTransaction => ({
  reference, status, amountKobo: seen.get(reference)!.amount, currency: 'NGN', channel: m.card === false ? 'bank_transfer' : 'card', gatewayResponse: 'Approved',
  paidAtIso: m.paidAt ?? new Date().toISOString(), customerCode: 'CUS_test', feeKobo: m.fee,
  authorization: m.card === false ? null : { code: 'AUTH_x', reusable: true, brand: 'visa', last4: '4081', exp: '12/30' },
});
const fake: BillingProvider = {
  id: 'paystack', name: 'Paystack', configured: () => true, mode: () => 'test', verifyWebhook: () => true,
  async initialize({ reference, amountKobo, email }) {
    seen.set(reference, { email, amount: amountKobo });
    return { authorizationUrl: `https://checkout.example/${reference}` };
  },
  async verify(reference) {
    const s = seen.get(reference);
    const m = (s && modes.get(s.email)) ?? {};
    if (!s || m.verify === 'unknown') return null;
    if (m.verify === 'error') throw new Error('company away');
    return answer(reference, m.verify === 'pending' ? 'pending' : 'success', m);
  },
  async chargeAuthorization({ reference, amountKobo, email }) {
    charges.push(email);
    seen.set(reference, { email, amount: amountKobo });
    const m = modes.get(email) ?? {};
    if (m.charge === 'error') throw new Error('company away');
    return answer(reference, m.charge === 'pending' ? 'pending' : 'success', m);
  },
  refund: async () => ({ status: 'pending' }),
  refunded: async ({ reference }) => given.get(reference) ?? 0,
};
setBillingProvidersForTests({ paystack: fake });

const ids: string[] = [];
const subIds: string[] = [];
async function person(tag: string) {
  const id = `test_rules_${run}_${tag}`;
  const email = `rules-${run}-${tag}@example.com`;
  ids.push(id);
  await sql`INSERT INTO app_users (id, email, display_name, account_type, first_name, onboarding_completed_at) VALUES (${id}, ${email}, 'Rules Test', 'personal', 'Rules', now())`;
  return { id, email };
}
type P = Awaited<ReturnType<typeof person>>;
const last = async (p: P) => (await sql`SELECT * FROM payments WHERE user_id = ${p.id} ORDER BY created_at DESC LIMIT 1`)[0];
const pay = async (p: P, ref?: string) => settleByReference(ref ?? String((await last(p)).reference));
const open = async (p: P, plan = 'personal_plus') => {
  await startCheckout(p.id, plan, 'monthly', ORIGIN);
  return String((await last(p)).reference);
};
const subscribed = async (tag: string) => {
  const p = await person(tag);
  await open(p);
  assert.equal(await pay(p), 'settled');
  return p;
};
const plan = async (p: P) => String((await sql`SELECT effective_plan_id(${p.id}) AS id`)[0].id);
const invoices = async (p: P) => Number((await sql`SELECT count(*)::int AS n FROM invoices WHERE user_id = ${p.id}`)[0].n);
const overdue = async (p: P, ago = '1 minute') => {
  await sql`UPDATE subscriptions SET status = 'past_due', current_period_end = now() - ${ago}::interval, grace_until = now() + interval '5 days', renewal_attempt_at = now() WHERE user_id = ${p.id}`;
};
const heldNotice = async (p: P) => Number((await sql`SELECT count(*)::int AS n FROM notifications WHERE user_id = ${p.id} AND dedupe_key LIKE 'payment_held:%'`)[0].n);

try {
  await Promise.all([
    t('the revenue figures give the known answers for a fixed set of payments', async () => {
      const p = await person('figures');
      const currency = `Z${[0, 1].map(() => String.fromCharCode(65 + crypto.randomInt(26))).join('')}`; // nobody else pays in it
      const [d] = await sql`SELECT edge - interval '1 minute' AS before, edge + interval '1 minute' AS after, now() - interval '2 months' AS earlier, now() AS now,
          to_char(edge AT TIME ZONE 'Africa/Lagos', 'YYYY-MM') AS m_first, to_char((now() - interval '2 months') AT TIME ZONE 'Africa/Lagos', 'YYYY-MM') AS m_earlier, to_char(now() AT TIME ZONE 'Africa/Lagos', 'YYYY-MM') AS m_now
        FROM (SELECT (date_trunc('month', now() AT TIME ZONE 'Africa/Lagos') - interval '11 months') AT TIME ZONE 'Africa/Lagos' AS edge) e`;
      const add = async (paidAt: unknown, status = 'success') => {
        const id = `pay_${crypto.randomBytes(12).toString('hex')}`;
        await sql`INSERT INTO payments (id, user_id, reference, purpose, plan_id, billing_interval, price_kobo, subtotal_kobo, vat_rate, vat_kobo, total_kobo, currency, status, paid_at)
          VALUES (${id}, ${p.id}, ${`ref_${id}`}, 'new', 'personal_plus', 'monthly', 10000, 10000, 7.5, 750, 10750, ${currency}, ${status}, ${paidAt})`;
        return id;
      };
      const back = (id: string, n: number) => sql`UPDATE payments SET refunded_kobo = ${n}, status = CASE WHEN ${n}::int = 0 THEN 'success' WHEN ${n}::int = total_kobo THEN 'refunded' ELSE 'partially_refunded' END WHERE id = ${id}`;
      await add(d.before); // the month before the 12 shown
      await add(d.after); // the first minute of the first month shown
      const earlier = await add(d.earlier);
      const undone = await add(d.now);
      await add(d.now);
      await add(null, 'failed');
      await back(earlier, 5375); // half, now, for a payment of two months ago
      await back(undone, 10750);
      await back(undone, 0); // the refund failed after all
      const r = (await revenueFigures()).find((x) => x.currency === currency)!;
      assert.deepEqual(r, {
        currency, gross: 48375, vat: 3375, net: 45000, refunded: 5375, fees: 0, feesUnknown: 5, month: 16125, last30: 16125, paid30d: 2, failed30d: 1, abandoned30d: 0,
        byMonth: [{ month: d.m_first, gross: 10750, payments: 1 }, { month: d.m_earlier, gross: 10750, payments: 1 }, { month: d.m_now, gross: 16125, payments: 2 }],
      });
    }),
    t('the last 30 days are split by kind, audience and company, with refunds on their own day', async () => {
      const p = await person('split');
      const currency = `Y${[0, 1].map(() => String.fromCharCode(65 + crypto.randomInt(26))).join('')}`;
      const add = async (purpose: string, plan: string, daysAgo: number, total = 10750) => {
        const id = `pay_${crypto.randomBytes(12).toString('hex')}`;
        await sql`INSERT INTO payments (id, user_id, reference, purpose, plan_id, billing_interval, price_kobo, subtotal_kobo, vat_rate, vat_kobo, total_kobo, currency, status, paid_at)
          VALUES (${id}, ${p.id}, ${`ref_${id}`}, ${purpose}, ${plan}, 'monthly', ${total}, ${total}, 0, 0, ${total}, ${currency}, 'success', now() - make_interval(days => ${daysAgo}))`;
        return id;
      };
      await Promise.all([add('new', 'personal_plus', 1), add('renewal', 'personal_plus', 2), add('renewal', 'personal_plus', 3), add('renewal', 'personal_plus', 31)]);
      const old = await add('new', 'personal_plus', 45); // paid before the period, refunded in it
      await sql`UPDATE payments SET refunded_kobo = 750, status = 'partially_refunded' WHERE id = ${old}`;
      assert.deepEqual((await last30Rows()).filter((r) => r.currency === currency), [
        { currency, purpose: 'new', audience: 'personal', provider: 'paystack', received: 10750, refunded: 750, fees: 0, feesUnknown: 1, payments: 1 },
        { currency, purpose: 'renewal', audience: 'personal', provider: 'paystack', received: 21500, refunded: 0, fees: 0, feesUnknown: 2, payments: 2 },
      ]);
    }),
    t('each company names its fee in its own way', async () => {
      assert.equal(txOut({ reference: 'r', status: 'success', amount: 215000, currency: 'NGN', fees: 3225 }).feeKobo, 3225);
      assert.equal(txOut({ reference: 'r', status: 'success', amount: 215000, currency: 'NGN' }).feeKobo, null);
      const fw = { id: 'chg_1', reference: 'chk-a', status: 'succeeded', amount: 2150, currency: 'NGN' };
      assert.equal(flutterwaveTx({ ...fw, fees: [{ type: 'app', amount: 30.1 }, { type: 'vat', amount: 2.26 }] }).feeKobo, 3236);
      assert.equal(flutterwaveTx(fw).feeKobo, null);
      const pd = (fee: string | null) => paddleTx({ id: 'txn_1', status: 'completed', origin: 'api', currency_code: 'USD', details: { totals: { total: '1200', tax: '200', fee } } }, 'r').feeKobo;
      assert.deepEqual([pd('110'), pd(null)], [110, null]);
    }),
    t('the fee is saved with the payment, asked for later when missing, and never guessed', async () => {
      const [now, later, wrong] = await Promise.all(['fee_now', 'fee_later', 'fee_wrong'].map(person));
      modes.set(now!.email, { fee: 3225 });
      modes.set(wrong!.email, { fee: 99_999_999 }); // more than was paid
      await Promise.all([now!, later!, wrong!].map(async (p) => {
        await open(p);
        assert.equal(await pay(p), 'settled');
      }));
      const fee = async (p: P) => (await last(p)).fee_kobo;
      assert.deepEqual([Number(await fee(now!)), await fee(later!), await fee(wrong!)], [3225, null, null]);
      const mine = [now!.id, later!.id, wrong!.id];
      modes.set(later!.email, { fee: 0 });
      assert.equal(await fillFees(mine), 0, 'asked a moment ago');
      await sql`UPDATE payments SET fee_checked_at = now() - interval '2 days' WHERE user_id = ANY(${mine}::text[])`;
      assert.equal(await fillFees(mine), 1);
      assert.deepEqual([Number(await fee(later!)), await fee(wrong!)], [0, null]);
      await assert.rejects(sql`UPDATE payments SET fee_kobo = 1 WHERE user_id = ${now!.id}`, /cannot be changed/);
    }),
    t('an invoice keeps the billing details of its day, and neither it nor the payment can be rewritten', async () => {
      const p = await person('details');
      const details = (name: string, address: string, tax: string) => sql`INSERT INTO billing_details (user_id, name, address, tax_id) VALUES (${p.id}, ${name}, ${address}, ${tax})
        ON CONFLICT (user_id) DO UPDATE SET name = EXCLUDED.name, address = EXCLUDED.address, tax_id = EXCLUDED.tax_id`;
      await details('Ade Books Ltd', '1 Taiwo Road', 'TIN-1');
      await open(p);
      await pay(p);
      await details('Somebody Else', '', '');
      const [i] = await sql`SELECT * FROM invoices WHERE user_id = ${p.id}`;
      assert.deepEqual([i.bill_to_name, i.bill_to_address, i.bill_to_tax_id, i.bill_to_email], ['Ade Books Ltd', '1 Taiwo Road', 'TIN-1', p.email]);
      await assert.rejects(sql`UPDATE invoices SET bill_to_name = 'Other' WHERE id = ${i.id}`, /cannot be changed/);
      await assert.rejects(sql`UPDATE payments SET total_kobo = total_kobo + 1, subtotal_kobo = subtotal_kobo + 1 WHERE user_id = ${p.id}`, /cannot be changed/);
      await sql`UPDATE payments SET refunded_kobo = 100, status = 'partially_refunded' WHERE user_id = ${p.id}`; // a refund still can
    }),
    t('churn counts who left, not who came back or only just joined', async () => {
      const [stays, leaves, returns, goes, joins] = await Promise.all(['stays', 'leaves', 'returns', 'goes', 'joins'].map((x) => subscribed(`churn_${x}`)));
      const sub = async (p: P) => String((await sql`SELECT id FROM subscriptions WHERE user_id = ${p.id}`)[0].id);
      const all = await Promise.all([stays, leaves, returns, goes, joins].map((p) => sub(p!)));
      subIds.push(...all);
      await sql`UPDATE subscription_changes SET created_at = now() - interval '40 days' WHERE subscription_id = ANY(${all.slice(0, 4)}::text[])`;
      const set = (p: P, status: string) => sql`UPDATE subscriptions SET status = ${status} WHERE user_id = ${p.id}`;
      await Promise.all([set(leaves!, 'expired'), set(returns!, 'expired'), set(joins!, 'cancelled'), sql`DELETE FROM subscriptions WHERE user_id = ${goes!.id}`]);
      await set(returns!, 'active');
      assert.deepEqual(await churn(30, all), { from: 4, lost: 2, percent: 50 });
      assert.deepEqual(await churn(30, [all[4]!]), { from: 0, lost: 0, percent: null });
    }),
    t('one renewal paid by hand and by card at the same moment counts once', async () => {
      const p = await subscribed('twice');
      await overdue(p);
      const refs: string[] = [];
      for (let i = 0; i < 2; i++) {
        await payOverdue(p.id, ORIGIN);
        refs.push(String((await last(p)).reference));
      }
      const got = await Promise.all(refs.map((r) => settleByReference(r)));
      assert.deepEqual([...got].sort(), ['held', 'settled']);
      const days = ((await loadSubscription(p.id))!.periodEnd.getTime() - Date.now()) / 86_400_000;
      assert.ok(days > 26 && days < 32, `one month, not two: ${days}`);
      assert.equal(await invoices(p), 2, 'the first month and one renewal');
      assert.equal(await heldNotice(p), 1);
      assert.equal(await settleByReference(refs[got.indexOf('held')]), 'held', 'asked again: still not "paid"');
      const [h] = await sql`SELECT status, failure_reason, period_end FROM payments WHERE reference = ${refs[got.indexOf('held')]}`;
      assert.deepEqual([h.status, h.period_end], ['success', null], 'kept as received, so staff can refund it');
      assert.match(String(h.failure_reason), /already paid/);
    }),
    t('two new checkouts, both paid: one plan', async () => {
      const p = await person('tabs');
      const refs = [await open(p), await open(p, 'personal_unlimited')];
      assert.deepEqual((await Promise.all(refs.map((r) => settleByReference(r)))).sort(), ['held', 'settled']);
      assert.equal(await invoices(p), 1);
    }),
    t('a checkout paid more than a day later is held; paid in time but reported late is not', async () => {
      const [a, b] = [await person('old'), await person('slow')];
      const [ra, rb] = [await open(a), await open(b)];
      await sql`UPDATE payments SET created_at = now() - interval '3 days' WHERE reference IN (${ra}, ${rb})`;
      modes.set(b.email, { paidAt: new Date(Date.now() - 71 * 3_600_000).toISOString() });
      assert.deepEqual([await settleByReference(ra), await settleByReference(rb)], ['held', 'settled']);
      assert.deepEqual([await plan(a), await plan(b)], ['free', 'personal_plus']);
    }),
    t('an upgrade whose credit was already used is held', async () => {
      const p = await subscribed('credit');
      const refs = [await open(p, 'personal_unlimited'), await open(p, 'personal_unlimited')];
      assert.equal(await settleByReference(refs[1]), 'settled');
      const before = (await loadSubscription(p.id))!.periodEnd.toISOString();
      assert.equal(await settleByReference(refs[0]), 'held');
      assert.equal((await loadSubscription(p.id))!.periodEnd.toISOString(), before);
    }),
    t('an old checkout does not bring back a suspended plan, a suspended account or a deleted one', async () => {
      const a = await person('subsusp');
      const ra = await open(a);
      const rb = await open(a);
      assert.equal(await settleByReference(ra), 'settled');
      await sql`UPDATE subscriptions SET status = 'suspended' WHERE user_id = ${a.id}`;
      assert.equal(await settleByReference(rb), 'held');
      assert.equal((await loadSubscription(a.id))?.status, 'suspended');
      const b = await person('gone');
      const rc = await open(b);
      await sql`UPDATE app_users SET status = 'suspended', suspended_reason = 'Deleted by its owner' WHERE id = ${b.id}`;
      assert.equal(await settleByReference(rc), 'held');
      assert.equal(await loadSubscription(b.id), null);
    }),
    t('a late renewal does not bring back a cancelled plan', async () => {
      const p = await subscribed('late');
      await overdue(p);
      await payOverdue(p.id, ORIGIN);
      await sql`UPDATE subscriptions SET status = 'cancelled', ended_at = now() WHERE user_id = ${p.id}`;
      assert.equal(await pay(p), 'held');
      assert.equal((await loadSubscription(p.id))?.status, 'cancelled');
    }),
    t('cancelled while the renewal is on its way: the paid month stays, and it still ends', async () => {
      const p = await subscribed('cancel');
      await overdue(p);
      await payOverdue(p.id, ORIGIN);
      await cancelAtPeriodEnd(p.id);
      assert.equal(await pay(p), 'settled');
      const s = await loadSubscription(p.id);
      assert.deepEqual([s?.status, s?.cancelAtPeriodEnd], ['active', true]);
    }),
    t('no credit for money that went back', async () => {
      const p = await subscribed('back');
      const credit = async () => {
        const q = await quote(p.id, 'personal_unlimited', 'monthly');
        return q.kind === 'upgrade' ? q.creditKobo : -1;
      };
      assert.ok((await credit()) > 190_000);
      const ref = String((await last(p)).reference);
      given.set(ref, 107_500);
      assert.equal(await syncRefunds(ref, 'paystack'), 'refund_recorded');
      const told = async () => (await sql`SELECT body FROM notifications WHERE user_id = ${p.id} AND dedupe_key LIKE 'account_news:refunded:%'`).map((n) => String(n.body));
      assert.equal((await told()).length, 1);
      assert.ok((await told())[0]!.includes(ref), 'the customer is told which payment');
      await syncRefunds(ref, 'paystack');
      assert.equal((await told()).length, 1, 'hearing it again is not news');
      assert.equal((await last(p)).status, 'partially_refunded');
      assert.ok(Math.abs((await credit()) - 100_000) < 1_000, `half: ${await credit()}`);
      given.set(ref, 215_000);
      await syncRefunds(ref, 'paystack');
      assert.deepEqual([(await last(p)).status, await credit()], ['refunded', 0]);
      given.set(ref, 0);
      assert.equal(await syncRefunds(ref, 'paystack'), 'refund_undone');
      assert.deepEqual([(await last(p)).status, Number((await last(p)).refunded_kobo)], ['success', 0], 'a refund that failed is taken off again');
    }),
    t('paid by bank after a card: the old card is let go and never charged', async () => {
      const p = await subscribed('bank');
      assert.equal((await loadSubscription(p.id))?.hasCard, true);
      await overdue(p);
      modes.set(p.email, { card: false });
      await payOverdue(p.id, ORIGIN);
      assert.equal(await pay(p), 'settled');
      const s = await loadSubscription(p.id);
      assert.deepEqual([s?.hasCard, s?.cardLast4], [false, null]);
    }),
  ]);

  // These run the billing job, one after another.
  await t('paying by hand waits for our own charge that has no answer yet', async () => {
    const p = await subscribed('wait');
    modes.set(p.email, { charge: 'pending', verify: 'pending' });
    await sql`UPDATE subscriptions SET current_period_end = now() - interval '1 minute' WHERE user_id = ${p.id}`;
    await runBillingCycle();
    assert.equal((await last(p)).initiated_by, 'system');
    await sql`UPDATE subscriptions SET status = 'past_due', grace_until = now() + interval '5 days' WHERE user_id = ${p.id}`;
    await assert.rejects(payOverdue(p.id, ORIGIN), /still waiting/);
    modes.set(p.email, {});
    await assert.rejects(payOverdue(p.id, ORIGIN), /just been paid/);
    assert.equal((await loadSubscription(p.id))?.status, 'active');
  });
  await t('a suspended account is not charged, and its plan ends', async () => {
    const p = await subscribed('nocharge');
    await sql`UPDATE app_users SET status = 'suspended' WHERE id = ${p.id}`;
    await sql`UPDATE subscriptions SET current_period_end = now() - interval '1 minute' WHERE user_id = ${p.id}`;
    await runBillingCycle();
    assert.equal(charges.filter((e) => e === p.email).length, 0);
    assert.equal((await loadSubscription(p.id))?.status, 'expired');
  });
  await t('a renewal nobody answers starts the days of grace, then ends', async () => {
    const p = await subscribed('silent');
    modes.set(p.email, { charge: 'error', verify: 'error' });
    await sql`UPDATE subscriptions SET current_period_end = now() - interval '1 minute' WHERE user_id = ${p.id}`;
    await runBillingCycle();
    assert.equal((await loadSubscription(p.id))?.status, 'active', 'not on the first day');
    await sql`UPDATE subscriptions SET current_period_end = now() - interval '24 hours', renewal_attempt_at = NULL WHERE user_id = ${p.id}`;
    await sql`UPDATE payments SET period_start = (SELECT date_trunc('milliseconds', current_period_end) FROM subscriptions WHERE user_id = ${p.id}) WHERE user_id = ${p.id} AND status = 'pending'`;
    await runBillingCycle();
    assert.equal((await loadSubscription(p.id))?.status, 'past_due');
    await sql`UPDATE subscriptions SET grace_until = now() - interval '1 minute' WHERE user_id = ${p.id}`;
    await runBillingCycle();
    assert.equal((await loadSubscription(p.id))?.status, 'expired');
  });
  await t('a bank payment confirmed after hours still counts; one the company never saw is closed', async () => {
    const [a, b] = [await person('hours'), await person('never')];
    const [ra] = [await open(a), await open(b)];
    modes.set(a.email, { verify: 'pending' });
    modes.set(b.email, { verify: 'unknown' });
    const age = () => sql`UPDATE payments SET created_at = now() - interval '5 hours', updated_at = now() - interval '2 hours' WHERE user_id IN (${a.id}, ${b.id})`;
    await age();
    await runBillingCycle();
    assert.deepEqual([(await last(a)).status, (await last(b)).status], ['pending', 'abandoned']);
    modes.set(a.email, {});
    await runBillingCycle();
    assert.equal((await last(a)).status, 'pending', 'asked at most once an hour');
    await age();
    await runBillingCycle();
    assert.equal((await sql`SELECT status FROM payments WHERE reference = ${ra}`)[0].status, 'success');
    assert.equal(await plan(a), 'personal_plus');
  });

  await t('refund lists of the real adapters: only this payment, failed ones left out', async () => {
    const real = globalThis.fetch;
    const env = { ...process.env };
    Object.assign(process.env, { PAYSTACK_TEST_SECRET_KEY: 'sk_test_x', FLUTTERWAVE_PUBLIC_KEY: 'id', FLUTTERWAVE_SECRET_KEY: 'secret', FLUTTERWAVE_ENVIRONMENT: 'sandbox' });
    const json = (x: unknown) => new Response(JSON.stringify(x), { headers: { 'content-type': 'application/json' } });
    globalThis.fetch = (async (u: string | URL | Request) => {
      const url = new URL(String(u instanceof Request ? u.url : u));
      if (url.host === 'api.paystack.co') {
        assert.equal(url.pathname, '/refund');
        const mine = { transaction_reference: 'chk_a_b', amount: 1000, status: 'processed' };
        return json({ status: true, data: url.searchParams.get('page') === '1'
          ? [mine, { ...mine, amount: 500, status: 'pending' }, { ...mine, amount: 9, status: 'failed' }, ...Array(97).fill({ ...mine, transaction_reference: 'other' })]
          : [{ ...mine, amount: 1 }] });
      }
      if (url.pathname.endsWith('/token')) return json({ access_token: 'tok', expires_in: 600 });
      if (url.pathname === '/charges') return json({ status: 'success', data: [{ id: 'chg_1', reference: 'chk-a-b', status: 'succeeded', amount: 50, currency: 'NGN' }] });
      if (url.pathname === '/charges/chg_1') return json({ status: 'success', data: { id: 'chg_1', reference: 'chk-a-b' } });
      if (url.pathname === '/refunds') {
        const now = new Date().toISOString();
        return json({ status: 'success', data: [{ charge_id: 'chg_1', amount_refunded: 10.5, status: 'succeeded', created_datetime: now }, { charge_id: 'chg_1', amount_refunded: 2, status: 'failed', created_datetime: now }, { charge_id: 'chg_2', amount_refunded: 7, status: 'new', created_datetime: '2020-01-01T00:00:00Z' }] });
      }
      throw new Error(`unexpected call: ${url}`);
    }) as typeof fetch;
    try {
      const p = { reference: 'chk_a_b', providerRef: null, sinceIso: '2026-12-01T00:00:00Z' };
      assert.equal(await paystack.refunded!(p), 1501);
      assert.equal(await flutterwave.refunded!(p), 1050);
      assert.deepEqual(await flutterwave.recentlyRefunded!(new Date(Date.now() - 86_400_000).toISOString()), ['chk_a_b']);
    } finally {
      globalThis.fetch = real;
      for (const k of ['PAYSTACK_TEST_SECRET_KEY', 'FLUTTERWAVE_PUBLIC_KEY', 'FLUTTERWAVE_SECRET_KEY', 'FLUTTERWAVE_ENVIRONMENT']) {
        if (env[k] === undefined) delete process.env[k];
        else process.env[k] = env[k];
      }
    }
  });
} finally {
  setBillingProvidersForTests({});
  await sql`DELETE FROM notifications WHERE dedupe_key IN (SELECT 'payment_held:' || id FROM payments WHERE user_id = ANY(${ids}::text[])) OR dedupe_key LIKE ANY(SELECT 'payment_held:' || id || ':%' FROM payments WHERE user_id = ANY(${ids}::text[]))`;
  await sql`DELETE FROM app_users WHERE id = ANY(${ids}::text[])`;
  await sql`DELETE FROM subscription_changes WHERE subscription_id = ANY(${subIds}::text[])`;
}
console.log(failed ? `\n${failed} test(s) failed` : '\nall money rules hold');
process.exit(failed ? 1 : 0);
