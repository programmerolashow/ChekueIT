/**
 * Faults found in the December 2026 platform audit, through the real Worker
 * with throwaway accounts. No payment company or AI is called.
 *   npm run test:trust
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { call, fetchRaw, finish, giveRole, makeAdmin, run, sql, t, tidy, user } from './lib/worker-harness.mts';

const worker = (await import('../src/worker/index.ts')).default;
const { setBillingProvidersForTests } = await import('../src/server/billing/providers.ts');
const { tellAdmins } = await import('../src/server/billing/pricing.ts');
const { tellAdministrators } = await import('../src/server/opsAlerts.ts');
const { failTimedOutJobs, processQueuedJobs } = await import('../src/worker/publicApi.ts');

const reason = 'Automated test';
const [boss, money, guard, owner, dev, applicant, many, few] = await Promise.all(['boss', 'money', 'guard', 'owner', 'dev', 'applicant', 'many', 'few'].map(user));
const org = `org_trust${run}`;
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
  await Promise.all([makeAdmin(boss, 'SUPER_ADMIN'), makeAdmin(money, 'BILLING_ADMIN'), giveRole(guard, 'SECURITY_ADMIN')]);
  await sql`UPDATE app_users SET account_type = 'developer', developer_enabled = true WHERE id = ${dev.id}`;
  await sql`INSERT INTO organizations (id, name, sector, owner_id, account_category, org_type, verification_status, region)
    VALUES (${org}, ${`Trust Test ${run}`}, 'Education', ${owner.id}, 'institution', 'educational_institution', 'verified', 'Kwara')`;
  await sql`INSERT INTO organization_members (org_id, user_id, email, member_role) VALUES (${org}, ${owner.id}, 'o@example.com', 'owner')`;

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
    const [read, swept, fresh] = [await job('document', 'queued', '70 minutes', null), await job('document', 'queued', '70 minutes', null), await job('document', 'queued', '30 minutes', null)];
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
    await sql`UPDATE api_verifications SET created_at = now() - interval '70 minutes' WHERE id = ${late}`;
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
  await t('a large batch does not hold up another account, and every document runs once', async () => {
    const wait = (who: string, n: number, age: string) => sql.transaction([
      sql`INSERT INTO api_verifications (id, key_id, owner_id, environment, type, status, created_at)
        SELECT 'ver_' || substr(md5(${who} || g), 1, 24), ${record.id}, ${who}, 'test', 'document', 'queued', now() - ${age}::interval + g * interval '1 second' FROM generate_series(1, ${n}::int) g`,
      // Not a real document, so nothing is sent to the AI.
      sql`INSERT INTO api_job_inputs (verification_id, file_base64, file_name) SELECT id, 'eHh4', 'x.pdf' FROM api_verifications WHERE owner_id = ${who} AND status = 'queued'`,
    ]);
    const ended = async (who: string) => Number((await sql`SELECT count(*)::int AS n FROM api_verifications WHERE owner_id = ${who} AND status = 'failed' AND error_code = 'UNSUPPORTED_FILE_TYPE'`)[0].n);
    await sql`DELETE FROM api_job_inputs WHERE verification_id IN (SELECT id FROM api_verifications WHERE owner_id = ${dev.id})`;
    await wait(many.id, 18, '20 minutes');
    await wait(few.id, 3, '1 minute');
    assert.equal(await processQueuedJobs(6), 6);
    assert.equal(await ended(few.id), 3, 'the small account is not behind the large one');
    assert.equal(await ended(many.id), 3);
    const [a, b] = await Promise.all([processQueuedJobs(20), processQueuedJobs(20)]);
    assert.equal(a + b, 15, 'two runs at once share the work');
    assert.equal(await ended(many.id), 18);
    await wait(applicant.id, 1, '1 minute');
    assert.equal(await processQueuedJobs(20, 0), 0, 'nothing starts after the time is up');
  });
  await t('the limit per address is above every plan; repeated wrong keys are stopped', async () => {
    const config = fs.readFileSync('wrangler.jsonc', 'utf8');
    const allowed = Number(/"DEVELOPER_API_LIMITER".*?"limit": (\d+), "period": 60/.exec(config)?.[1]);
    const [{ most }] = await sql`SELECT max(rate_per_minute)::int AS most FROM api_plans`;
    assert.ok(allowed > most, `${allowed} against ${most}`);
    let left = 2;
    const env = { WRONG_KEY_LIMITER: { limit: async () => ({ success: left-- > 0 }) } };
    const go = (key: string) => (worker.fetch as any)(new Request('http://localhost/api/v1/account', { headers: { authorization: `Bearer ${key}` } }), env, { waitUntil: () => undefined }) as Promise<Response>;
    const wrong = `chk_live_${crypto.randomBytes(24).toString('hex')}`;
    assert.deepEqual([(await go(wrong)).status, (await go('nonsense')).status], [401, 401]);
    const stopped = await go(wrong);
    assert.equal(stopped.status, 429);
    assert.equal(stopped.headers.get('retry-after'), '60');
    assert.equal((await go(secret)).status, 200, 'a good key is not affected');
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
    const busy = { DEVELOPER_API_LIMITER: { limit: async () => ({ success: false }) } };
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

  await t('staff decisions are in the organisation\'s activity, without naming who decided', async () => {
    const judged = `org_judged${run}`;
    orgs.push(judged);
    await sql`INSERT INTO organizations (id, name, sector, owner_id, account_category, org_type, verification_status) VALUES (${judged}, ${`Judged ${run}`}, 'Trade', ${owner.id}, 'business', 'business', 'pending')`;
    await sql`INSERT INTO organization_members (org_id, user_id, email, member_role) VALUES (${judged}, ${owner.id}, 'o@example.com', 'owner')`;
    const review = async (decision: string) => {
      const { organization } = await want(200, call(boss, 'GET', `/api/admin/organizations/${judged}`));
      return want(200, call(boss, 'POST', `/api/admin/organizations/${judged}/review`, { decision, reason: 'Papers were unclear', updatedAtIso: organization.updatedAtIso }));
    };
    for (const d of ['start_review', 'request_info', 'approve', 'suspend', 'reactivate', 'revoke']) await review(d);
    const rows = async () => sql`SELECT action, actor_email, details FROM audit_logs WHERE org_id = ${judged} ORDER BY created_at`;
    for (let i = 0; i < 40 && (await rows()).length < 6; i++) await new Promise((r) => setTimeout(r, 100));
    const { items } = await want(200, call(owner, 'GET', `/api/data/org/${judged}/activity`));
    assert.deepEqual(items.map((x: any) => x.action).sort(), ['ORG_APPROVE', 'ORG_REACTIVATE', 'ORG_REQUEST_INFO', 'ORG_REVOKE', 'ORG_START_REVIEW', 'ORG_SUSPEND']);
    assert.ok(items.every((x: any) => x.actorEmail === 'ChekueIT'), 'the member of staff is not named');
    assert.match(items.find((x: any) => x.action === 'ORG_SUSPEND').details, /Papers were unclear/);
    assert.doesNotMatch(items.find((x: any) => x.action === 'ORG_APPROVE').details, /unclear/);
  });

  await t('staff post, update and close an outage on the public status page', async () => {
    const post = (u: typeof boss, b: unknown) => call(u, 'POST', '/api/admin/status', b);
    const words = { kind: 'incident', title: `Test outage ${run}`, message: 'Document checks are failing.', impact: 'critical' };
    await want(403, post(money, words)); // money handles billing only
    assert.equal((await want(400, post(boss, { ...words, message: 'short' }))).field, 'message');
    assert.equal((await want(400, post(boss, { ...words, impact: 'none' }))).field, 'impact');
    const seen = async () => (await want(200, call(null, 'GET', '/api/status'))) as any;
    const { incident } = await want(201, post(boss, words));
    let page = await seen();
    assert.equal(page.overall, 'major_outage');
    assert.equal(page.incidents.find((i: any) => i.id === incident.id).status, 'open');
    assert.ok(!JSON.stringify(page).includes('@'), 'no member of staff is named');
    const change = (b: unknown) => call(boss, 'PATCH', `/api/admin/status/${incident.id}`, b);
    await want(200, change({ message: 'A fix is being tested.', seenMessage: words.message }));
    await want(409, change({ message: 'Written over the top.', seenMessage: words.message }));
    await want(200, change({ message: 'Everything works again.', close: true }));
    await want(409, change({ message: 'After it was closed.' }));
    page = await seen();
    const shown = page.incidents.find((i: any) => i.id === incident.id);
    assert.deepEqual([shown.status, shown.message, !!shown.resolvedAt], ['resolved', 'Everything works again.', true]);
    assert.notEqual(page.overall, 'major_outage');
    const planned = await want(201, post(boss, { kind: 'maintenance', title: `Planned ${run}`, message: 'Short break for an update.', startsAtIso: new Date(Date.now() + 86400_000).toISOString() }));
    assert.notEqual((await seen()).overall, 'major_outage');
    assert.ok(Date.parse(planned.incident.startsAtIso) > Date.now());
    const log = await sql`SELECT action FROM admin_audit_logs WHERE target_id = ${incident.id} ORDER BY created_at`;
    assert.deepEqual(log.map((l) => l.action), ['STATUS_POST', 'STATUS_UPDATE', 'STATUS_CLOSE']);
  });

  await t('a staff change and its audit entry are saved together, or not at all', async () => {
    const { auditedChange } = await import('../src/server/adminAudit.ts');
    const entry = { actor: { id: boss.id, email: 'boss@example.com', role: 'SUPER_ADMIN' }, ip: null, action: 'TEST_TOGETHER', targetType: 'user', targetId: `t_${run}` };
    const rename = (to: string, id = owner.id) => sql`UPDATE app_users SET display_name = ${to} WHERE id = ${id} RETURNING id, display_name`;
    const name = async () => (await sql`SELECT display_name FROM app_users WHERE id = ${owner.id}`)[0].display_name;
    const entries = () => sql`SELECT metadata FROM admin_audit_logs WHERE target_id = ${`t_${run}`}`;
    const before = await name();
    await assert.rejects(Promise.resolve(auditedChange(rename('Not saved'), { ...entry, result: 'impossible' as never })));
    assert.equal(await name(), before, 'no entry, no change');
    assert.equal((await auditedChange(rename('Nobody', 'no-such-user'), entry)).length, 0);
    assert.equal((await entries()).length, 0, 'no change, no entry');
    const [row] = await auditedChange(rename('Saved'), { ...entry, metadata: { was: before } }, { now: 'display_name' });
    assert.equal(row!.display_name, 'Saved');
    assert.deepEqual((await entries()).map((e) => e.metadata), [{ was: before, now: 'Saved' }]);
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
  await tidy(() => sql`DELETE FROM status_incidents WHERE title LIKE ${`%${run}`}`);
  await tidy(() => sql`DELETE FROM notifications WHERE dedupe_key LIKE ${`%${run}%`} OR dedupe_key LIKE 'refund_unsaved:%'`);
  await tidy(() => sql`DELETE FROM webhook_endpoints WHERE owner_id = ${dev.id}`);
  await tidy(() => sql`DELETE FROM payments WHERE user_id = ${dev.id}`);
  await tidy(() => sql`DELETE FROM api_verifications WHERE owner_id = ANY(${[dev.id, many.id, few.id, applicant.id]})`);
  await tidy(() => sql`DELETE FROM api_keys WHERE owner_id = ${dev.id}`);
  await tidy(() => sql`DELETE FROM audit_logs WHERE org_id = ANY(${orgs})`);
  await tidy(() => sql`DELETE FROM organizations WHERE id = ANY(${orgs})`);
}
await finish();
