/**
 * Regression tests for the access problems found in the December 2026 security
 * review. Real routes, throwaway accounts (development database only).
 *   npm run test:access
 */
import assert from 'node:assert/strict';
import { call, fetchRaw, finish, giveRole, makeAdmin, run, sql, t, tidy, user, type User } from './lib/worker-harness.mts';
import { signReport } from '../src/server/reportIntegrity.ts';

const reason = 'Automated test';
const [boss, admin, admin2, owner, ana, vic, out] = await Promise.all(['boss', 'admin', 'admin2', 'owner', 'ana', 'vic', 'out'].map(user));
const org = `org_acc${run}`;
const want = async (status: number, r: Promise<{ status: number; json: any }>) => {
  const x = await r;
  assert.equal(x.status, status, `${x.status} ${JSON.stringify(x.json)}`);
  return x.json;
};
const newKey = (u: User, orgId?: string) => call(u, 'POST', '/api/data/api-keys', { name: 'Test key', environment: 'test', scopes: ['usage:read'], orgId });
const useKey = async (secret: string) => (await fetchRaw(null, 'GET', '/api/v1/account', undefined, { authorization: `Bearer ${secret}` })).status;

try {
  await Promise.all([makeAdmin(boss, 'SUPER_ADMIN'), makeAdmin(admin, 'ADMIN'), giveRole(admin2, 'ADMIN')]);
  await sql`UPDATE app_users SET developer_enabled = true, role = 'business' WHERE id = ANY(${[owner.id, ana.id, vic.id, out.id]})`;
  await sql`INSERT INTO organizations (id, name, sector, owner_id, account_category, org_type, verification_status)
    VALUES (${org}, 'Acme Trust Ltd', 'Banking', ${owner.id}, 'business', 'business', 'verified')`;
  await sql`INSERT INTO organization_members (org_id, user_id, email, member_role) VALUES
    (${org}, ${owner.id}, 'o@example.com', 'owner'), (${org}, ${ana.id}, 'a@example.com', 'analyst'), (${org}, ${vic.id}, 'v@example.com', 'viewer')`;

  await t('organisation API keys: owner and analyst only, not viewers, outsiders or platform admins', async () => {
    await want(403, newKey(vic, org));
    await want(403, newKey(out, org));
    await want(403, newKey(admin, org));
    await want(200, newKey(vic)); // a personal key is still fine
  });
  await t('an organisation key stops when its holder becomes a viewer or is removed', async () => {
    const { record, rawSecret } = await want(200, newKey(ana, org));
    assert.equal(await useKey(rawSecret), 200);
    await sql`UPDATE organization_members SET member_role = 'viewer' WHERE org_id = ${org} AND user_id = ${ana.id}`;
    assert.equal(await useKey(rawSecret), 401);
    await sql`UPDATE organization_members SET member_role = 'analyst' WHERE org_id = ${org} AND user_id = ${ana.id}`;
    assert.equal(await useKey(rawSecret), 200);
    await want(200, call(owner, 'DELETE', `/api/data/org/${org}/members/${ana.id}`));
    assert.equal(await useKey(rawSecret), 401);
    assert.equal((await sql`SELECT status FROM api_keys WHERE id = ${record.id}`)[0].status, 'revoked');
  });
  await t('two rotations at once make one new key', async () => {
    const { record } = await want(200, newKey(owner));
    const both = await Promise.all([1, 2].map(() => call(owner, 'POST', `/api/data/api-keys/${record.id}/rotate`)));
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 404]);
  });

  await t('platform admins have no way into an organisation or the activity of everyone without unlocking', async () => {
    await want(404, call(admin, 'GET', `/api/data/org/${org}/checks`));
    const mine = await want(200, call(admin, 'GET', '/api/data/audit-logs?scope=platform&limit=500'));
    assert.ok(mine.logs.every((l: { actorUid: string }) => l.actorUid === admin.id));
    await want(401, call({ ...admin, session: undefined }, 'GET', '/api/admin/activity'));
    assert.ok((await want(200, call(admin, 'GET', '/api/admin/activity?limit=250'))).logs.length > 0);
  });

  await t('a verified organisation cannot fill in a missing domain or number without review', async () => {
    const r = await call(owner, 'POST', '/api/data/me/onboarding', {
      accountType: 'business', person: { firstName: 'Ada', lastName: 'Obi', displayName: 'Ada Obi', country: 'NG', region: 'Lagos', phone: '+2348030000000' },
      organization: {
        legalName: 'Acme Trust Ltd', displayName: 'First Bank', legalForm: 'private_limited', country: 'NG', region: 'Lagos', address: '12 Marina Road, Lagos Island',
        sector: 'Banking', website: 'https://evil.example', registrationScheme: 'cac_rc', registrationNumber: 'RC1234567', intendedUses: ['fraud_prevention'],
      },
      representative: { fullName: 'Ada Obi', jobTitle: 'Head of Risk', email: 'ada@example.com', phone: '+2348030000000' },
    });
    assert.ok([200, 409].includes(r.status), `${r.status} ${JSON.stringify(r.json)}`);
    const [o] = await sql`SELECT official_domain, website, registration_number, display_name FROM organizations WHERE id = ${org}`;
    assert.deepEqual(o, { official_domain: null, website: null, registration_number: null, display_name: null });
  });

  await t('an approval is refused when the details changed after the reviewer opened them', async () => {
    await sql`UPDATE organizations SET verification_status = 'pending', updated_at = now() WHERE id = ${org}`;
    const seen = (await want(200, call(admin, 'GET', `/api/admin/organizations/${org}`))).organization.updatedAtIso;
    const approve = (updatedAtIso?: string) => call(admin, 'POST', `/api/admin/organizations/${org}/review`, { decision: 'approve', reason, updatedAtIso });
    await want(409, approve());
    await want(200, call(owner, 'PATCH', `/api/data/org/${org}/settings`, { displayName: 'First Bank' }));
    await want(409, approve(seen));
    const now = (await want(200, call(admin, 'GET', `/api/admin/organizations/${org}`))).organization.updatedAtIso;
    await want(200, approve(now));
  });

  await t('only a Super admin can lift the suspension of an administrator or sign them out', async () => {
    await want(200, call(boss, 'POST', `/api/admin/users/${admin2.id}/suspend`, { reason }));
    await want(403, call(admin, 'POST', `/api/admin/users/${admin2.id}/reactivate`, { reason }));
    await want(403, call(admin, 'POST', `/api/admin/users/${admin2.id}/sessions/revoke`, { reason }));
    assert.equal((await sql`SELECT status FROM app_users WHERE id = ${admin2.id}`)[0].status, 'suspended');
    await want(200, call(boss, 'POST', `/api/admin/users/${admin2.id}/reactivate`, { reason }));
  });

  await t('password guesses sent at the same moment are all counted', async () => {
    await want(201, call(admin2, 'POST', '/api/admin/session/setup', { email: `a2-${run}@example.com`, password: 'Correct-Horse-9-Battery' }));
    const guesses = await Promise.all(Array.from({ length: 12 }, () => call(admin2, 'POST', '/api/admin/session', { email: `a2-${run}@example.com`, password: 'wrong' })));
    assert.equal(guesses.filter((g) => g.status === 401).length, 4, JSON.stringify(guesses.map((g) => g.status)));
    assert.equal(guesses.filter((g) => g.status === 429).length, 8);
    await want(429, call(admin2, 'POST', '/api/admin/session', { email: `a2-${run}@example.com`, password: 'Correct-Horse-9-Battery' }));
  });

  await t('a suspended account cannot run checks with a token it still holds', async () => {
    await sql`UPDATE app_users SET status = 'suspended' WHERE id = ${out.id}`;
    for (const path of ['/api/analyze/url', '/api/analyze/document', '/api/assistant/message']) assert.equal((await want(403, call(out, 'POST', path, { url: 'https://example.com' }))).code, 'account_suspended');
  });

  await t('a body without a stated length is still limited', async () => {
    let sent = 0;
    const chunk = new Uint8Array(1024 * 1024).fill(32);
    const body = new ReadableStream({ pull: (c) => (sent++ < 25 ? c.enqueue(chunk) : c.close()) });
    const { default: worker } = await import('../src/worker/index.ts');
    const res = await (worker.fetch as any)(new Request('http://localhost/api/share', { method: 'POST', body, duplex: 'half' } as RequestInit), {}, { waitUntil: () => undefined });
    assert.equal(res.status, 413);
    assert.ok(sent < 25, 'stopped reading early');
  });

  await t('the title of a shared page comes from the signed report, not from whoever shares it', async () => {
    const report = signReport({ referenceId: `CHK-${run}`, destinationDomain: 'shop.example', riskScore: 80, riskClassification: 'High Risk', verificationStatus: 'HIGH RISK', summary: 'Test', timestamp: new Date().toISOString() } as any);
    const { shareId } = await want(200, call(null, 'POST', '/api/share', { type: 'url', subjectTitle: 'Approved by ChekueIT', report }));
    const [row] = await sql`DELETE FROM shared_reports WHERE id = ${shareId} RETURNING subject_title`;
    assert.equal(row.subject_title, 'shop.example');
  });
} finally {
  await tidy(() => sql`DELETE FROM api_keys WHERE owner_id = ANY(${[owner.id, ana.id, vic.id, out.id, admin.id]})`);
  await tidy(() => sql`DELETE FROM organizations WHERE id = ${org}`);
}
await finish();
