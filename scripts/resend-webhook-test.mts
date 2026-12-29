/**
 * Resend webhook (npm run test:resend-webhook). Uses the database in .env and
 * removes only what it adds. The signing secret here is made up.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { finish, sql, t } from './lib/worker-harness.mts';

const { validResendSignature } = await import('../src/worker/resendRoutes.ts');
const worker = (await import('../src/worker/index.ts')).default;
const SECRET = `whsec_${crypto.randomBytes(24).toString('base64')}`;
process.env.RESEND_WEBHOOK_SECRET = SECRET;

const run = crypto.randomUUID();
const mail = `resend-test-${run}`;
const sign = (id: string, ts: string, raw: string, secret = SECRET) =>
  `v1,${crypto.createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(`${id}.${ts}.${raw}`).digest('base64')}`;
const post = async (body: unknown, o: { signature?: string; ts?: string } = {}) => {
  const raw = JSON.stringify(body);
  const ts = o.ts ?? String(Math.floor(Date.now() / 1000));
  const res = await (worker.fetch as unknown as (r: Request, e: unknown, c: unknown) => Promise<Response>)(
    new Request('http://localhost/api/webhooks/resend', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'svix-id': 'msg_test', 'svix-timestamp': ts, 'svix-signature': o.signature ?? sign('msg_test', ts, raw) },
      body: raw,
    }), {}, { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
};
const event = (type: string, extra: object = {}, id = mail) => ({ type, created_at: '2026-01-01T00:00:00Z', data: { email_id: id, created_at: '2026-01-01T00:00:00Z', ...extra } });
const row = async () => (await sql`SELECT status, error FROM email_log WHERE provider_id = ${mail}`)[0];
const reset = () => sql`UPDATE email_log SET status = 'sent', error = NULL WHERE provider_id = ${mail}`;

try {
  await sql`INSERT INTO email_log (id, dedupe_key, kind, to_email, subject, status, provider_id) VALUES (${mail}, ${mail}, 'test', 'test@example.com', 'Test', 'sent', ${mail})`;

  await t("Svix's published example is accepted", async () => {
    const h = { id: 'msg_p5jXN8AQM9LWM0D4loKWxJek', timestamp: '1614265330', signature: 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=' };
    const ok = (raw: string, now = 1614265330_000, signature = h.signature) => validResendSignature(raw, { ...h, signature }, 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw', now);
    assert.equal(ok('{"test": 2432232314}'), true);
    assert.equal(ok('{"test": 2432232314}', undefined, `v1,AAAA v2,x ${h.signature}`), true, 'one of several');
    assert.equal(ok('{"test": 2432232315}'), false);
    assert.equal(ok('{"test": 2432232314}', 1614265330_000 + 301_000), false, 'too old');
  });
  await t('forged, old or unconfigured requests are refused and change nothing', async () => {
    const e = event('email.bounced');
    const old = String(Math.floor(Date.now() / 1000) - 400);
    assert.equal((await post(e, { signature: 'v1,AAAA' })).status, 401);
    assert.equal((await post(e, { ts: old })).status, 401);
    delete process.env.RESEND_WEBHOOK_SECRET;
    assert.equal((await post(e)).status, 503);
    process.env.RESEND_WEBHOOK_SECRET = SECRET;
    assert.deepEqual(await row(), { status: 'sent', error: null });
  });
  await t('delivered, opened and temporary bounces leave the log alone', async () => {
    for (const e of [event('email.delivered'), event('email.opened'), event('email.bounced', { bounce: { type: 'Temporary', message: 'Busy' } })])
      assert.deepEqual((await post(e)).json, { ok: true, ignored: true });
    assert.deepEqual(await row(), { status: 'sent', error: null });
  });
  await t('bounced, failed and blocked emails are marked failed, with the reason', async () => {
    const cases: Array<[object, string]> = [
      [event('email.bounced', { bounce: { type: 'Permanent', message: 'No such person' } }), 'Bounced: No such person'],
      [event('email.failed', { failed: { reason: 'reached_daily_quota' } }), 'Not delivered: reached_daily_quota'],
      [event('email.suppressed', { suppressed: { message: 'x'.repeat(900) } }), `Blocked by Resend: ${'x'.repeat(900)}`.slice(0, 500)],
    ];
    for (const [e, error] of cases) {
      await reset();
      assert.deepEqual(await post(e), { status: 200, json: { ok: true } });
      assert.deepEqual(await post(e), { status: 200, json: { ok: true } }, 'a repeat is harmless');
      assert.deepEqual(await row(), { status: 'failed', error });
    }
  });
  await t('marked as spam: noted, still sent', async () => {
    await reset();
    await post(event('email.complained'));
    assert.deepEqual(await row(), { status: 'sent', error: 'Marked as spam by the reader' });
  });
  await t('an email we do not know: retried while new, then ignored', async () => {
    assert.deepEqual((await post(event('email.bounced', {}, `other-${run}`))).json, { ok: true, ignored: true });
    assert.equal((await post(event('email.bounced', { created_at: new Date().toISOString() }, `other-${run}`))).status, 503);
  });
} finally {
  await sql`DELETE FROM email_log WHERE id = ${mail}`;
  await finish();
}
