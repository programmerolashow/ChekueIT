/**
 * Becoming an organisation account, end to end: nobody can do it alone, the
 * request is private to its applicant and reviewers, and only an approval
 * changes the account. Run: npm run test:org-requests   (development database only)
 */
import assert from 'node:assert/strict';
import { call, fetchRaw, files, finish, makeAdmin, run, sql, t, user, users, type User } from './lib/worker-harness.mts';

const MINE = '/api/data/organization-application';
const ADMIN = '/api/admin/organization-requests';
const name = `Test Org ${run}`;
const form = {
  fullName: 'Ada Obi', phone: '+234 803 000 0000', jobTitle: 'Registrar', category: 'business', institutionCategory: '', legalName: name, country: 'NG', region: 'Kwara',
  city: 'Ilorin', website: 'https://example.com', email: 'office@example.com', registrationScheme: 'cac_rc', registrationNumber: 'RC 1234567',
  description: 'We check supplier documents for retailers.', reason: 'We need a team workspace.', authorityEvidence: '', additionalInfo: '',
};
const pdf = Buffer.from('%PDF-1.4 test').toString('base64');
const status = async (want: number, r: Promise<{ status: number; json: any }>) => {
  const got = await r;
  assert.equal(got.status, want, JSON.stringify(got.json));
  return got.json;
};
const [ada, eve, inst, boss, support, member] = await Promise.all(['ada', 'eve', 'inst', 'boss', 'support', 'member'].map(user));
const account = async (u: User) => (await sql`SELECT role, account_type, org_id FROM app_users WHERE id = ${u.id}`)[0];
const latest = async (u: User) => (await status(200, call(u, 'GET', MINE))).applications[0];
const decide = async (by: User, u: User, body: object) => {
  const a = await latest(u);
  return call(by, 'POST', `${ADMIN}/${a.id}/decision`, { version: a.version, ...body });
};

try {
  await Promise.all([makeAdmin(boss, 'SUPER_ADMIN'), makeAdmin(support, 'SUPPORT_ADMIN')]);
  await sql`UPDATE app_users SET account_type = 'personal' WHERE id = ANY(${users})`;

  await t('nobody becomes a business or institution by themselves', async () => {
    const person = { firstName: 'Ada', lastName: 'Obi', displayName: 'Ada O', country: 'NG', region: 'Lagos', phone: '+2348030000000' };
    const representative = { fullName: 'Ada Obi', jobTitle: 'Head', email: 'ada@example.com', phone: '+2348030000000' };
    const organization = { legalName: name, displayName: name, legalForm: 'startup', institutionCategory: 'university', country: 'NG', region: 'Lagos', address: '12 Marina Road', sector: 'Tech', website: 'example.com' };
    for (const [accountType, uses] of [['business', 'fraud_prevention'], ['institution', 'membership']]) {
      const r = await status(403, call(ada, 'POST', '/api/data/me/onboarding', { accountType, person, representative, organization: { ...organization, intendedUses: [uses] } }));
      assert.equal(r.code, 'approval_required');
    }
    await status(403, call(ada, 'POST', '/api/data/organizations', { name, officialDomain: 'example.com', sector: 'Tech' }));
    assert.equal((await account(ada)).role, 'user');
    assert.equal((await sql`SELECT 1 FROM organizations WHERE owner_id = ${ada.id}`).length, 0);
  });
  await t('it needs a sign-in, and incomplete forms are refused with the field', async () => {
    await status(401, call(null, 'GET', MINE));
    for (const [field, value] of [['legalName', ''], ['category', 'bank'], ['country', ''], ['region', 'Atlantis'], ['email', 'x'], ['description', 'short'], ['phone', 'abc'], ['jobTitle', '']]) {
      assert.equal((await status(400, call(ada, 'POST', `${MINE}/submit`, { ...form, [field]: value }))).field, field);
    }
    assert.equal((await status(400, call(ada, 'POST', `${MINE}/submit`, { ...form, category: 'institution' }))).field, 'institutionCategory');
    assert.equal((await status(400, call(ada, 'POST', `${MINE}/submit`, { ...form, registrationScheme: 'none' }))).field, 'documents');
  });
  await t('a draft keeps unfinished answers and is not shown to administrators', async () => {
    const d = await status(200, call(ada, 'PUT', `${MINE}/draft`, { legalName: name, city: 'Ilorin' }));
    assert.equal(d.applications.length, 1);
    assert.equal(d.applications[0].status, 'draft');
    assert.equal(d.applications[0].city, 'Ilorin');
    assert.equal((await status(200, call(boss, 'GET', `${ADMIN}?q=${run}`))).total, 0);
    await status(404, call(boss, 'GET', `${ADMIN}/${d.applications[0].id}`));
  });
  await t('files: real type checked, private to the applicant and reviewers', async () => {
    await status(400, call(ada, 'POST', `${MINE}/documents`, { kind: 'registration', name: 'x.pdf', base64: Buffer.from('<script>').toString('base64') }));
    await status(400, call(ada, 'POST', `${MINE}/documents`, { kind: 'other', name: 'x.pdf', base64: pdf }));
    const d = await status(201, call(ada, 'POST', `${MINE}/documents`, { kind: 'registration', name: '../cert<b>.pdf', base64: pdf }));
    const doc = d.applications[0].documents[0];
    assert.ok(!/[<>/]/.test(doc.name));
    const mine = await fetchRaw(ada, 'GET', `${MINE}/documents/${doc.id}`);
    assert.equal(mine.status, 200);
    assert.equal(mine.headers.get('x-content-type-options'), 'nosniff');
    assert.match(mine.headers.get('content-disposition') ?? '', /^attachment/);
    await status(404, call(eve, 'GET', `${MINE}/documents/${doc.id}`));
    await status(404, call(eve, 'DELETE', `${MINE}/documents/${doc.id}`));
    for (let i = 0; i < 5; i++) await status(201, call(ada, 'POST', `${MINE}/documents`, { kind: 'supporting', name: `${i}.pdf`, base64: pdf }));
    await status(409, call(ada, 'POST', `${MINE}/documents`, { kind: 'supporting', name: '7.pdf', base64: pdf }));
    assert.equal(files.size, 6);
  });
  await t('submitting gives a reference, and a second request cannot be opened', async () => {
    const sent = await Promise.all([1, 2].map(() => call(ada, 'POST', `${MINE}/submit`, { ...form, status: 'approved', role: 'business' })));
    assert.deepEqual(sent.map((r) => r.status).sort(), [201, 409]);
    const a = await latest(ada);
    assert.equal(a.status, 'pending_review');
    assert.match(a.reference, /^ORG-[A-Z0-9]{8}$/);
    await status(409, call(ada, 'PUT', `${MINE}/draft`, form));
    await status(409, call(ada, 'POST', `${MINE}/documents`, { kind: 'supporting', name: 'late.pdf', base64: pdf }));
    assert.equal((await account(ada)).role, 'user');
    assert.equal((await status(200, call(eve, 'GET', MINE))).applications.length, 0);
    const bell = (await status(200, call(ada, 'GET', '/api/data/notifications'))).items;
    assert.ok(bell.some((n: { title: string }) => /received your organisation application/.test(n.title)));
  });
  await t('only reviewers see requests; search and filters work', async () => {
    const a = await latest(ada);
    await status(404, call(ada, 'GET', ADMIN));
    assert.equal((await status(200, call(support, 'GET', `${ADMIN}?q=${run}`))).total, 1, 'support can follow requests');
    await status(201, call(boss, 'POST', `${ADMIN}/${a.id}/notes`, { note: 'Reviewers only' }));
    assert.equal((await status(200, call(boss, 'GET', `${ADMIN}/${a.id}`))).request.notes.length, 1);
    assert.equal((await status(200, call(support, 'GET', `${ADMIN}/${a.id}`))).request.notes.length, 0, 'but not internal notes');
    await status(403, call(support, 'POST', `${ADMIN}/${a.id}/notes`, { note: 'No' }));
    await status(403, call(support, 'GET', `${ADMIN}/${a.id}/documents/${a.documents[0].id}`));
    await status(403, decide(support, ada, { decision: 'approve' }));
    const total = async (q: string) => (await status(200, call(boss, 'GET', `${ADMIN}?${q}`))).total;
    assert.equal(await total(`q=${run}`), 1);
    assert.equal(await total(`q=${a.reference.toLowerCase()}&category=business&status=queue`), 1);
    assert.equal(await total(`q=${run}&category=institution`), 0);
    assert.equal(await total(`q=${run}&status=rejected`), 0);
    assert.equal(await total(`q=${run}&to=2020-01-01`), 0);
    assert.equal(await total(`q=${run}&from=2020-01-01`), 1);
    assert.equal((await fetchRaw(boss, 'GET', `${ADMIN}/${a.id}/documents/${a.documents[0].id}`)).status, 200);
    assert.ok((await status(200, call(boss, 'GET', '/api/admin/notifications'))).notifications.some((n: { id: string }) => n.id === 'org_requests'));
  });
  await t('asking for more information lets the applicant edit and send again; notes stay internal', async () => {
    await status(200, decide(boss, ada, { decision: 'start_review' }));
    await status(400, decide(boss, ada, { decision: 'request_info' }));
    await status(200, decide(boss, ada, { decision: 'request_info', message: 'Please confirm the city.' }));
    const a = await latest(ada);
    const secret = `internal-${run}`;
    await status(201, call(boss, 'POST', `${ADMIN}/${a.id}/notes`, { note: secret }));
    const mine = await status(200, call(ada, 'GET', MINE));
    assert.equal(mine.applications[0].feedback, 'Please confirm the city.');
    assert.ok(!JSON.stringify(mine).includes(secret) && !JSON.stringify(mine).includes(boss.id));
    await status(409, decide(boss, ada, { decision: 'approve' }));
    await status(201, call(ada, 'POST', `${MINE}/submit`, { ...form, city: 'Offa' }));
    await status(409, call(boss, 'POST', `${ADMIN}/${a.id}/decision`, { version: a.version, decision: 'approve' })); // read an older version
  });
  await t('approval happens once and turns the same account into the owner', async () => {
    await sql`INSERT INTO audit_logs (id, actor_id, actor_email, action, target_type, target_id, details) VALUES (${`log_${run}`}, ${ada.id}, 'x@example.com', 'TEST', 'test', 'x', 'before')`;
    const both = await Promise.all([1, 2].map(() => decide(boss, ada, { decision: 'approve' })));
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], JSON.stringify(both.map((r) => r.json)));
    const orgs = await sql`SELECT * FROM organizations WHERE owner_id = ${ada.id}`;
    assert.equal(orgs.length, 1);
    assert.equal(orgs[0].name, name);
    assert.equal(orgs[0].verification_status, 'pending', 'verification stays a separate choice');
    assert.deepEqual(await account(ada), { role: 'business', account_type: 'business', org_id: orgs[0].id });
    const list = (await status(200, call(ada, 'GET', '/api/data/organizations'))).organizations;
    assert.equal(list[0].role, 'owner');
    const p = (await status(200, call(ada, 'POST', '/api/data/me/sync'))).profile;
    assert.ok(['verify', 'history', 'organization'].every((f) => p.features.includes(f)));
    assert.equal((await sql`SELECT 1 FROM audit_logs WHERE id = ${`log_${run}`}`).length, 1);
    assert.equal((await sql`SELECT 1 FROM admin_audit_logs WHERE action = 'ORG_REQUEST_APPROVE' AND target_id = ${(await latest(ada)).id} AND result = 'success'`).length, 1);
    await status(409, call(ada, 'POST', `${MINE}/submit`, form)); // already an organisation
  });
  await t('an invited team member still cannot create their own organisation', async () => {
    const { org_id } = await account(ada);
    await sql`INSERT INTO organization_members (org_id, user_id, email, member_role) VALUES (${org_id}, ${member.id}, 'm@example.com', 'analyst')`;
    await status(403, call(member, 'POST', '/api/data/organizations', { name: 'Mine', officialDomain: 'mine.example.com', sector: 'Tech' }));
    assert.equal((await account(member)).role, 'user');
  });
  await t('a rejection needs a reason, and the waiting time is enforced', async () => {
    await status(201, call(eve, 'POST', `${MINE}/submit`, { ...form, legalName: `${name} Eve` }));
    await status(400, decide(boss, eve, { decision: 'reject' }));
    await status(200, decide(boss, eve, { decision: 'reject', message: 'The number does not match.' }));
    const mine = await status(200, call(eve, 'GET', MINE));
    assert.equal(mine.applications[0].status, 'rejected');
    assert.equal(mine.applications[0].feedback, 'The number does not match.');
    assert.equal((await account(eve)).role, 'user');
    const { getSettings } = await import('../src/server/settings.ts');
    const s = await getSettings(); // the cached copy the Worker reads
    const before = s.org_application_wait_days;
    s.org_application_wait_days = 7;
    try {
      assert.equal((await status(403, call(eve, 'PUT', `${MINE}/draft`, form))).code, 'wait');
    } finally {
      s.org_application_wait_days = before;
    }
    if (before === 0) await status(200, call(eve, 'PUT', `${MINE}/draft`, form));
  });
  await t('withdrawing closes the request', async () => {
    await status(200, call(eve, 'POST', `${MINE}/withdraw`));
    assert.equal((await latest(eve)).status, 'withdrawn');
    await status(409, call(eve, 'POST', `${MINE}/withdraw`));
  });
  await t('an issuing institution without a number applies with a document and can be verified on approval', async () => {
    await status(201, call(inst, 'POST', `${MINE}/documents`, { kind: 'authority', name: 'letter.pdf', base64: pdf }));
    await status(201, call(inst, 'POST', `${MINE}/submit`, { ...form, legalName: `${name} College`, category: 'issuing_institution', institutionCategory: 'college', registrationScheme: 'none', registrationNumber: '', website: '' }));
    await status(200, decide(boss, inst, { decision: 'approve', verified: true }));
    const [o] = await sql`SELECT o.account_category, o.verification_status, o.org_type, i.category FROM organizations o JOIN institution_profiles i ON i.org_id = o.id WHERE o.owner_id = ${inst.id}`;
    assert.deepEqual({ ...o }, { account_category: 'institution', verification_status: 'verified', org_type: 'educational_institution', category: 'college' });
    assert.equal((await account(inst)).account_type, 'institution');
  });
  await t('administrators cannot approve their own request', async () => {
    await status(201, call(boss, 'POST', `${MINE}/submit`, { ...form, legalName: `${name} Boss` }));
    await status(403, decide(boss, boss, { decision: 'approve' }));
    assert.equal((await latest(boss)).status, 'pending_review');
  });
} finally {
  await sql`UPDATE app_users SET org_id = NULL WHERE id = ANY(${users})`;
  await sql`DELETE FROM organization_applications WHERE user_id = ANY(${users})`;
  await sql`DELETE FROM organizations WHERE owner_id = ANY(${users})`;
  await finish();
}
