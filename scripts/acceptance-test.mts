/**
 * Acceptance: one developer, one business and the staff, each from the first
 * step to the last through the real API, in the order a person would do it
 * (npm run test:acceptance). The other suites test the rules in depth; this
 * one shows that the steps fit together. Uses the development database in .env.
 *
 * Not covered here, because it needs a browser or a real provider: Google
 * sign-in itself, paying on a provider's page (billing suites), and the
 * analysis of a link or file (verdict, contract and docintel suites).
 */
import assert from 'node:assert/strict';
import { call, fetchRaw, finish, makeAdmin, run, sql, t, tidy, user, users, type User } from './lib/worker-harness.mts';

const [dev, owner, clerk, watcher, boss, support, billing, security] = await Promise.all(['dev', 'owner', 'clerk', 'watcher', 'boss', 'support', 'billing', 'security'].map(user)) as User[];
await Promise.all([makeAdmin(boss!, 'SUPER_ADMIN'), makeAdmin(support!, 'SUPPORT_ADMIN'), makeAdmin(billing!, 'BILLING_ADMIN'), makeAdmin(security!, 'SECURITY_ADMIN')]);
const ok = async (u: User | null, method: string, path: string, body?: unknown, want = 200) => {
  const r = await call(u, method, `/api${path}`, body);
  assert.equal(r.status, want, `${method} ${path}: ${JSON.stringify(r.json)}`);
  return r.json;
};
const mail = (name: string) => `test-${name}-${run}@example.com`;
const person = { firstName: 'Ada', lastName: 'Obi', displayName: 'Ada O', country: 'NG', region: 'Lagos', phone: '+234 803 000 0000' };
const fresh = (u: User) => sql`UPDATE app_users SET onboarding_completed_at = NULL, account_type = 'personal' WHERE id = ${u.id}`;

/** Our own endpoint for the developer's webhook; everything else goes to the network as usual. */
const HOOK = 'https://example.com/chekueit-acceptance';
const received: Array<{ signature: string | null; body: string }> = [];
const real = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (String(input) !== HOOK) return real(input, init);
  received.push({ signature: new Headers(init?.headers).get('chekueit-signature'), body: String(init?.body) });
  return new Response('ok');
}) as typeof fetch;

let org = '';
try {
  // ─── Developer ───────────────────────────────────────────────────────────
  let key = '', keyId = '', hook = '';
  const api = async (method: string, path: string, body?: unknown, secret = key) => {
    const r = await fetchRaw(null, method, `/api/v1${path}`, body, { authorization: `Bearer ${secret}` });
    return { status: r.status, id: r.headers.get('x-request-id'), json: (await r.json()) as any };
  };
  await t('developer 1-2: registers and completes onboarding', async () => {
    await Promise.all([fresh(dev!), sql`DELETE FROM api_terms_acceptances WHERE user_id = ${dev!.id}`]);
    await ok(dev!, 'GET', '/data/api-keys', undefined, 403);
    await ok(dev!, 'POST', '/data/me/onboarding', { accountType: 'developer', person, developer: { developerType: 'independent', primaryRole: 'backend', primaryTechnology: 'python', intents: ['backend'], expectedUsage: 'testing' } });
    const { steps } = await ok(dev!, 'GET', '/data/developer/checklist');
    assert.deepEqual([steps.profile, steps.terms, steps.key, steps.request], [true, false, false, false]);
  });
  await t('developer 3-4: makes a key with only the permissions it needs', async () => {
    const made = await ok(dev!, 'POST', '/data/api-keys', { name: 'Shop', environment: 'test', scopes: ['usage:read'], acceptTerms: true });
    [key, keyId] = [made.rawSecret, made.record.id];
    assert.deepEqual(made.record.scopes, ['usage:read']);
    assert.ok(!JSON.stringify(await ok(dev!, 'GET', '/data/api-keys')).includes(key), 'the key is shown once');
  });
  await t('developer 5-6: the published description is there, and a request works', async () => {
    const spec = await ok(null, 'GET', '/v1/openapi.json');
    assert.ok(spec.paths && Object.keys(spec.paths).some((p) => p.endsWith('/usage')));
    const r = await api('GET', '/usage');
    assert.deepEqual([r.status, r.json.success], [200, true]);
    const refused = await api('POST', '/verify/url', { url: 'https://example.com' });
    assert.deepEqual([refused.status, refused.json.error.code], [403, 'INSUFFICIENT_PERMISSIONS']);
    assert.equal((await api('GET', '/usage', undefined, `${key}x`)).status, 401);
  });
  await t('developer 7-8: both requests are in the log and the usage', async () => {
    let log: any[] = [];
    for (let n = 0; n < 20 && log.length < 2; n++) { // the log is written after the answer
      if (n) await new Promise((r) => setTimeout(r, 300));
      log = (await ok(dev!, 'GET', '/data/developer/requests?environment=test')).requests;
    }
    assert.deepEqual(log.map((r) => r.statusCode).sort(), [200, 403]);
    const { totals } = await ok(dev!, 'GET', '/data/developer/analytics?environment=test');
    assert.deepEqual([totals.requests, totals.failed], [2, 1]);
    assert.equal((await ok(dev!, 'GET', '/data/developer/checklist')).steps.request, true);
  });
  await t('developer 11: sees the plan, and the Billing admin moves them to a larger one', async () => {
    const before = await ok(dev!, 'GET', '/billing/overview');
    assert.deepEqual([before.audience, before.currentPlanId], ['developer', 'developer_free']);
    const q = await ok(dev!, 'GET', '/billing/quote?planId=developer_plus&interval=monthly');
    assert.ok(q.totalKobo > 0 && q.planId === 'developer_plus');
    await ok(billing!, 'POST', `/admin/users/${dev!.id}/plan`, { planId: 'developer_plus', reason: 'Acceptance test' });
    const after = await ok(dev!, 'GET', '/billing/overview');
    assert.deepEqual([after.currentPlanId, after.complimentary], ['developer_plus', true]);
  });
  await t('developer 9-10: adds a webhook, gets a signed event and sees the delivery', async () => {
    const { endpoint, secret } = await ok(dev!, 'POST', '/data/developer/webhooks', { url: HOOK, environment: 'test', events: ['verification.completed'] });
    hook = endpoint.id;
    assert.equal((await ok(dev!, 'POST', `/data/developer/webhooks/${hook}/test`)).status, 'succeeded');
    const { signPayload } = await import('../src/server/webhooks.ts');
    const [, time, signature] = /^t=(\d+),v1=([a-f0-9]+)$/.exec(received[0]!.signature!)!;
    assert.equal(signature, signPayload(secret, Number(time), received[0]!.body));
    const d = (await ok(dev!, 'GET', `/data/developer/webhooks/${hook}`)).deliveries;
    assert.deepEqual([d.length, d[0].status, d[0].lastStatusCode], [1, 'succeeded', 200]);
    await ok(dev!, 'POST', `/data/api-keys/${keyId}/revoke`);
    assert.equal((await api('GET', '/usage')).json.error.code, 'API_KEY_REVOKED');
  });

  // ─── Business ────────────────────────────────────────────────────────────
  const at = (u: User, method: string, path: string, body?: unknown, want = 200) => ok(u, method, `/data/org/${org}${path}`, body, want);
  const hash = (n: number) => `${run}${n}`.padStart(64, '0');
  const record = (n: number) => ({ referenceNumber: `ACC-${run}-${n}`, sha256Hash: hash(n), documentCategory: 'Receipt', recipientName: `Ngozi Ade ${n}`, issuedDate: '2026-07-01' });
  const check = async (n: number) => (await ok(null, 'POST', `/issuers/${org}/check`, { reference: `ACC-${run}-${n}` })).result;
  let application = '';
  await t('business 1: a new person applies; nobody becomes a business alone', async () => {
    await fresh(owner!);
    await ok(owner!, 'POST', '/data/me/onboarding', { accountType: 'personal', person });
    await ok(owner!, 'POST', '/data/organization-application/submit', {
      fullName: 'Ada Obi', phone: '+234 803 000 0000', jobTitle: 'Manager', category: 'business', institutionCategory: '', legalName: `Acceptance Ltd ${run}`, country: 'NG', region: 'Lagos',
      city: 'Ikeja', website: 'https://example.com', email: 'office@example.com', registrationScheme: 'cac_rc', registrationNumber: 'RC 1234567',
      description: 'We sell school books and give receipts.', reason: 'We need a team workspace.', authorityEvidence: '', additionalInfo: '',
    }, 201);
    application = (await ok(owner!, 'GET', '/data/organization-application')).applications[0].id;
    assert.equal((await sql`SELECT account_type FROM app_users WHERE id = ${owner!.id}`)[0]!.account_type, 'personal');
  });
  await t('staff 1: support can read the application, only a reviewer decides, and the owner is told', async () => {
    const found = await ok(support!, 'GET', `/admin/organization-requests?q=${run}`);
    assert.equal(found.total, 1);
    const version = async () => (await ok(boss!, 'GET', `/admin/organization-requests/${application}`)).request.version;
    await ok(support!, 'POST', `/admin/organization-requests/${application}/decision`, { version: await version(), decision: 'approve' }, 403);
    await ok(boss!, 'POST', `/admin/organization-requests/${application}/decision`, { version: await version(), decision: 'approve' });
    const mine = (await ok(owner!, 'GET', '/data/organizations')).organizations;
    assert.deepEqual([mine.length, mine[0].role], [1, 'owner']);
    org = mine[0].id;
    const bell = (await ok(owner!, 'GET', '/data/notifications')).items;
    assert.ok(bell.some((n: { title: string }) => /approved/i.test(n.title)), JSON.stringify(bell.map((n: { title: string }) => n.title)));
  });
  await t('business 2-5: profile, invitations and roles', async () => {
    await at(owner!, 'PATCH', '/settings', { description: 'School books since 1998.' });
    await ok(billing!, 'POST', `/admin/users/${owner!.id}/plan`, { planId: 'business_plus', reason: 'Acceptance test' }); // the free plan allows two people
    for (const [u, name, role] of [[clerk!, 'clerk', 'analyst'], [watcher!, 'watcher', 'viewer']] as const) {
      const { id } = await at(owner!, 'POST', '/invites', { email: mail(name), role }, 201);
      await ok(u, 'POST', `/data/org/invites/${id}/accept`);
    }
    assert.equal((await at(watcher!, 'GET', '/team')).members.length, 3);
    await at(clerk!, 'POST', '/invites', { email: mail('x'), role: 'viewer' }, 403);
  });
  await t('staff 3: the organisation is verified before it may register documents', async () => {
    await at(clerk!, 'POST', '/records', record(1), 403);
    await ok(boss!, 'POST', `/admin/organizations/${org}/review`, { decision: 'approve', reason: 'Register and website checked' }, 409); // must name the version that was read
    const { organization } = await ok(boss!, 'GET', `/admin/organizations/${org}`);
    await ok(boss!, 'POST', `/admin/organizations/${org}/review`, { decision: 'approve', reason: 'Register and website checked', updatedAtIso: organization.updatedAtIso });
    assert.equal((await ok(null, 'GET', `/issuers/${org}`)).issuer.description, 'School books since 1998.');
  });
  await t('business 6-8: a list of links, documents registered, confirmed by the public and revoked', async () => {
    await at(watcher!, 'POST', '/batches', { urls: ['https://example.com'] }, 403);
    const { id } = await at(clerk!, 'POST', '/batches', { name: 'Suppliers', urls: ['https://example.com', 'https://example.org'] }, 201);
    assert.equal((await at(watcher!, 'GET', `/batches/${id}`)).items.length, 2);
    const first = await at(clerk!, 'POST', '/records', record(1), 201);
    await at(clerk!, 'POST', '/records/import', { rows: [record(2), record(3)] });
    await at(owner!, 'PUT', '/public-check', { enabled: true });
    assert.equal(await check(1), 'active');
    await at(clerk!, 'PATCH', `/records/${first.id}`, { status: 'revoked', reason: 'Issued in error' }, 403);
    await at(owner!, 'PATCH', `/records/${first.id}`, { status: 'revoked', reason: 'Issued in error' });
    assert.equal(await check(1), 'revoked');
  });
  await t('business 9: QR codes are saved, and a withdrawn one no longer confirms', async () => {
    await at(clerk!, 'POST', '/codes', { kind: 'link', codes: [{ reference: `ACC-${run}-2` }] }, 201);
    const [code] = (await at(watcher!, 'GET', '/codes')).codes;
    await at(owner!, 'PATCH', `/codes/${code.id}`, { withdrawn: true, reason: 'Printed twice' });
    assert.equal(await check(2), 'code_withdrawn');
    assert.equal(await check(3), 'active');
  });
  await t('business 10-12: security overview, export and billing', async () => {
    const s = await at(watcher!, 'GET', '/security');
    assert.equal(s.checks.url.waiting, 2);
    assert.ok(s.events.some((e: { action: string }) => e.action === 'ORG_QR_CODE_WITHDRAWN'));
    const csv = await fetchRaw(owner!, 'GET', `/api/data/org/${org}/records.csv`);
    assert.equal(csv.status, 200);
    assert.ok((await csv.text()).includes(`ACC-${run}-3`));
    const b = await ok(owner!, 'GET', '/billing/overview');
    assert.deepEqual([b.audience, b.currentPlanId, b.plans.length > 1], ['organization', 'business_plus', true]);
  });

  // ─── Staff ───────────────────────────────────────────────────────────────
  await t('staff 2, 4: an account is found, suspended with a reason, and given back', async () => {
    const list = await ok(support!, 'GET', `/admin/users?q=${encodeURIComponent(mail('dev'))}`);
    assert.equal(list.users.length, 1);
    await ok(support!, 'POST', `/admin/users/${dev!.id}/suspend`, { reason: 'Not allowed' }, 403);
    await ok(security!, 'POST', `/admin/users/${dev!.id}/suspend`, { reason: 'Unusual requests' });
    await ok(dev!, 'GET', '/data/api-keys', undefined, 403);
    await ok(security!, 'POST', `/admin/users/${dev!.id}/reactivate`, { reason: 'Explained by the owner' });
    await ok(dev!, 'GET', '/data/api-keys');
  });
  await t('staff 5-6, 8: payments, subscriptions and integrations open for the right roles only', async () => {
    await Promise.all([ok(billing!, 'GET', '/admin/billing/payments'), ok(billing!, 'GET', '/admin/billing/subscriptions'), ok(billing!, 'GET', '/admin/billing/overview'), ok(security!, 'GET', '/admin/integrations')]);
    await Promise.all([ok(support!, 'GET', '/admin/billing/payments', undefined, 403), ok(billing!, 'GET', '/admin/integrations', undefined, 403)]);
  });
  await t('staff 7: a complaint is answered, and the customer reads the answer', async () => {
    const { complaint } = await ok(owner!, 'POST', '/data/complaints', { category: 'technical', feature: 'document_check', priority: 'normal', subject: `Acceptance ${run}`, description: 'The document check stops every time I try it.' }, 201);
    await ok(support!, 'POST', `/admin/complaints/${complaint.id}/messages`, { message: 'Thank you. We are looking into it.' }, 201);
    assert.ok(JSON.stringify(await ok(owner!, 'GET', `/data/complaints/${complaint.id}`)).includes('We are looking into it.'));
  });
  await t('staff 9-10: everything the staff did is in the audit log, for those who may read it', async () => {
    const log = JSON.stringify(await ok(security!, 'GET', `/admin/audit-logs?about=${encodeURIComponent(mail('dev'))}`));
    for (const action of ['USER_SUSPEND', 'USER_REACTIVATE', 'USER_PLAN_CHANGE']) assert.ok(log.includes(action), action);
    await ok(support!, 'GET', '/admin/audit-logs', undefined, 403);
    await ok(owner!, 'GET', '/admin/audit-logs', undefined, 404);
  });
} finally {
  globalThis.fetch = real;
  await tidy(async () => {
    await sql`DELETE FROM audit_logs WHERE actor_id = ANY(${users})`;
    await sql`UPDATE app_users SET org_id = NULL WHERE id = ANY(${users})`;
    await sql`DELETE FROM notifications WHERE dedupe_key LIKE ANY(SELECT 'complaint:' || id || '%' FROM complaints WHERE user_id = ANY(${users}))`; // real administrators of this database heard of it too
    await sql`DELETE FROM complaints WHERE user_id = ANY(${users})`;
    await sql`DELETE FROM email_log WHERE to_email LIKE ${`test-%-${run}@example.com`}`;
    await sql`DELETE FROM organization_applications WHERE user_id = ANY(${users})`;
    await sql`DELETE FROM organizations WHERE owner_id = ANY(${users})`;
  });
  await finish();
}
