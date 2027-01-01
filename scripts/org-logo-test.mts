/**
 * An organisation's logo: who may send one, what counts as one, and that the
 * public never sees a picture ChekueIT did not approve (npm run test:org-logo).
 * Uses the database in .env; removes what it creates.
 */
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { call, fetchRaw, files, finish, makeAdmin, run, sql, t, tidy, user, type User } from './lib/worker-harness.mts';

const crc = (b: Buffer) => {
  let c = ~0;
  for (const x of b) {
    c ^= x;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return ~c >>> 0;
};
const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc(body), body.length + 4);
  return out;
};
/** A real grey picture; `shade` makes each one different. */
const png = (w: number, h: number, shade = 100) => {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  const rows = Buffer.alloc((w + 1) * h, shade);
  for (let y = 0; y < h; y++) rows[y * (w + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
};

const [owner, ana, out, boss, helper] = await Promise.all(['owner', 'ana', 'out', 'boss', 'helper'].map(user)) as [User, User, User, User, User];
await Promise.all([makeAdmin(boss, 'SUPER_ADMIN'), makeAdmin(helper, 'SUPPORT_ADMIN')]);
const org = `org_logo${run}`;
const own = `org_logoown${run}`;
await sql`INSERT INTO organizations (id, name, official_domain, sector, owner_id, verification_status) VALUES (${org}, ${`Logo College ${run}`}, 'logo.example', 'Education', ${owner.id}, 'pending'), (${own}, 'Own Org', 'own.example', 'Education', ${boss.id}, 'verified')`;
await sql`INSERT INTO organization_members (org_id, user_id, email, member_role) VALUES (${org}, ${owner.id}, 'o@example.com', 'owner'), (${org}, ${ana.id}, 'a@example.com', 'analyst'), (${own}, ${boss.id}, 'b@example.com', 'owner')`;

const want = async (status: number, r: Promise<{ status: number; json: any }>) => {
  const x = await r;
  assert.equal(x.status, status, `${x.status} ${JSON.stringify(x.json)}`);
  return x.json;
};
const at = `/api/data/org/${org}`;
const send = (u: User | null, picture: Buffer, id = org) => call(u, 'PUT', `/api/data/org/${id}/logo`, { base64: picture.toString('base64') });
const decide = (u: User, decision: string, logoId: unknown, id = org, more = {}) => call(u, 'POST', `/api/admin/organizations/${id}/logo`, { decision, logoId, reason: 'Checked with their website', ...more });
const row = async (id = org) => (await sql`SELECT * FROM organizations WHERE id = ${id}`)[0]!;
const shown = async (): Promise<string | null> => (await want(200, call(null, 'GET', `/api/issuers/${org}`))).issuer.logo;
const bytesAt = async (path: string, u: User | null = null) => {
  const r = await fetchRaw(u, 'GET', path);
  assert.equal(r.status, 200, `${path} ${r.status}`);
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  return Buffer.from(await r.arrayBuffer());
};
const stored = () => [...files.keys()].filter((k) => k.startsWith(`logos/${org}/`)).length;
const [first, second, third] = [png(128, 64, 40), png(256, 256, 120), png(64, 64, 200)];

try {
  await t('only the owner of a verified organisation can send a logo', async () => {
    await want(409, send(owner, first));
    await sql`UPDATE organizations SET verification_status = 'verified' WHERE id = ${org}`;
    await want(401, send(null, first));
    await want(404, send(out, first));
    await want(403, send(ana, first));
    assert.equal(stored(), 0);
  });

  await t('only a PNG of 64 to 256 pixels is accepted', async () => {
    const script = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const cut = first.subarray(0, 20);
    for (const bad of [Buffer.alloc(0), script, cut, png(300, 64), png(40, 40), Buffer.concat([first, Buffer.alloc(300 * 1024)]), Buffer.from([0xff, 0xd8, 0xff, ...Array(60).fill(0)])]) await want(400, send(owner, bad));
    assert.equal(stored(), 0);
  });

  await t('a new logo waits: the team and staff see it, the public does not', async () => {
    await want(201, send(owner, first));
    const waiting = String((await row()).logo_waiting_id);
    assert.equal(await shown(), null);
    assert.equal((await fetchRaw(null, 'GET', `/api/issuers/${org}/logo/${waiting}`)).status, 404);
    assert.equal((await fetchRaw(out, 'GET', `${at}/logo/waiting`)).status, 404);
    assert.deepEqual(await bytesAt(`${at}/logo/waiting`, ana), first);
    assert.deepEqual(await bytesAt(`/api/admin/organizations/${org}/logo/waiting`, boss), first);
    const queue = await want(200, call(boss, 'GET', `/api/admin/organizations?logo=1&q=${run}`));
    assert.deepEqual(queue.organizations.map((o: any) => o.id), [org]);
    const news = await want(200, call(boss, 'GET', '/api/admin/notifications'));
    assert.ok(JSON.stringify(news).includes('org_logos'));
  });

  await t('approval needs the permission, a reason, the picture that was on screen and another person', async () => {
    const old = String((await row()).logo_waiting_id);
    await want(403, decide(helper, 'approve', old));
    await want(400, decide(boss, 'approve', old, org, { reason: '' }));
    await want(400, decide(boss, 'toString', old));
    await want(201, send(owner, second)); // sent while the reviewer looked at the first one
    assert.equal(stored(), 1, 'the replaced file is gone');
    await want(409, decide(boss, 'approve', old));
    assert.equal(await shown(), null);
    await want(201, send(boss, first, own));
    await want(403, decide(boss, 'approve', (await row(own)).logo_waiting_id, own));
  });

  await t('approved: the page and the search show it, and a later one waits behind it', async () => {
    await want(200, decide(boss, 'approve', (await row()).logo_waiting_id));
    const url = (await shown())!;
    assert.deepEqual(await bytesAt(url), second);
    const found = await want(200, call(null, 'GET', `/api/issuers?q=${run}`));
    assert.equal(found.issuers[0].logo, url);
    await want(201, send(owner, third));
    assert.equal(await shown(), url);
    assert.equal(stored(), 2);
    const waiting = (await row()).logo_waiting_id;
    await want(200, decide(boss, 'refuse', waiting, org, { reason: 'This is the logo of a bank', staffNote: 'secret note' }));
    assert.equal(await shown(), url);
    assert.equal(stored(), 1);
    const s = await want(200, call(owner, 'GET', `${at}/settings`));
    assert.equal(s.organization.logoRefusedReason, 'This is the logo of a bank');
    assert.ok(!JSON.stringify(s).includes('secret note'));
    const [n] = await sql`SELECT title, body FROM notifications WHERE user_id = ${owner.id} AND title = 'Your logo was not approved'`;
    assert.ok(String(n!.body).includes('logo of a bank') && !String(n!.body).includes('secret'));
  });

  await t('two logos sent at once leave one waiting and no lost file', async () => {
    const r = await Promise.all([send(owner, first), send(owner, third)]);
    assert.deepEqual(r.map((x) => x.status), [201, 201]);
    assert.equal(stored(), 2); // the live one and one that waits
    assert.ok(files.has(`logos/${org}/${(await row()).logo_waiting_id}.png`));
  });

  await t('suspended: the logo is hidden and nothing can be sent or approved', async () => {
    const url = (await shown())!;
    await sql`UPDATE organizations SET verification_status = 'suspended' WHERE id = ${org}`;
    assert.equal((await fetchRaw(null, 'GET', url)).status, 404);
    await want(403, send(owner, first));
    await want(409, decide(boss, 'approve', (await row()).logo_waiting_id));
    await sql`UPDATE organizations SET verification_status = 'verified' WHERE id = ${org}`;
    assert.deepEqual(await bytesAt(url), second);
  });

  await t('staff can take a logo down, and the owner can remove theirs', async () => {
    const url = (await shown())!;
    await want(200, decide(boss, 'take_down', (await row()).logo_id));
    assert.equal(await shown(), null);
    assert.equal((await fetchRaw(null, 'GET', url)).status, 404);
    await want(403, call(ana, 'DELETE', `${at}/logo`));
    await want(200, call(owner, 'DELETE', `${at}/logo`));
    await want(404, call(owner, 'DELETE', `${at}/logo`));
    assert.equal(stored(), 0);
    const done = (await sql`SELECT action FROM admin_audit_logs WHERE target_id = ${org} AND result = 'success' ORDER BY created_at`).map((x) => x.action);
    assert.deepEqual(done, ['ORG_LOGO_APPROVE', 'ORG_LOGO_REFUSE', 'ORG_LOGO_TAKE_DOWN']);
    const team = (await want(200, call(owner, 'GET', `${at}/activity`))).items;
    for (const a of ['ORG_LOGO_SENT', 'ORG_LOGO_REMOVED', 'ORG_LOGO_APPROVE']) assert.ok(team.some((x: any) => x.action === a), a);
  });
} finally {
  await tidy(async () => {
    await sql`DELETE FROM audit_logs WHERE org_id = ANY(${[org, own]})`;
    await sql`DELETE FROM organizations WHERE id = ANY(${[org, own]})`;
  });
}
await finish();
