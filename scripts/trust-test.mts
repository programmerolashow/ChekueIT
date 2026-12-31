/**
 * Faults found in the December 2026 platform audit, through the real Worker
 * with throwaway accounts. No payment company or AI is called.
 *   npm run test:trust
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { CompactSign, exportJWK, generateKeyPair } from 'jose';
import { call, fetchRaw, finish, giveRole, makeAdmin, run, sql, t, tidy, user } from './lib/worker-harness.mts';

const worker = (await import('../src/worker/index.ts')).default;
const { setBillingProvidersForTests } = await import('../src/server/billing/providers.ts');
const { tellAdmins } = await import('../src/server/billing/pricing.ts');
const { tellAdministrators } = await import('../src/server/opsAlerts.ts');
const { failTimedOutJobs, processQueuedJobs } = await import('../src/worker/publicApi.ts');
const { evaluateIssuer, verifySignedToken } = await import('../src/server/issuer/engine.ts');

const reason = 'Automated test';
const [boss, money, guard, owner, dev, applicant] = await Promise.all(['boss', 'money', 'guard', 'owner', 'dev', 'applicant'].map(user));
const org = `org_trust${run}`;
const kid = `trust-${run}`;
const hash = () => crypto.randomBytes(32).toString('hex');
const id = (p: string, n = 12) => `${p}_${crypto.randomBytes(n).toString('hex')}`;
const api = (key: string, method: string, path: string, body?: unknown) => fetchRaw(null, method, `/api/v1${path}`, body, { authorization: `Bearer ${key}` });
const want = async (status: number, r: Promise<{ status: number; json: any }>) => {
  const x = await r;
  assert.equal(x.status, status, `${x.status} ${JSON.stringify(x.json)}`);
  return x.json;
};
const orgs: string[] = [org];

try {
  await Promise.all([makeAdmin(boss, 'SUPER_ADMIN'), giveRole(money, 'BILLING_ADMIN'), giveRole(guard, 'SECURITY_ADMIN')]);
  await sql`UPDATE app_users SET account_type = 'developer', developer_enabled = true WHERE id = ${dev.id}`;
  await sql`INSERT INTO organizations (id, name, sector, owner_id, account_category, org_type, verification_status, region)
    VALUES (${org}, ${`Trust Test ${run}`}, 'Education', ${owner.id}, 'institution', 'educational_institution', 'verified', 'Kwara')`;
  await sql`INSERT INTO organization_members (org_id, user_id, email, member_role) VALUES (${org}, ${owner.id}, 'o@example.com', 'owner')`;

  /* ------------------------------------------------------- Signed QR codes */
  const { publicKey, privateKey } = await generateKeyPair('EdDSA', { extractable: true });
  const pub = await exportJWK(publicKey);
  await sql`INSERT INTO issuer_signing_keys (id, org_id, kid, alg, public_jwk, fingerprint, created_by)
    VALUES (${id('isk', 10)}, ${org}, ${kid}, 'EdDSA', ${JSON.stringify(pub)}::jsonb, ${hash()}, ${owner.id})`;
  const code = async (claims: Record<string, string>) => `CHKV1:${await new CompactSign(new TextEncoder().encode(JSON.stringify(claims))).setProtectedHeader({ alg: 'EdDSA', kid }).sign(privateKey)}`;
  const scan = async (claims: Record<string, string>) => (await want(200, call(null, 'POST', '/api/analyze/issuer-code', { payload: await code(claims) }))).result.status;
  const issue = (ref: string, name: string, status: string) => sql`INSERT INTO authoritative_records (id, org_id, reference_number, sha256_hash, document_category, recipient_name, issued_date, status, created_by)
    VALUES (${id('rec')}, ${org}, ${ref}, ${hash()}, 'Degree certificate', ${name}, '2026-07-01', ${status}, ${owner.id})`;

  await t('a genuine code for a revoked document says revoked, whatever the claim is called', async () => {
    await issue('REV-1', 'Ada Obi', 'revoked');
    await issue('OK-1', 'Ada Obi', 'active');
    assert.equal(await scan({ ref: 'REV-1', name: 'Ada Obi' }), 'revoked_document');
    assert.equal(await scan({ ref: ' rev-1 ' }), 'revoked_document');
    assert.equal(await scan({ certno: 'REV-1', name: 'Ada Obi' }), 'revoked_document');
    assert.equal(await scan({ ref: 'OK-1', name: 'Ada Obi' }), 'valid');
    assert.equal(await scan({ ref: 'NEVER-REGISTERED' }), 'valid');
  });
  await t('one reference for several people: the signed name decides, and a reissued document counts', async () => {
    await issue('BATCH-7', 'Ada Obi', 'revoked');
    await issue('BATCH-7', 'Musa Bello', 'active');
    assert.equal(await scan({ ref: 'BATCH-7', name: 'Ada Obi' }), 'revoked_document');
    assert.equal(await scan({ ref: 'BATCH-7', name: 'Musa Bello' }), 'valid');
    await issue('BATCH-7', 'Ada Obi', 'active');
    assert.equal(await scan({ ref: 'BATCH-7', name: 'Ada Obi' }), 'valid');
  });
  await t('a document carrying a revoked code fails, with and without an issuer profile', async () => {
    const token = await verifySignedToken(await code({ ref: 'REV-1', name: 'Ada Obi' }));
    const profile = { id: 'p', orgId: org, organizationName: 'Trust Test', name: 'Degree', documentCategory: 'Degree', version: 1, definition: { aliases: [], domains: [], fields: [], variants: [], rules: [] } };
    for (const p of [null, profile]) {
      const r = evaluateIssuer({ ctx: { token, profile: p, matchedBy: p ? 'signature' : 'none', claimedIssuer: null }, ocrText: '', extractedFields: [], authMatch: { status: 'none' } } as any)!;
      assert.equal(r.result, 'issuer_verification_failed');
      assert.match(r.explanation, /revoked this document/);
    }
  });

  /* --------------------------------------------------------- Developer API */
  const { rawSecret: secret, record } = await want(200, call(dev, 'POST', '/api/data/api-keys', { name: 'Trust test', environment: 'test' }));
  const job = async (type: string, status: string, age: string, started: string | null) => {
    const v = id('ver');
    await sql`INSERT INTO api_verifications (id, key_id, owner_id, environment, type, status, input_summary, metadata, created_at, started_at)
      VALUES (${v}, ${record.id}, ${dev.id}, 'test', ${type}, ${status}, '{}'::jsonb, '{}'::jsonb, now() - ${age}::interval, now() - ${started}::interval)`;
    await sql`INSERT INTO api_job_inputs (verification_id, file_base64, file_name) VALUES (${v}, 'c2VjcmV0', 'passport.pdf')`;
    return v;
  };
  const files = async (v: string) => Number((await sql`SELECT count(*)::int AS n FROM api_job_inputs WHERE verification_id = ${v}`)[0].n);

  await t('a job that times out loses its file, and the developer is told', async () => {
    await sql`INSERT INTO webhook_endpoints (id, owner_id, environment, url, events, secret_encrypted, secret_prefix) VALUES (${id('whk')}, ${dev.id}, 'test', 'https://example.com/hook', ARRAY['verification.failed'], 'x', 'x')`;
    const [read, swept, fresh] = [await job('document', 'queued', '20 minutes', null), await job('document', 'queued', '20 minutes', null), await job('document', 'queued', '2 minutes', null)];
    const r = (await (await api(secret, 'GET', `/verifications/${read}`)).json()) as any;
    assert.equal(r.data.status, 'failed');
    assert.equal(await files(read), 0);
    assert.equal(await failTimedOutJobs(swept), 1);
    assert.equal(await files(swept), 0);
    assert.equal(await failTimedOutJobs(fresh), 0);
    assert.equal(await files(fresh), 1);
    const told = await sql`SELECT count(*)::int AS n FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id WHERE e.owner_id = ${dev.id} AND d.event = 'verification.failed'`;
    assert.equal(told[0].n, 2);
  });
  await t('a document that waited long but only just started is not cut off', async () => {
    const v = await job('document', 'processing', '20 minutes', '1 minute');
    assert.equal(await failTimedOutJobs(v), 0);
  });
  await t('a check that fails is not counted; one that works is', async () => {
    const used = async (v: string) => (await sql`SELECT billable FROM api_requests WHERE verification_id = ${v} AND method = 'POST'`)[0]?.billable;
    const logged = async (v: string) => {
      for (let i = 0; i < 40 && (await used(v)) === undefined; i++) await new Promise((r) => setTimeout(r, 100));
      return used(v);
    };
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), crypto.randomBytes(64)]).toString('base64');
    const send = async () => {
      const r = (await (await api(secret, 'POST', '/verify/document', { file_base64: png, async: true })).json()) as any;
      assert.equal(r.data?.status, 'queued', JSON.stringify(r));
      assert.equal(await logged(r.data.id), true, 'counted while it waits');
      return r.data.id as string;
    };
    const late = await send();
    await sql`UPDATE api_verifications SET created_at = now() - interval '20 minutes' WHERE id = ${late}`;
    await failTimedOutJobs(late);
    assert.equal(await used(late), false, 'timed out');
    const broken = await send();
    await sql`UPDATE api_job_inputs SET file_base64 = 'eHh4' WHERE verification_id = ${broken}`;
    await processQueuedJobs(20);
    assert.equal((await sql`SELECT status FROM api_verifications WHERE id = ${broken}`)[0].status, 'failed');
    assert.equal(await used(broken), false, 'failed');
    const fine = (await (await api(secret, 'POST', '/issuers/verify-document', { sha256: hash() })).json()) as any;
    assert.equal(fine.data.status, 'completed');
    assert.equal(await logged(fine.data.id), true);
  });
  await t('staff can suspend API access, and the user cannot undo it', async () => {
    const plan = async () => (await sql`SELECT effective_plan_id(${dev.id}) AS p`)[0].p;
    const before = await plan();
    await want(400, call(boss, 'POST', `/api/admin/users/${dev.id}/api-access`, { suspended: true }));
    await want(200, call(boss, 'POST', `/api/admin/users/${dev.id}/api-access`, { suspended: true, reason }));
    await want(409, call(boss, 'POST', `/api/admin/users/${dev.id}/api-access`, { suspended: true, reason }));
    assert.equal((await want(403, api(secret, 'GET', '/account').then(async (r) => ({ status: r.status, json: await r.json() })))).error.code, 'API_ACCESS_SUSPENDED');
    await call(dev, 'POST', '/api/data/me/developer', { enabled: false });
    await call(dev, 'POST', '/api/data/me/developer', { enabled: true });
    assert.equal((await api(secret, 'GET', '/account')).status, 403);
    assert.equal((await call(dev, 'POST', '/api/data/api-keys', { name: 'Way round', environment: 'test' })).status, 403);
    assert.equal(await plan(), before, 'the plan did not change');
    assert.equal((await want(200, call(boss, 'GET', `/api/admin/users/${dev.id}`))).apiSuspended, true);
    await want(200, call(boss, 'POST', `/api/admin/users/${dev.id}/api-access`, { suspended: false, reason }));
    assert.equal((await api(secret, 'GET', '/account')).status, 200);
    const log = await sql`SELECT action FROM admin_audit_logs WHERE target_id = ${dev.id} AND result = 'success' ORDER BY created_at`;
    assert.deepEqual(log.map((l) => l.action), ['USER_API_SUSPEND', 'USER_API_RESTORE']);
    assert.equal((await sql`SELECT count(*)::int AS n FROM notifications WHERE user_id = ${dev.id} AND title LIKE 'Your API access was %'`)[0].n, 2);
  });
  await t('refusals in front of the API have the same shape as its own errors', async () => {
    const busy = { API_LIMITER: { limit: async () => ({ success: false }) } };
    const go = (env: unknown, init: RequestInit) => (worker.fetch as any)(new Request('http://localhost/api/v1/account', init), env, { waitUntil: () => undefined }) as Promise<Response>;
    const many = await go(busy, {});
    const big = await go({}, { method: 'POST', headers: { 'content-length': String(21 * 1024 * 1024) }, body: 'x' });
    for (const [r, status, error] of [[many, 429, 'RATE_LIMIT_EXCEEDED'], [big, 413, 'FILE_TOO_LARGE']] as const) {
      const j = (await r.json()) as any;
      assert.equal(r.status, status);
      assert.equal(j.success, false);
      assert.equal(j.error.code, error);
      assert.equal(j.meta.request_id, r.headers.get('x-request-id'));
    }
    assert.equal(many.headers.get('retry-after'), '60');
  });
  await t('metadata sent with a form is kept, and the quota header counts this request', async () => {
    const form = new FormData();
    form.append('sha256', hash());
    form.append('metadata', JSON.stringify({ order: '42' }));
    const r = (await (worker.fetch as any)(new Request('http://localhost/api/v1/issuers/verify-document', { method: 'POST', headers: { authorization: `Bearer ${secret}` }, body: form }), {}, { waitUntil: () => undefined })) as Response;
    const j = (await r.json()) as any;
    assert.equal(r.status, 200, JSON.stringify(j));
    assert.deepEqual(j.data.metadata, { order: '42' });
    const [{ used }] = await sql`SELECT count(*)::int AS used FROM api_requests WHERE owner_id = ${dev.id} AND environment = 'test' AND billable`;
    assert.equal(Number(r.headers.get('x-quota-limit')) - Number(r.headers.get('x-quota-remaining')), used);
  });
  await t('rotating a key that has ended gives one that works', async () => {
    await sql`UPDATE api_keys SET created_at = now() - interval '40 days', expires_at = now() - interval '10 days' WHERE id = ${record.id}`;
    const { rawSecret, record: next } = await want(200, call(dev, 'POST', `/api/data/api-keys/${record.id}/rotate`));
    assert.equal((await api(rawSecret, 'GET', '/account')).status, 200);
    assert.equal(Math.round((new Date(next.expiresAtIso).getTime() - Date.now()) / 86400_000), 30);
    await sql`UPDATE api_keys SET expires_at = now() + interval '3 days' WHERE id = ${next.id}`;
    const { record: third } = await want(200, call(dev, 'POST', `/api/data/api-keys/${next.id}/rotate`));
    assert.equal(Math.round((new Date(third.expiresAtIso).getTime() - Date.now()) / 86400_000), 3);
  });

  /* ---------------------------------------------------------- Organisations */
  await t('an added school is an institution, a company is a business, and both are in the activity', async () => {
    for (const [orgType, category] of [['educational_institution', 'institution'], ['company', 'business']] as const) {
      const made = await call(owner, 'POST', '/api/data/organizations', { name: `Added ${orgType} ${run}`, officialDomain: `${category}-${run}.example.com`, sector: 'Education', orgType });
      if (made.status === 403) await sql`UPDATE app_users SET role = 'business' WHERE id = ${owner.id}`;
      const { organization } = made.status === 200 ? made.json : await want(200, call(owner, 'POST', '/api/data/organizations', { name: `Added ${orgType} ${run}`, officialDomain: `${category}-${run}.example.com`, sector: 'Education', orgType }));
      orgs.push(organization.id);
      assert.equal((await sql`SELECT account_category FROM organizations WHERE id = ${organization.id}`)[0].account_category, category);
      assert.equal((await sql`SELECT count(*)::int AS n FROM audit_logs WHERE org_id = ${organization.id} AND action = 'ORG_CREATED'`)[0].n, 1);
    }
  });
  await t('the region shown on the public page is locked after review', async () => {
    assert.equal((await want(409, call(owner, 'PATCH', `/api/data/org/${org}/settings`, { region: 'Lagos' }))).field, 'region');
  });
  await t('an approval does not pass over an organisation that was stopped', async () => {
    const closed = `org_shut${run}`;
    orgs.push(closed);
    await sql`INSERT INTO organizations (id, name, sector, owner_id, account_category, org_type, verification_status) VALUES (${closed}, ${`Shut ${run}`}, 'Trade', ${applicant.id}, 'business', 'business', 'suspended')`;
    const { decide } = await import('../src/server/orgApplications.ts');
    const row = { id: `oap_${crypto.randomBytes(10).toString('hex')}`, version: 1, user_id: applicant.id, legal_name: `Shut ${run}`, category: 'business', status: 'under_review' };
    await assert.rejects(decide(row as any, 'approve', boss.id, null, true), /it is suspended/);
  });

  /* ---------------------------------------------------------------- Billing */
  let refund: () => Promise<{ status: string }> = async () => ({ status: 'processed' });
  let answer: Record<string, unknown> | null = null;
  setBillingProvidersForTests({ paystack: { id: 'paystack', name: 'Paystack', isConfigured: () => true, verify: async () => answer, refund: () => refund() } } as never);
  const payment = async (label: string, status: string) => {
    const pay = id('pay');
    const reference = `chk_trust_${label}_${run}`;
    await sql`INSERT INTO payments (id, user_id, reference, provider, purpose, plan_id, billing_interval, price_kobo, credit_kobo, subtotal_kobo, vat_rate, vat_kobo, total_kobo, initiated_by, currency, status)
      SELECT ${pay}, ${dev.id}, ${reference}, 'paystack', 'new', id, 'monthly', 100000, 0, 100000, 7.5, 7500, 107500, 'user', 'NGN', ${status} FROM api_plans WHERE audience = 'developer' AND NOT is_default LIMIT 1`;
    return { pay, reference };
  };
  await t('a payment with the wrong amount is reported as received, not as "not charged"', async () => {
    const { reference } = await payment('wrong', 'pending');
    answer = { status: 'success', reference, amountKobo: 100, currency: 'NGN', providerRef: '1', paidAt: new Date().toISOString() };
    const r = await fetchRaw(null, 'GET', `/api/billing/paystack/callback?reference=${reference}`);
    assert.match(r.headers.get('location') ?? '', /payment=review$/);
  });
  await t('a refund the company refused, and one we could not save, read differently', async () => {
    const [a, b] = [await payment('refused', 'success'), await payment('unsaved', 'success')];
    refund = async () => { throw new Error('Insufficient balance'); };
    assert.match((await want(502, call(boss, 'POST', `/api/admin/billing/payments/${a.pay}/refund`, { reason }))).error, /refused the refund/);
    refund = async () => ({ get status(): string { throw new Error('database away'); } });
    const x = await want(500, call(boss, 'POST', `/api/admin/billing/payments/${b.pay}/refund`, { reason }));
    assert.equal(x.code, 'refund_accepted');
    assert.match(x.error, /Do not refund it again/);
    assert.equal((await sql`SELECT count(*)::int AS n FROM notifications WHERE user_id = ${boss.id} AND dedupe_key LIKE ${`refund_unsaved:${b.pay}%`}`)[0].n, 1);
  });
  await t('billing staff hear about payments, security staff about outages', async () => {
    const heard = async (key: string) => (await sql`SELECT user_id FROM notifications WHERE dedupe_key LIKE ${`${key}:%`} AND user_id = ANY(${[money.id, guard.id]})`).map((r) => (r.user_id === money.id ? 'billing' : 'security'));
    await tellAdministrators({ key: `ops:billing_events:${run}`, title: 'Test', body: 'Test' }, [money.id, guard.id]);
    await tellAdministrators({ key: `ops:down:${run}`, title: 'Test', body: 'Test' }, [money.id, guard.id]);
    assert.deepEqual(await heard(`ops:billing_events:${run}`), ['billing']);
    assert.deepEqual(await heard(`ops:down:${run}`), ['security']);
    await sql`UPDATE app_users SET status = 'suspended' WHERE id = ${money.id}`;
    await tellAdmins(`chargeback:trust:${run}`, 'Test', 'Test');
    assert.deepEqual(await heard(`chargeback:trust:${run}`), [], 'not someone suspended');
  });
} finally {
  await tidy(() => sql`DELETE FROM notifications WHERE dedupe_key LIKE ${`%${run}%`} OR dedupe_key LIKE 'refund_unsaved:%'`);
  await tidy(() => sql`DELETE FROM webhook_endpoints WHERE owner_id = ${dev.id}`);
  await tidy(() => sql`DELETE FROM payments WHERE user_id = ${dev.id}`);
  await tidy(() => sql`DELETE FROM api_verifications WHERE owner_id = ${dev.id}`);
  await tidy(() => sql`DELETE FROM api_keys WHERE owner_id = ${dev.id}`);
  await tidy(() => sql`DELETE FROM organizations WHERE id = ANY(${orgs})`);
}
await finish();
