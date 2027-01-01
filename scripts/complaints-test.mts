/**
 * Complaints from the first message to closing, through the real API, with a
 * separate account for each role (npm run test:complaints).
 * Uses the development database in .env.
 */
import assert from 'node:assert/strict';
import { call, fetchRaw, files, finish, makeAdmin, run, sql, t, user, type User } from './lib/worker-harness.mts';

const { runComplaintTimers } = await import('../src/server/complaints.ts');
const [ann, bea, sam, sue, bill, sec, viewer, boss] = (await Promise.all(['ann', 'bea', 'sam', 'sue', 'bill', 'sec', 'viewer', 'boss'].map(user))) as User[];
await Promise.all([makeAdmin(sam, 'SUPPORT_ADMIN'), makeAdmin(sue, 'SUPPORT_ADMIN'), makeAdmin(bill, 'BILLING_ADMIN'), makeAdmin(sec, 'SECURITY_ADMIN'), makeAdmin(viewer, 'ADMIN'), makeAdmin(boss, 'SUPER_ADMIN')]);

const MINE = '/api/data/complaints', STAFF = '/api/admin/complaints', DEV = '/api/admin/developer-queue';
const SECRET = `internal-${run}`; // appears in every internal text; must never reach the customer
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('picture')]).toString('base64');
const form = { category: 'technical', feature: 'document_check', priority: 'high', subject: `Upload fails ${run}`, description: 'The document check stops at 40% every time.' };
const ok = async (u: User, method: string, path: string, body?: unknown, status = 200) => {
  const r = await call(u, method, path, body);
  assert.equal(r.status, status, `${method} ${path}: ${JSON.stringify(r.json)}`);
  return r.json;
};
const send = async (u: User, extra: object = {}) => (await ok(u, 'POST', MINE, { ...form, ...extra }, 201)).complaint.id as string;
const bell = async (u: User, id: string) => (await sql`SELECT title, page FROM notifications WHERE user_id = ${u.id} AND dedupe_key LIKE ${`complaint:${id}%`} ORDER BY created_at`).map((n) => String(n.title));
const state = async (id: string) => (await sql`SELECT * FROM complaints WHERE id = ${id}`)[0]!;
const statuses = async (u: User, list: Array<[string, string, unknown?]>) => Promise.all(list.map(async ([m, p, b]) => (await call(u, m, p, b)).status));

let id = '', pay = '', priv = '', esc = '', annFile = '', secretFile = '', adminEsc = '';
const tickets: string[] = [];
try {
  await t('a complaint needs a signed-in person and complete answers', async () => {
    assert.equal((await call(null, 'POST', MINE, form)).status, 401);
    for (const [bad, field] of [[{ category: 'x' }, 'category'], [{ feature: 'x' }, 'feature'], [{ priority: 'urgent' }, 'priority'], [{ subject: 'a' }, 'subject'], [{ description: 'short' }, 'description']] as const) {
      const r = await call(ann, 'POST', MINE, { ...form, ...bad });
      assert.deepEqual([r.status, r.json.field], [400, field]);
    }
  });
  await t('sending one gives a reference, records the account and tells the right staff', async () => {
    id = await send(ann);
    const c = (await ok(ann, 'GET', `${MINE}/${id}`)).complaint;
    assert.match(c.reference, /^CMP-[A-Z2-9]{8}$/);
    assert.deepEqual([c.status, c.canReply, c.history.map((h: { status: string }) => h.status)], ['submitted', true, ['submitted']]);
    assert.equal((await state(id)).user_id, ann.id);
    assert.deepEqual(await bell(ann, id), ['We received your complaint']);
    assert.deepEqual([await bell(sam, id), await bell(sue, id), await bell(viewer, id), await bell(boss, id), await bell(bill, id)], [['New complaint'], ['New complaint'], ['New complaint'], [], []]);
    [pay, priv] = await Promise.all([send(ann, { category: 'payment', feature: 'billing' }), send(bea, { category: 'security_privacy', feature: 'sign_in' })]);
    assert.deepEqual([await bell(bill, pay), await bell(sec, pay), await bell(sec, priv), await bell(bill, priv)], [['New complaint'], [], ['New complaint'], []]);
  });
  await t('files: the real type is checked, and only the owner and staff in scope can open them', async () => {
    assert.equal((await call(ann, 'POST', `${MINE}/${id}/files`, { name: 'x.png', base64: Buffer.from('<script>').toString('base64') })).status, 400);
    assert.equal((await call(ann, 'POST', `${MINE}/${id}/files`, { name: 'x.png', base64: Buffer.alloc(10 * 1024 * 1024 + 1, 1).toString('base64') })).status, 400);
    annFile = (await ok(ann, 'POST', `${MINE}/${id}/files`, { name: 'screen shot.png', base64: PNG }, 201)).complaint.files[0].id;
    const res = await fetchRaw(ann, 'GET', `${MINE}/${id}/files/${annFile}`);
    assert.deepEqual([res.status, res.headers.get('cache-control'), res.headers.get('x-content-type-options')], [200, 'no-store', 'nosniff']);
    const got = await Promise.all([fetchRaw(bea, 'GET', `${MINE}/${id}/files/${annFile}`), fetchRaw(sam, 'GET', `${STAFF}/${id}/files/${annFile}`), fetchRaw(bill, 'GET', `${STAFF}/${id}/files/${annFile}`), fetchRaw(null, 'GET', `${MINE}/${id}/files/${annFile}`)]);
    assert.deepEqual(got.map((r) => r.status), [404, 200, 404, 401]);
    assert.ok([...files.keys()].every((k) => k.startsWith('complaints/cmp_')));
  });
  await t('response times: the median of the answered, the unanswered apart, and each role its own category', async () => {
    const before = await ok(sam, 'GET', `${STAFF}/response-times?days=7`);
    const secBefore = await ok(sec, 'GET', `${STAFF}/response-times?days=7`);
    const { responseTimes } = await import('../src/server/complaints.ts');
    // Its own category makes the figures its own: nothing else in this run is a privacy complaint yet.
    const made = await Promise.all([0, 1, 2].map(() => send(bea, { category: 'security_privacy' })));
    await sql`UPDATE complaints SET created_at = now() - interval '5 days' WHERE id = ANY(${made}::text[])`;
    await Promise.all(made.slice(0, 2).map((c, i) => sql`INSERT INTO complaint_messages (complaint_id, from_staff, body, created_at) VALUES (${c}, true, 'Hello', now() - interval '5 days' + make_interval(hours => ${i ? 30 : 2}))`));
    const after = await ok(sec, 'GET', `${STAFF}/response-times?days=7`);
    assert.deepEqual(['received', 'answered', 'answeredWithinDay', 'unanswered'].map((k) => after[k] - secBefore[k]), [3, 2, 1, 1]);
    assert.ok(after.oldestUnansweredMinutes >= 5 * 1440 - 1);
    if (!secBefore.answered) assert.equal(after.firstReplyMinutes, 16 * 60);
    assert.equal((await ok(sam, 'GET', `${STAFF}/response-times?days=7`)).received - before.received >= 3, true);
    assert.equal((await ok(bill, 'GET', `${STAFF}/response-times?days=7`)).received, (await responseTimes({ uid: bill.id, role: 'BILLING_ADMIN' }, 7)).received);
    assert.equal((await call(bea, 'GET', `${STAFF}/response-times`)).status, 404);
    await sql`DELETE FROM complaints WHERE id = ANY(${made}::text[])`;
  });
  await t('another customer cannot see, answer, confirm or reopen it', async () => {
    assert.deepEqual(await statuses(bea, [['GET', `${MINE}/${id}`], ['POST', `${MINE}/${id}/messages`, { message: 'hello' }], ['POST', `${MINE}/${id}/files`, { base64: PNG }], ['POST', `${MINE}/${id}/confirm`], ['POST', `${MINE}/${id}/reopen`, { message: 'hello' }]]), [404, 404, 404, 404, 404]);
    assert.ok(!(await ok(bea, 'GET', MINE)).complaints.some((c: { id: string }) => c.id === id));
    assert.deepEqual(await statuses(ann, [['GET', STAFF], ['GET', `${STAFF}/${id}`], ['GET', DEV]]), [404, 404, 404], 'customers do not learn that staff pages exist');
  });
  await t('billing and security admins reach only their own category, and cannot decide', async () => {
    const ids = async (u: User) => (await ok(u, 'GET', `${STAFF}?q=${run}&limit=100`)).complaints.map((c: { id: string }) => c.id).sort();
    assert.deepEqual(await ids(sam), [id, pay, priv].sort());
    assert.deepEqual(await ids(viewer), [id, pay, priv].sort());
    assert.deepEqual([await ids(bill), await ids(sec)], [[pay], [priv]]);
    assert.deepEqual(await statuses(bill, [['GET', `${STAFF}/${pay}`], ['GET', `${STAFF}/${id}`], ['GET', `${STAFF}/${priv}`], ['POST', `${STAFF}/${priv}/notes`, { kind: 'support', note: 'hello' }]]), [200, 404, 404, 404]);
    assert.deepEqual(await statuses(sec, [['GET', `${STAFF}/${priv}`], ['GET', `${STAFF}/${pay}`]]), [200, 404]);
    // Ann also has a technical complaint: billing is not told about it under "previous".
    assert.deepEqual((await ok(bill, 'GET', `${STAFF}/${pay}`)).complaint.previous, []);
    assert.equal((await ok(sam, 'GET', `${STAFF}/${pay}`)).complaint.previous.length, 1);
    for (const u of [bill, sec]) {
      const c = u === bill ? pay : priv;
      assert.deepEqual(await statuses(u, [['POST', `${STAFF}/${c}/messages`, { message: 'hello' }], ['POST', `${STAFF}/${c}/action`, { action: 'start' }], ['PATCH', `${STAFF}/${c}`, { priority: 'low' }], ['POST', `${STAFF}/${c}/assign`, { to: u.id }], ['POST', `${STAFF}/${c}/escalate`, {}], ['GET', DEV]]), [403, 403, 403, 403, 403, 403]);
      await ok(u, 'POST', `${STAFF}/${c}/notes`, { kind: 'support', note: `${SECRET} looked at it` }, 201);
    }
  });
  await t('support acknowledges, sets priority, tags and assigns; each is in the history', async () => {
    await ok(sam, 'POST', `${STAFF}/${id}/action`, { action: 'start' });
    await ok(sam, 'PATCH', `${STAFF}/${id}`, { priority: 'urgent', tags: ['Upload', 'upload', SECRET] });
    assert.equal((await call(sam, 'POST', `${STAFF}/${id}/assign`, { to: bill.id })).status, 400, 'only people who handle complaints');
    const c = (await ok(sam, 'POST', `${STAFF}/${id}/assign`, { to: sue.id })).complaint;
    assert.deepEqual([c.status, c.priority, c.tags, c.assigneeId], ['under_review', 'urgent', ['upload', SECRET], sue.id]);
    const e = c.events.map((x: { type: string }) => x.type);
    for (const type of ['submitted', 'file_added', 'assigned', 'status_changed', 'priority_changed', 'tags_changed']) assert.ok(e.includes(type), type);
    assert.ok((await bell(sue, id)).includes('A complaint was assigned to you'));
    assert.ok((await bell(ann, id)).includes('We are looking into your complaint'));
    await ok(sam, 'PATCH', `${STAFF}/${id}`, { priority: 'urgent' });
    assert.equal((await sql`SELECT 1 FROM complaint_events WHERE complaint_id = ${id} AND type = 'priority_changed'`).length, 1, 'no history for a change that changes nothing');
  });
  await t('questions and answers stay on the same complaint', async () => {
    await ok(sue, 'POST', `${STAFF}/${id}/messages`, { message: 'Which browser do you use?', ask: true }, 201);
    let c = (await ok(ann, 'GET', `${MINE}/${id}`)).complaint;
    assert.deepEqual([c.status, c.unread, c.messages.at(-1).fromSupport], ['awaiting_user', true, true]);
    assert.equal((await ok(ann, 'GET', `${MINE}/${id}`)).complaint.unread, false);
    c = (await ok(ann, 'POST', `${MINE}/${id}/messages`, { message: 'Chrome on Android.' }, 201)).complaint;
    assert.deepEqual([c.status, c.messages.length], ['under_review', 2]);
    assert.ok((await bell(sue, id)).includes('New reply to a complaint'));
    assert.ok(!(await bell(sam, id)).includes('New reply to a complaint'), 'only the person it is assigned to');
    assert.ok((await bell(ann, id)).includes('Support needs more information from you'));
  });
  await t('only the Super admin is the developer, and gets the escalation', async () => {
    assert.equal((await call(sue, 'POST', `${STAFF}/${id}/escalate`, { summary: 'x' })).status, 400);
    const ticket = { summary: `${SECRET} worker stops at 40%`, description: `${SECRET} the upload worker stops responding`, steps: '1. Upload a PDF', expected: 'A result', actual: 'Nothing', feature: 'document_check', environment: 'Chrome 143, Android 15', errorDetails: 'TypeError: x', severity: 'high', impact: 'Nobody can check documents', files: [annFile] };
    // Two people pressing it together make one ticket.
    const both = await Promise.all([call(sue, 'POST', `${STAFF}/${id}/escalate`, ticket), call(sam, 'POST', `${STAFF}/${id}/escalate`, ticket)]);
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
    const c = (await ok(sue, 'GET', `${STAFF}/${id}`)).complaint;
    esc = c.escalations[0].id;
    assert.deepEqual([c.status, c.devStatus, c.escalations.length, c.escalations[0].severity], ['escalated', 'received', 1, 'high']);
    assert.deepEqual(await bell(boss, esc), ['A complaint was escalated to you']);
    assert.deepEqual([await bell(viewer, esc), await bell(bill, esc)], [[], []]);
    for (const u of [sue, bill, sec, viewer]) assert.deepEqual(await statuses(u, [['GET', DEV], ['GET', `${DEV}/${esc}`], ['POST', `${DEV}/${esc}/progress`, { status: 'investigating' }]]), [403, 403, 403]);
    const d = (await ok(boss, 'GET', `${DEV}/${esc}`)).ticket;
    assert.deepEqual([d.steps, d.environment, d.errorDetails, d.files.length], [ticket.steps, ticket.environment, ticket.errorDetails, 1]);
  });
  await t('support keeps talking to the customer while the developer works', async () => {
    await ok(boss, 'POST', `${DEV}/${esc}/accept`);
    assert.equal((await call(boss, 'POST', `${DEV}/${esc}/accept`)).status, 409);
    await ok(boss, 'POST', `${DEV}/${esc}/progress`, { status: 'investigating' });
    assert.equal((await state(id)).status, 'in_development');
    await ok(boss, 'POST', `${DEV}/${esc}/notes`, { note: `${SECRET} which file size?`, ask: true });
    assert.ok((await bell(sue, id)).includes('A developer needs more information'));
    await ok(sue, 'POST', `${STAFF}/${id}/messages`, { message: 'How large was the file?', ask: true }, 201);
    const c = (await ok(ann, 'POST', `${MINE}/${id}/messages`, { message: '9 MB' }, 201)).complaint;
    assert.equal(c.status, 'in_development', 'the answer goes back to where the work is');
    await ok(sue, 'POST', `${STAFF}/${id}/notes`, { kind: 'developer', note: `${SECRET} it was 9 MB` }, 201);
    assert.ok((await bell(boss, esc)).includes('Support wrote about an escalated complaint'));
    await ok(sue, 'POST', `${STAFF}/${id}/notes`, { kind: 'support', note: `${SECRET} support only` }, 201);
    assert.deepEqual((await ok(boss, 'GET', `${DEV}/${esc}`)).ticket.notes.length, 2);
  });
  await t('a fix does not resolve anything: support has to test it and tell the customer', async () => {
    assert.equal((await call(boss, 'POST', `${DEV}/${esc}/progress`, { status: 'fix_implemented' })).json.field, 'fixSummary');
    await ok(boss, 'POST', `${DEV}/${esc}/progress`, { status: 'fix_implemented', fixSummary: `${SECRET} raised the limit`, deployment: `${SECRET} live since noon` });
    assert.equal((await state(id)).status, 'in_development');
    assert.equal((await call(sue, 'POST', `${STAFF}/${id}/action`, { action: 'resolve', message: 'It works now.', tested: true })).status, 409, 'the developer still has it');
    await ok(boss, 'POST', `${DEV}/${esc}/return`, { note: `${SECRET} please test a 9 MB file` });
    assert.equal((await state(id)).status, 'awaiting_verification');
    assert.ok((await bell(sue, id)).includes('A fix is ready for you to test'));
    assert.equal((await call(boss, 'POST', `${DEV}/${esc}/progress`, { status: 'blocked' })).status, 409);
    assert.equal((await call(sue, 'POST', `${STAFF}/${id}/action`, { action: 'resolve', message: 'It works now.' })).json.field, 'tested');
    assert.equal((await call(sue, 'POST', `${STAFF}/${id}/action`, { action: 'resolve', tested: true })).json.field, 'message');
    await ok(sue, 'POST', `${STAFF}/${id}/action`, { action: 'resolve', message: 'We raised the limit. Please try again.', tested: true });
    const c = (await ok(ann, 'GET', `${MINE}/${id}`)).complaint;
    assert.deepEqual([c.status, c.canConfirm, c.canReopen, c.canReply, typeof c.closesAtIso], ['resolved', true, true, false, 'string']);
    assert.ok((await bell(ann, id)).includes('Your complaint was marked as resolved'));
    assert.equal((await call(sue, 'POST', `${STAFF}/${id}/action`, { action: 'close' })).status, 409, 'the customer gets time to answer');
  });
  await t('the customer reopens, it can go back to the developer, and they confirm in the end', async () => {
    assert.equal((await call(ann, 'POST', `${MINE}/${id}/messages`, { message: 'hello' })).status, 409);
    await ok(ann, 'POST', `${MINE}/${id}/reopen`, { message: 'It still stops.' });
    const s = await state(id);
    assert.deepEqual([s.status, s.reopen_count, s.resolved_at], ['reopened', 1, null]);
    assert.ok((await bell(sue, id)).includes('Complaint reopened'));
    await ok(sue, 'POST', `${STAFF}/${id}/escalate`, { summary: 'Still stops', description: 'The same problem is back.', feature: 'document_check', severity: 'high' }, 201);
    const c = (await ok(sue, 'POST', `${STAFF}/${id}/recall`, { note: 'It was the network after all.' })).complaint;
    tickets.push(...c.escalations.map((e: { id: string }) => e.id));
    assert.deepEqual([c.status, c.escalations.length], ['under_review', 2]);
    await ok(sue, 'POST', `${STAFF}/${id}/action`, { action: 'resolve', message: 'Your network was blocking it.', tested: true });
    const both = await Promise.all([call(ann, 'POST', `${MINE}/${id}/confirm`), call(ann, 'POST', `${MINE}/${id}/confirm`)]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await state(id)).status, 'closed');
    assert.equal((await sql`SELECT count(DISTINCT reference)::int AS n FROM complaints WHERE user_id = ${ann.id} AND category = 'technical'`)[0]!.n, 1, 'one ticket all along');
  });
  await t('nothing internal ever reaches the customer', async () => {
    await ok(sue, 'POST', `${STAFF}/${pay}/files`, { name: `${SECRET}.png`, base64: PNG }, 201);
    secretFile = (await ok(sue, 'GET', `${STAFF}/${pay}`)).complaint.files[0].id;
    assert.equal((await fetchRaw(ann, 'GET', `${MINE}/${pay}/files/${secretFile}`)).status, 404);
    await ok(sue, 'POST', `${STAFF}/${pay}/files`, { name: 'receipt.png', base64: PNG, visibleToCustomer: true }, 201);
    const seen = await Promise.all([fetchRaw(ann, 'GET', MINE), fetchRaw(ann, 'GET', `${MINE}/${id}`), fetchRaw(ann, 'GET', `${MINE}/${pay}`), fetchRaw(ann, 'GET', '/api/data/me/export'), fetchRaw(ann, 'GET', '/api/data/notifications')]);
    for (const r of seen) {
      const text = await r.text();
      assert.equal(r.status, 200);
      assert.ok(text.includes('CMP-') && !text.includes(SECRET), 'internal text leaked');
      for (const s of [sam, sue, bill, boss]) assert.ok(!text.includes(s.id), 'staff id leaked');
      for (const n of ['Test sue', 'Test sam', 'Test boss', 'Test bill', 'escalation', 'storage_key']) assert.ok(!text.includes(n), n);
    }
  });
  await t('history, messages and notes cannot be changed, not even in the database', async () => {
    for (const q of [`UPDATE complaint_events SET type = 'x_x' WHERE complaint_id = $1`, `DELETE FROM complaint_events WHERE complaint_id = $1`, `UPDATE complaint_messages SET body = 'x' WHERE complaint_id = $1`, `DELETE FROM complaint_notes WHERE complaint_id = $1`, `UPDATE complaints SET reference = 'CMP-AAAAAAAA' WHERE id = $1`])
      await assert.rejects(sql.query(q, [id]), /append-only|keeps its reference/, q);
    const c = (await ok(sue, 'GET', `${STAFF}/${id}`)).complaint;
    for (const type of ['escalated', 'dev_accepted', 'dev_status', 'dev_question', 'dev_returned', 'dev_recalled', 'support_message', 'customer_reply', 'support_note', 'developer_note']) assert.ok(c.events.some((e: { type: string; actor: string; role: string; atIso: string }) => e.type === type && e.actor && e.role && e.atIso), type);
    assert.ok((await sql`SELECT 1 FROM admin_audit_logs WHERE target_id = ${id} AND action = 'COMPLAINT_ESCALATE'`).length === 2);
  });
  await t('an admin can do it all when no support admin is around', async () => {
    const mine = await send(bea, { subject: `Admin handles ${run}` });
    assert.deepEqual(await bell(viewer, mine), ['New complaint']);
    let c = (await ok(viewer, 'POST', `${STAFF}/${mine}/messages`, { message: 'Which file was it?', ask: true }, 201)).complaint;
    assert.deepEqual([c.status, c.assigneeId], ['awaiting_user', viewer.id]);
    await ok(bea, 'POST', `${MINE}/${mine}/messages`, { message: 'My certificate.' }, 201);
    assert.ok((await bell(viewer, mine)).includes('New reply to a complaint'));
    c = (await ok(viewer, 'POST', `${STAFF}/${mine}/escalate`, { summary: 'Certificate check fails', description: 'The check stops for certificates.', feature: 'document_check', severity: 'medium' }, 201)).complaint;
    assert.deepEqual([c.status, await bell(boss, c.escalations[0].id)], ['escalated', ['A complaint was escalated to you']]);
    adminEsc = c.escalations[0].id;
    await ok(viewer, 'POST', `${STAFF}/${mine}/messages`, { message: 'Our technical team is on it.' }, 201);
    await ok(boss, 'POST', `${DEV}/${adminEsc}/return`, { note: 'It was a damaged file.' });
    assert.ok((await bell(viewer, mine)).includes('A developer returned a complaint'));
    await ok(viewer, 'POST', `${STAFF}/${mine}/action`, { action: 'resolve', message: 'The file was damaged.' });
  });
  await Promise.all([
  t('the closing policy: resolved ones close by themselves, and old ones cannot be reopened', async () => {
    await ok(sam, 'POST', `${STAFF}/${priv}/action`, { action: 'resolve', message: 'Your account is safe.' });
    assert.equal((await runComplaintTimers([priv])).closed, 0);
    await sql`UPDATE complaints SET resolved_at = now() - interval '8 days' WHERE id = ${priv}`;
    assert.equal((await runComplaintTimers([priv])).closed, 1);
    assert.equal((await runComplaintTimers([priv])).closed, 0);
    let c = (await ok(bea, 'GET', `${MINE}/${priv}`)).complaint;
    assert.deepEqual([c.status, c.canReopen], ['closed', true]);
    await sql`UPDATE complaints SET closed_at = now() - interval '31 days' WHERE id = ${priv}`;
    c = (await ok(bea, 'GET', `${MINE}/${priv}`)).complaint;
    assert.equal(c.canReopen, false);
    assert.equal((await call(bea, 'POST', `${MINE}/${priv}/reopen`, { message: 'Again please' })).status, 409);
  }),
  t('support is reminded once of a complaint nobody answers', async () => {
    const waiting = await send(bea, { subject: `Waiting ${run}` });
    assert.equal((await runComplaintTimers([waiting])).reminded, 0);
    await sql`UPDATE complaints SET last_user_at = now() - interval '25 hours' WHERE id = ${waiting}`;
    await runComplaintTimers([waiting]);
    await runComplaintTimers([waiting]);
    assert.equal((await bell(sam, waiting)).filter((x) => x === 'A complaint has waited more than a day').length, 1);
    assert.ok((await bell(viewer, waiting)).includes('A complaint has waited more than a day'));
  }),
  t('the same problem from other people is pointed out, and nobody is told twice', async () => {
    await send(bea, { subject: `Same ${run}` });
    assert.ok((await ok(sam, 'GET', `${STAFF}/${id}`)).complaint.similar.people >= 1);
    assert.equal((await sql`SELECT count(*)::int - count(DISTINCT dedupe_key)::int AS n FROM notifications WHERE dedupe_key LIKE ${`complaint:${id}%`}`)[0]!.n, 0);
  }),
  t('one account can send ten a day', async () => {
    const left = 10 - Number((await sql`SELECT count(*)::int AS n FROM complaints WHERE user_id = ${ann.id}`)[0]!.n);
    await Promise.all(Array.from({ length: left }, (_, i) => sql`INSERT INTO complaints (id, reference, user_id, category, feature, subject, description)
      SELECT ${`cmp_${run}${String(i).padStart(12, '0')}`}, ${`CMP-${run.toUpperCase().replace(/[01]/g, 'X').slice(0, 7)}${i + 2}`}, ${ann.id}, category, feature, subject, description FROM complaints WHERE id = ${id}`));
    assert.equal((await call(ann, 'POST', MINE, form)).status, 429);
  }),
  ]);
  await t('deleting the account removes its complaints and files', async () => {
    const { accountFiles, deleteAccount } = await import('../src/server/accountData.ts');
    assert.equal((await accountFiles(ann.id)).filter((k) => k.startsWith('complaints/')).length, 3);
    await deleteAccount(ann.id, `test-ann-${run}@example.com`);
    assert.equal((await sql`SELECT (SELECT count(*) FROM complaints WHERE user_id = ${ann.id})::int + (SELECT count(*) FROM complaint_events WHERE complaint_id = ${id})::int + (SELECT count(*) FROM complaint_notes WHERE complaint_id = ${id})::int AS n`)[0]!.n, 0);
  });
} finally {
  // Also what real administrators of this database were told about these test complaints.
  const ids = [ann, bea].map((u) => u.id);
  const mine = await sql`SELECT id FROM complaints WHERE user_id = ANY(${ids}::text[])`;
  const keys = [id, pay, priv, esc, adminEsc, ...tickets, ...mine.map((m) => String(m.id))].filter(Boolean).map((x) => `complaint:${x}%`);
  await sql`DELETE FROM notifications WHERE dedupe_key LIKE ANY(${keys}::text[])`;
  await sql`DELETE FROM complaints WHERE user_id = ANY(${ids}::text[])`;
}
await finish();
