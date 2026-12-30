/**
 * Billing tests.
 *
 *  1. Pure arithmetic: periods, VAT, unused-time credit.
 *  2. Webhook signatures (HMAC-SHA512 with the secret key).
 *  3. The real billing service against the database (DATABASE_URL in .env)
 *     with a fake payment provider: new subscription, duplicate settlement,
 *     amount mismatch, upgrade credit, scheduled downgrade, cancel, renewal
 *     success and decline, grace expiry, and the plan each step grants.
 *  4. Live Paystack TEST API: initialise a transaction and verify an unknown
 *     reference (needs PAYSTACK_TEST_SECRET_KEY, skipped otherwise).
 *
 * Test accounts are created with ids starting "test_billing_" and deleted at
 * the end (subscriptions, payments and invoices cascade).
 * Run: npm run test:billing
 */
import 'dotenv/config';
import './lib/no-live-payments.mts';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { db } from '../src/server/db.ts';
import { paystack } from '../src/server/billing/paystack.ts';
import { setBillingProvidersForTests } from '../src/server/billing/providers.ts';
import type { BillingProvider, ProviderTransaction } from '../src/server/billing/types.ts';
import {
  addInterval,
  loadSubscription,
  quote,
  runBillingCycle,
  settleByReference,
  startCheckout,
  unusedCredit,
  vatOf,
  cancelAtPeriodEnd,
  resume,
} from '../src/server/billing/service.ts';
import { invalidateSettingsCache } from '../src/server/settings.ts';

let failed = 0;
async function t(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.error(`FAIL ${name}: ${(e as Error).message}`);
  }
}

/* ───────────────────────────── 1. Arithmetic ───────────────────────────── */

await t('monthly period: same day next month', () => {
  assert.equal(addInterval(new Date('2026-12-06T10:00:00Z'), 'monthly').toISOString(), '2027-01-06T10:00:00.000Z');
});
await t('monthly period: 31 Jan clamps to 28 Feb', () => {
  assert.equal(addInterval(new Date('2027-01-31T09:00:00Z'), 'monthly').toISOString(), '2027-02-28T09:00:00.000Z');
});
await t('yearly period: 29 Feb clamps to 28 Feb', () => {
  assert.equal(addInterval(new Date('2028-02-29T00:00:00Z'), 'yearly').toISOString(), '2029-02-28T00:00:00.000Z');
});
await t('VAT 7.5% on ₦2,000 is ₦150', () => assert.equal(vatOf(200_000, 7.5), 15_000));
await t('VAT 7.5% on ₦5,070 rounds to the kobo', () => assert.equal(vatOf(507_000, 7.5), 38_025));
await t('credit: half the period left = half the price', () => {
  assert.equal(unusedCredit(200_000, new Date('2027-01-01T00:00:00Z'), new Date('2027-01-31T00:00:00Z'), new Date('2027-01-16T00:00:00Z')), 100_000);
});
await t('credit: period over = 0', () => {
  assert.equal(unusedCredit(200_000, new Date('2027-01-01T00:00:00Z'), new Date('2027-01-31T00:00:00Z'), new Date('2027-02-02T00:00:00Z')), 0);
});

/* ────────────────────────── 2. Webhook signatures ──────────────────────── */

const realKey = process.env.PAYSTACK_SECRET_KEY || process.env.PAYSTACK_TEST_SECRET_KEY;
await t('webhook: valid signature accepted, tampered body and bad signatures refused', () => {
  if (!realKey) return console.log('     (skipped: no Paystack key)');
  const body = JSON.stringify({ event: 'charge.success', data: { reference: 'chk_x' } });
  const sig = crypto.createHmac('sha512', realKey).update(body).digest('hex');
  assert.equal(paystack.verifyWebhook(body, sig), true);
  assert.equal(paystack.verifyWebhook(body + ' ', sig), false);
  assert.equal(paystack.verifyWebhook(body, sig.replace(/^./, sig[0] === 'a' ? 'b' : 'a')), false);
  assert.equal(paystack.verifyWebhook(body, undefined), false);
  assert.equal(paystack.verifyWebhook(body, 'abc'), false);
});

/* ─────────────────────── 3. Service with a fake provider ───────────────── */

const sql = db();
invalidateSettingsCache();

type Behaviour = { verify: 'success' | 'failed' | 'wrong_amount'; charge: 'success' | 'failed' };
const behaviour: Behaviour = { verify: 'success', charge: 'success' };
const amounts = new Map<string, number>(); // reference -> amount the provider "received"
const charged: string[] = [];

const fake: BillingProvider = {
  id: 'paystack',
  name: 'Paystack',
  configured: () => true,
  mode: () => 'test',
  async initialize({ reference, amountKobo }) {
    amounts.set(reference, amountKobo);
    return { authorizationUrl: `https://checkout.example/${reference}` };
  },
  async verify(reference): Promise<ProviderTransaction | null> {
    if (!amounts.has(reference)) return null;
    const amount = amounts.get(reference)!;
    return {
      reference,
      status: behaviour.verify === 'failed' ? 'failed' : 'success',
      amountKobo: behaviour.verify === 'wrong_amount' ? amount - 100 : amount,
      currency: 'NGN',
      channel: 'card',
      gatewayResponse: behaviour.verify === 'failed' ? 'Declined' : 'Approved',
      paidAtIso: new Date().toISOString(),
      customerCode: 'CUS_test',
      authorization: { code: 'AUTH_test_123', reusable: true, brand: 'visa', last4: '4081', exp: '12/30' },
    };
  },
  async chargeAuthorization({ reference, amountKobo }) {
    charged.push(reference);
    amounts.set(reference, amountKobo);
    const ok = behaviour.charge === 'success';
    return {
      reference,
      status: ok ? 'success' : 'failed',
      amountKobo,
      currency: 'NGN',
      channel: 'card',
      gatewayResponse: ok ? 'Approved' : 'Insufficient Funds',
      paidAtIso: ok ? new Date().toISOString() : null,
      customerCode: 'CUS_test',
      authorization: ok ? { code: 'AUTH_test_123', reusable: true, brand: 'visa', last4: '4081', exp: '12/30' } : null,
    };
  },
  async refund() {
    return { status: 'pending' };
  },
  verifyWebhook: () => true,
};
setBillingProvidersForTests({ paystack: fake });

const tag = crypto.randomBytes(4).toString('hex');
const personal = `test_billing_${tag}_p`;
const developer = `test_billing_${tag}_d`;
const business = `test_billing_${tag}_b`;
const email = 'delivered@resend.dev'; // Resend's test inbox: receipts go nowhere real

async function makeUser(id: string, accountType: string) {
  await sql`
    INSERT INTO app_users (id, email, display_name, account_type, first_name, onboarding_completed_at)
    VALUES (${id}, ${email}, ${'Billing Test'}, ${accountType}, ${'Billing'}, now())`;
}
async function planOf(uid: string): Promise<string> {
  const [r] = await sql`SELECT effective_plan_id(${uid}) AS id`;
  return String(r.id);
}
async function lastPayment(uid: string) {
  const [r] = await sql`SELECT * FROM payments WHERE user_id = ${uid} ORDER BY created_at DESC LIMIT 1`;
  return r;
}
const ORIGIN = 'http://localhost:3000';

try {
  await makeUser(personal, 'personal');
  await makeUser(developer, 'developer');
  await makeUser(business, 'business');

  await t('free plan per audience', async () => {
    assert.equal(await planOf(personal), 'free');
    assert.equal(await planOf(developer), 'developer_free');
    assert.equal(await planOf(business), 'business_free');
  });

  await t('audience is enforced: a personal account cannot buy a developer plan', async () => {
    await assert.rejects(quote(personal, 'developer_plus', 'monthly'), /developer accounts/);
  });

  await t('new monthly subscription: price + 7.5% VAT, nothing granted before payment', async () => {
    const q = await quote(personal, 'personal_plus', 'monthly');
    assert.equal(q.kind, 'new');
    if (q.kind !== 'new') return;
    assert.equal(q.subtotalKobo, 200_000);
    assert.equal(q.vatKobo, 15_000);
    assert.equal(q.totalKobo, 215_000);
    const r = await startCheckout(personal, 'personal_plus', 'monthly', ORIGIN);
    assert.equal(r.action, 'redirect');
    assert.equal(await planOf(personal), 'free', 'plan must not change before payment is confirmed');
  });

  await t('failed payment grants nothing', async () => {
    behaviour.verify = 'failed';
    const p = await lastPayment(personal);
    assert.equal(await settleByReference(String(p.reference)), 'failed');
    assert.equal(await planOf(personal), 'free');
    behaviour.verify = 'success';
  });

  await t('amount mismatch is refused and flagged', async () => {
    await startCheckout(personal, 'personal_plus', 'monthly', ORIGIN);
    const p = await lastPayment(personal);
    behaviour.verify = 'wrong_amount';
    assert.equal(await settleByReference(String(p.reference)), 'mismatch');
    assert.equal(await planOf(personal), 'free');
    behaviour.verify = 'success';
  });

  await t('successful payment activates the plan, issues one invoice, saves the card', async () => {
    await startCheckout(personal, 'personal_plus', 'monthly', ORIGIN);
    const p = await lastPayment(personal);
    assert.equal(await settleByReference(String(p.reference)), 'settled');
    assert.equal(await planOf(personal), 'personal_plus');
    const sub = await loadSubscription(personal);
    assert.equal(sub?.status, 'active');
    assert.equal(sub?.cardLast4, '4081');
    const inv = await sql`SELECT number, total_kobo FROM invoices WHERE payment_id = ${p.id}`;
    assert.equal(inv.length, 1);
    assert.equal(Number(inv[0].total_kobo), 215_000);
    assert.match(String(inv[0].number), /^CHK-\d{4}-\d+$/);
  });

  await t('duplicate callback/webhook settles nothing twice', async () => {
    const p = await lastPayment(personal);
    const [a, b] = await Promise.all([settleByReference(String(p.reference)), settleByReference(String(p.reference))]);
    assert.deepEqual([a, b], ['already_settled', 'already_settled']);
    const inv = await sql`SELECT count(*)::int AS n FROM invoices WHERE user_id = ${personal}`;
    assert.equal(inv[0].n, 1);
  });

  await t('same plan again is refused', async () => {
    await assert.rejects(quote(personal, 'personal_plus', 'monthly'), /already on this plan/);
  });

  await t('upgrade: charged the new price less unused time', async () => {
    // Pretend half the month has passed.
    await sql`UPDATE subscriptions SET current_period_start = now() - interval '15 days', current_period_end = now() + interval '15 days' WHERE user_id = ${personal}`;
    await sql`UPDATE payments SET period_end = (SELECT current_period_end FROM subscriptions WHERE user_id = ${personal}) WHERE user_id = ${personal} AND status = 'success'`;
    const q = await quote(personal, 'personal_unlimited', 'monthly');
    assert.equal(q.kind, 'upgrade');
    if (q.kind !== 'upgrade') return;
    // Counted in whole hours: up to 278 kobo more, late in the hour.
    assert.ok(Math.abs(q.creditKobo - 100_000) < 300, `credit ≈ ₦1,000, got ${q.creditKobo}`);
    assert.equal(q.subtotalKobo, 500_000 - q.creditKobo);
    assert.equal(q.totalKobo, q.subtotalKobo + vatOf(q.subtotalKobo, 7.5));
    await startCheckout(personal, 'personal_unlimited', 'monthly', ORIGIN);
    assert.equal(await settleByReference(String((await lastPayment(personal)).reference)), 'settled');
    assert.equal(await planOf(personal), 'personal_unlimited');
  });

  await t('downgrade is scheduled for the renewal, no payment taken', async () => {
    const before = await sql`SELECT count(*)::int AS n FROM payments WHERE user_id = ${personal}`;
    const r = await startCheckout(personal, 'personal_plus', 'monthly', ORIGIN);
    assert.equal(r.action, 'scheduled');
    const after = await sql`SELECT count(*)::int AS n FROM payments WHERE user_id = ${personal}`;
    assert.equal(after[0].n, before[0].n);
    assert.equal(await planOf(personal), 'personal_unlimited', 'keeps the paid plan until renewal');
    assert.equal((await loadSubscription(personal))?.pendingPlanId, 'personal_plus');
  });

  await t('renewal charges the saved card at the scheduled plan and moves the period on', async () => {
    await sql`UPDATE subscriptions SET current_period_end = now() - interval '1 minute' WHERE user_id = ${personal}`;
    behaviour.charge = 'success';
    const before = charged.length;
    await runBillingCycle();
    assert.equal(charged.length, before + 1, 'exactly one charge');
    const sub = await loadSubscription(personal);
    assert.equal(sub?.status, 'active');
    assert.equal(sub?.planId, 'personal_plus');
    assert.equal(sub?.pendingPlanId, null);
    assert.ok(sub!.periodEnd.getTime() > Date.now() + 20 * 86_400_000);
    const p = await lastPayment(personal);
    assert.equal(p.purpose, 'renewal');
    assert.equal(Number(p.total_kobo), 215_000);
  });

  await t('a second cycle run does not charge again', async () => {
    const before = charged.length;
    await runBillingCycle();
    assert.equal(charged.length, before);
  });

  await t('declined renewal: past due with grace, plan kept, then expires to free', async () => {
    await sql`UPDATE subscriptions SET current_period_end = now() - interval '1 minute', renewal_attempt_at = NULL WHERE user_id = ${personal}`;
    behaviour.charge = 'failed';
    await runBillingCycle();
    let sub = await loadSubscription(personal);
    assert.equal(sub?.status, 'past_due');
    assert.ok(sub?.graceUntil && sub.graceUntil.getTime() > Date.now());
    assert.equal(await planOf(personal), 'personal_plus', 'plan kept during grace');
    await assert.rejects(quote(personal, 'personal_unlimited', 'monthly'), /Pay it first/);
    await sql`UPDATE subscriptions SET grace_until = now() - interval '1 minute' WHERE user_id = ${personal}`;
    await runBillingCycle();
    sub = await loadSubscription(personal);
    assert.equal(sub?.status, 'expired');
    assert.equal(await planOf(personal), 'free');
    const hist = await sql`SELECT count(*)::int AS n FROM payments WHERE user_id = ${personal} AND status = 'success'`;
    assert.ok(hist[0].n >= 3, 'payment history kept');
  });

  await t('developer yearly: ₦5,070 × 12 × 0.9 + VAT', async () => {
    const q = await quote(developer, 'developer_plus', 'yearly');
    if (q.kind !== 'new') throw new Error(`expected new, got ${q.kind}`);
    assert.equal(q.subtotalKobo, 5_475_600);
    assert.equal(q.vatKobo, 410_670);
    assert.equal(q.totalKobo, 5_886_270);
  });

  await t('two settlements racing on a fresh payment: exactly one applies', async () => {
    await startCheckout(developer, 'developer_plus', 'monthly', ORIGIN);
    const ref = String((await lastPayment(developer)).reference);
    const outcomes = await Promise.all([settleByReference(ref), settleByReference(ref), settleByReference(ref)]);
    assert.equal(outcomes.filter((o) => o === 'settled').length, 1, `outcomes: ${outcomes.join(', ')}`);
    const inv = await sql`SELECT count(*)::int AS n FROM invoices WHERE user_id = ${developer}`;
    assert.equal(inv[0].n, 1);
    assert.equal(await planOf(developer), 'developer_plus');
  });

  await t('renewal notice: three days before, once per period, never for a cancelled plan', async () => {
    const notices = async () => (await sql`SELECT title, body FROM notifications WHERE user_id = ${developer} AND dedupe_key LIKE 'renewal_due:%'`) as Array<{ title: string; body: string }>;
    const endsIn = (days: number, cancel = false) =>
      sql`UPDATE subscriptions SET current_period_end = now() + make_interval(days => ${days}::int), cancel_at_period_end = ${cancel} WHERE user_id = ${developer}`;
    await endsIn(5);
    await runBillingCycle();
    assert.equal((await notices()).length, 0, 'five days before is too early');
    await endsIn(2, true);
    await runBillingCycle();
    assert.equal((await notices()).length, 0, 'a cancelled plan does not renew');
    await endsIn(2);
    const before = charged.length;
    await runBillingCycle();
    await runBillingCycle();
    const sent = await notices();
    assert.equal(sent.length, 1);
    assert.match(sent[0].body, /5,450\.25/, 'price with 7.5% VAT');
    assert.equal(charged.length, before, 'a notice takes no money');
  });

  await t('cancel keeps the plan to period end, resume undoes it, cycle ends it', async () => {
    await startCheckout(business, 'business_plus', 'monthly', ORIGIN);
    assert.equal(await settleByReference(String((await lastPayment(business)).reference)), 'settled');
    assert.equal(await planOf(business), 'business_plus');
    await cancelAtPeriodEnd(business);
    assert.equal(await planOf(business), 'business_plus');
    await resume(business);
    assert.equal((await loadSubscription(business))?.cancelAtPeriodEnd, false);
    await cancelAtPeriodEnd(business);
    await sql`UPDATE subscriptions SET current_period_end = now() - interval '1 minute' WHERE user_id = ${business}`;
    const before = charged.length;
    await runBillingCycle();
    assert.equal(charged.length, before, 'a cancelled plan is never charged');
    assert.equal((await loadSubscription(business))?.status, 'cancelled');
    assert.equal(await planOf(business), 'business_free');
  });

  await t('suspended subscription grants nothing and blocks plan changes', async () => {
    await sql`UPDATE subscriptions SET status = 'active', current_period_end = now() + interval '10 days' WHERE user_id = ${business}`;
    assert.equal(await planOf(business), 'business_plus');
    await sql`UPDATE subscriptions SET status = 'suspended' WHERE user_id = ${business}`;
    assert.equal(await planOf(business), 'business_free');
    await assert.rejects(quote(business, 'business_pro', 'monthly'), /suspended/);
  });
} finally {
  setBillingProvidersForTests({});
  await sql`DELETE FROM app_users WHERE id IN (${personal}, ${developer}, ${business})`;
  const left = await sql`SELECT count(*)::int AS n FROM payments WHERE user_id LIKE ${`test_billing_${tag}%`}`;
  console.log(`     cleanup: test accounts removed (${left[0].n} payments left)`);
}

/* ─────────────────────────── 4. Live Paystack test ─────────────────────── */

await t('Paystack test API: initialise returns a checkout URL, unknown reference verifies as null', async () => {
  if (!realKey) return console.log('     (skipped: no Paystack key)');
  assert.equal(paystack.mode(), realKey.startsWith('sk_live_') ? 'live' : 'test');
  if (paystack.mode() !== 'test') return console.log('     (skipped: live key, not charging)');
  const reference = `chk_selftest_${crypto.randomBytes(5).toString('hex')}`;
  const r = await paystack.initialize({ email, amountKobo: 10_000, currency: 'NGN', reference, callbackUrl: `${ORIGIN}/api/billing/paystack/callback`, metadata: { selftest: true }, item: { name: 'Self-test', interval: 'monthly', priceKobo: 10_000, creditKobo: 0 } });
  assert.match(r.authorizationUrl, /^https:\/\/checkout\.paystack\.com\//);
  const tx = await paystack.verify(reference);
  assert.ok(tx, 'initialised transaction is known to Paystack');
  assert.notEqual(tx!.status, 'success');
  assert.equal(await paystack.verify(`chk_unknown_${crypto.randomBytes(5).toString('hex')}`), null);
});

console.log(failed ? `\n${failed} test(s) failed` : '\nall billing tests passed');
process.exit(failed ? 1 : 0);
