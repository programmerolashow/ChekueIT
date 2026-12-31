/**
 * Limits and payment events when many things happen at once, through the real
 * Worker with throwaway accounts. No payment company or AI is called.
 *   npm run test:limits
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { call, fetchRaw, finish, makeAdmin, run, sql, t, tidy, user } from './lib/worker-harness.mts';

const { setBillingProvidersForTests } = await import('../src/server/billing/providers.ts');
const { settleByReference } = await import('../src/server/billing/service.ts');
const { guestSubject } = await import('../src/server/usage.ts');
const { validateUrlForSsrf } = await import('../src/server/ssrf.ts');

const [dev, quick, payer, boss] = await Promise.all([user('dev'), user('quick'), user('payer'), user('boss')]);
await sql`UPDATE app_users SET account_type = 'developer', developer_enabled = true WHERE id IN (${dev.id}, ${quick.id})`;
await makeAdmin(boss, 'SUPER_ADMIN');
const keyOf = async (u: typeof dev) => (await call(u, 'POST', '/api/data/api-keys', { name: 'Limits test', environment: 'live' })).json.rawSecret as string;
const [key, quickKey] = await Promise.all([keyOf(dev), keyOf(quick)]);
const api = (token: string, method: string, path: string, body?: unknown) => fetchRaw({ id: '', token }, method, `/api/v1${path}`, body);
const settled = async (count: () => Promise<number>, want: number) => {
  for (let i = 0; i < 25 && (await count()) !== want; i++) await new Promise((r) => setTimeout(r, 200));
  return count();
};
const told = async (like: string) => Number((await sql`SELECT count(*)::int AS n FROM notifications WHERE user_id = ${boss.id} AND dedupe_key LIKE ${like}`)[0].n);

/* A made-up payment company: it accepts every signature and says what we tell it to. */
let answer: Record<string, unknown> | null = null;
let slow: Promise<void> | null = null;
const company = {
  id: 'paystack', name: 'Paystack', isConfigured: () => true, verifyWebhook: () => true,
  verify: async () => {
    await slow;
    return answer;
  },
};
setBillingProvidersForTests({ paystack: company } as never);
const pay = async (label: string) => {
  const reference = `chk_lim_${label}_${run}`;
  await sql`INSERT INTO payments (id, user_id, reference, provider, purpose, plan_id, billing_interval, price_kobo, credit_kobo, subtotal_kobo, vat_rate, vat_kobo, total_kobo, initiated_by, currency)
    SELECT ${`pay_${crypto.randomBytes(12).toString('hex')}`}, ${payer.id}, ${reference}, 'paystack', 'new', id, 'monthly', 100000, 0, 100000, 7.5, 7500, 107500, 'user', 'NGN'
    FROM api_plans WHERE audience = 'personal' AND NOT is_default ORDER BY id LIMIT 1`;
  return reference;
};
const event = (type: string, data: Record<string, unknown>) => fetchRaw(null, 'POST', '/api/webhooks/paystack', { event: type, data }, { 'x-paystack-signature': 'x' });
const good = (reference: string, amountKobo = 107500) => ({ reference, status: 'success', amountKobo, currency: 'NGN', channel: 'card', gatewayResponse: 'Approved', paidAtIso: null, customerCode: null, authorization: null });

try {
  await Promise.all([
    t('API quota: with two checks left, eight at once get exactly two', async () => {
      const [plan] = await sql`SELECT live_monthly_quota AS q FROM api_plans WHERE id = effective_plan_id(${dev.id})`;
      await sql`INSERT INTO api_requests (id, owner_id, environment, method, endpoint, status_code, duration_ms, billable, created_at)
        SELECT ${`req_lim_${run}_`} || g, ${dev.id}, 'live', 'POST', '/v1/verify/qr', 200, 1, true, now() - interval '3 minutes' FROM generate_series(1, ${Number(plan.q) - 2}::int) g`;
      // Refused input gives its unit back.
      assert.equal((await api(key, 'POST', '/verify/qr', {})).status, 400);
      const used = async () => Number((await sql`SELECT count(*)::int AS n FROM api_requests WHERE owner_id = ${dev.id} AND billable`)[0].n);
      assert.equal(await settled(used, Number(plan.q) - 2), Number(plan.q) - 2);
      const codes = (await Promise.all(Array.from({ length: 8 }, (_, i) => api(key, 'POST', '/verify/qr', { content: `plain words ${i}`, payload: `plain words ${i}` })))).map((r) => r.status);
      assert.deepEqual([codes.filter((s) => s === 200).length, codes.filter((s) => s === 429).length], [2, 6], codes.join());
      assert.equal(await settled(used, Number(plan.q)), Number(plan.q));
    }),
    t('API rate: requests at the same moment cannot slip under the limit', async () => {
      const [plan] = await sql`SELECT rate_per_minute AS r FROM api_plans WHERE id = effective_plan_id(${quick.id})`;
      const [k] = await sql`SELECT id FROM api_keys WHERE owner_id = ${quick.id}`;
      await sql`INSERT INTO api_requests (id, key_id, owner_id, environment, method, endpoint, status_code, duration_ms)
        SELECT ${`req_rate_${run}_`} || g, ${k.id}, ${quick.id}, 'live', 'GET', '/v1/account', 200, 1 FROM generate_series(1, ${Number(plan.r) - 3}::int) g`;
      const codes = (await Promise.all(Array.from({ length: 8 }, () => api(quickKey, 'GET', '/account')))).map((r) => r.status);
      assert.equal(codes.filter((s) => s === 200).length, 3, codes.join());
    }),
    t('an event being worked on is not answered "ok", and a cut-off one is taken over', async () => {
      const reference = await pay('cut');
      answer = good(reference);
      const id = `evt${run}cut`;
      await sql`INSERT INTO billing_events (provider, event_key, event_type, reference) VALUES ('paystack', ${`charge.success:${id}:success`}, 'charge.success', ${reference})`;
      assert.equal((await event('charge.success', { id, reference, status: 'success' })).status, 503);
      await sql`UPDATE billing_events SET received_at = now() - interval '3 minutes' WHERE provider = 'paystack' AND event_key = ${`charge.success:${id}:success`}`;
      assert.deepEqual(await (await event('charge.success', { id, reference, status: 'success' })).json(), { ok: true });
      assert.equal((await sql`SELECT status FROM payments WHERE reference = ${reference}`)[0].status, 'success');
      assert.deepEqual(await (await event('charge.success', { id, reference, status: 'success' })).json(), { ok: true, duplicate: true });

      // The wrong amount activates nothing, and the owner hears about it once.
      const wrong = await pay('wrong');
      answer = good(wrong, 100);
      assert.equal(await settleByReference(wrong), 'mismatch');
      assert.equal(await settleByReference(wrong), 'mismatch');
      assert.equal(await told(`payment_mismatch:${wrong}:%`), 1);
    }),
    t('disputes and failed refunds reach the owner, once', async () => {
      const reference = `chk_dispute_${run}`;
      for (let i = 0; i < 2; i++) assert.equal((await event('charge.dispute.create', { id: `d${run}`, status: 'awaiting', transaction: { reference } })).status, 200);
      assert.equal((await event('refund.failed', { id: `r${run}`, status: 'failed', transaction_reference: reference })).status, 200);
      assert.equal(await told(`chargeback:%d${run}%`), 1);
      assert.equal(await told(`refund_failed:%r${run}%`), 1);
    }),
    t('revoking sessions also disconnects Browser Guard', async () => {
      await sql`INSERT INTO extension_devices (id, user_id, device_name, token_hash) VALUES (${`ext_${crypto.randomBytes(10).toString('hex')}`}, ${payer.id}, 'Test', ${crypto.randomBytes(32).toString('hex')})`;
      const r = await call(boss, 'POST', `/api/admin/users/${payer.id}/sessions/revoke`, { reason: 'Automated test' });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal((await sql`SELECT 1 FROM extension_devices WHERE user_id = ${payer.id} AND revoked_at IS NULL`).length, 0);
    }),
    t('one IPv6 network is one visitor; different networks and IPv4 addresses are not', async () => {
      const s = (ip: string) => guestSubject(ip, 'salt');
      assert.equal(s('2001:db8:1:2::1'), s('2001:0db8:1:2:aaaa:bbbb:cccc:dddd'));
      assert.notEqual(s('2001:db8:1:2::1'), s('2001:db8:1:3::1'));
      assert.notEqual(s('198.51.100.1'), s('198.51.100.2'));
    }),
    t('"localhost." with a final dot is refused by name', async () => {
      const r = await validateUrlForSsrf('http://localhost./');
      assert.match(String(r.blockedReason), /restricted local/);
    }),
  ]);
} finally {
  await tidy(async () => {
    await sql`DELETE FROM billing_events WHERE event_key LIKE ${`%${run}%`}`;
    await sql`DELETE FROM invoices WHERE user_id = ${payer.id}`;
    await sql`DELETE FROM payments WHERE user_id = ${payer.id}`;
    await sql`DELETE FROM api_requests WHERE owner_id IN (${dev.id}, ${quick.id})`;
  });
  await finish();
}
