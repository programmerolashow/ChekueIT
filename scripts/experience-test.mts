/**
 * Ratings and feedback: form rules, totals that never overstate a small
 * sample, who can send and read what, and when people are asked.
 * Run: npm run test:experience   (development database only)
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { call, fetchRaw, finish, makeAdmin, run, sql, t, user, users, type User } from './lib/worker-harness.mts';
import { CATEGORY_QUESTIONS, looksSecret, parseFeedback, summarise, themesOf, type FeedbackRow } from '../src/shared/experienceFeedback.ts';

const ME = '/api/data/experience';
const ADMIN = '/api/admin/experience';
const status = async (want: number, r: Promise<{ status: number; json: any }>) => {
  const got = await r;
  assert.equal(got.status, want, JSON.stringify(got.json));
  return got.json;
};
const row = (overallRating: number, extra: Partial<FeedbackRow> = {}): FeedbackRow => ({
  overallRating, accountType: 'personal', expectationLevel: null, easeOfUse: null, helpfulness: null, recommendation: null, favouriteFeatures: null,
  improvementSuggestions: null, requestedFeatures: null, additionalComments: null, categoryResponses: {}, createdAtIso: '2026-01-05T00:00:00.000Z', ...extra,
});

await t('rules: a rating is required, answers must be listed, other categories are dropped', async () => {
  for (const overallRating of [undefined, 0, 6, 3.5, '4']) assert.equal(parseFeedback({ overallRating }, 'personal').ok, false);
  assert.equal(parseFeedback({ overallRating: 4 }, 'personal').ok, true);
  const bad = parseFeedback({ overallRating: 4, recommendation: 'maybe' }, 'personal');
  assert.ok(bad.ok === false && bad.field === 'recommendation');
  const mixed = parseFeedback({ overallRating: 4, categoryResponses: { docs: 5, sentry: 4 } }, 'personal');
  assert.ok(mixed.ok && mixed.value.categoryResponses.docs === undefined && mixed.value.categoryResponses.sentry === 4);
  assert.equal(parseFeedback({ overallRating: 4, categoryResponses: { sentry: 9 } }, 'personal').ok, false);
  assert.equal(parseFeedback({ overallRating: 4, additionalComments: 'x'.repeat(1001) }, 'personal').ok, false);
  const ids = Object.values(CATEGORY_QUESTIONS).map((q) => q.map((x) => x.id));
  assert.ok(ids.every((list) => new Set(list).size === list.length));
});
await t('rules: passwords, codes and card numbers are refused, ordinary text is not', async () => {
  for (const s of ['my password is hunter22', 'OTP: 482913', 'card 4111 1111 1111 1111']) assert.equal(looksSecret(s), true, s);
  for (const s of ['the password page is slow', 'I forgot my password', 'call 0803 000 0000', 'reference 1234567890123']) assert.equal(looksSecret(s), false, s);
});
await t('totals: correct numbers, and no percentage for a small sample', async () => {
  const none = summarise([]);
  assert.deepEqual([none.total, none.average, none.satisfied.percent, none.trend.length], [0, null, null, 0]);
  assert.equal(summarise([row(5), row(5)]).satisfied.percent, null);
  const s = summarise([row(5, { expectationLevel: 'exceeds' }), row(4, { expectationLevel: 'meets' }), row(3, { expectationLevel: 'partial' }), row(1, { accountType: 'developer' }), row(2, { createdAtIso: '2026-02-01T00:00:00.000Z' })]);
  assert.equal(s.average, 3);
  assert.deepEqual(s.satisfied, { count: 2, answered: 5, percent: 40 });
  assert.deepEqual(s.expectationsMet, { count: 2, answered: 3, percent: null });
  assert.deepEqual(s.stars.map((x) => x.count), [1, 1, 1, 1, 1]);
  assert.equal(s.byType.find((x) => x.accountType === 'developer')!.average, 1);
  assert.equal(s.byType.find((x) => x.accountType === 'business')!.average, null);
  assert.deepEqual(s.trend.map((x) => [x.month, x.count]), [['2026-01', 4], ['2026-02', 1]]);
});
await t('themes: grouped by keyword, once per person', async () => {
  assert.deepEqual(themesOf('Please add Yoruba and Hausa'), ['Languages']);
  assert.ok(themesOf('the API docs are slow to load').includes('API and documentation'));
  assert.deepEqual(themesOf('zzz'), ['Other']);
  assert.deepEqual(summarise([row(3, { requestedFeatures: 'Yoruba. Also Igbo.', categoryResponses: { everyday: 'Hausa' } })]).requests, [{ theme: 'Languages', count: 1 }]);
});

const { recordFeature, shouldAsk } = await import('../src/server/feedbackEngagement.ts');
const { validateSetting } = await import('../src/server/settings.ts');
const [ada, dev, eve, nia, oba, support, security, boss] = await Promise.all(['ada', 'dev', 'eve', 'nia', 'oba', 'support', 'security', 'boss'].map(user));
const check = (u: User, n: number) => sql`
  INSERT INTO verifications (id, reference_id, owner_id, type, subject_title, risk_score, risk_classification, verification_status, summary, report_payload)
  VALUES (${`ver_${run}_${u.id.slice(0, 8)}_${n}`}, ${`REF-${run}`}, ${u.id}, 'url', 'x', 1, 'Low Risk', 'SAFE INDICATORS', '-', '{}'::jsonb)`;
const checkId = (u: User, n: number) => `ver_${run}_${u.id.slice(0, 8)}_${n}`;
try {
  await Promise.all([makeAdmin(support, 'SUPPORT_ADMIN'), makeAdmin(security, 'SECURITY_ADMIN'), makeAdmin(boss, 'SUPER_ADMIN')]);
  await sql`UPDATE app_users SET account_type = 'personal' WHERE id = ${ada.id}`;
  await sql`UPDATE app_users SET account_type = 'developer' WHERE id = ${dev.id}`;

  await t('sending needs a sign-in; the server decides the account type', async () => {
    await status(401, call(null, 'POST', ME, { overallRating: 5 }));
    assert.equal((await status(400, call(ada, 'POST', ME, {}))).field, 'overallRating');
    await status(201, call(ada, 'POST', ME, { overallRating: 2, accountType: 'business', userId: eve.id, improvementSuggestions: `Slow ${run}`, categoryResponses: { sentry: 4, docs: 5 } }));
    const [r] = await sql`SELECT * FROM experience_feedback WHERE user_id = ${ada.id}`;
    assert.equal(r.account_type, 'personal');
    assert.deepEqual(r.category_responses, { sentry: 4 });
  });
  await t('one a day, even when sent twice at once, and again the next day', async () => {
    const both = await Promise.all([1, 2].map(() => call(dev, 'POST', ME, { overallRating: 5, requestedFeatures: `=Go SDK ${run}` })));
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
    assert.equal((await status(200, call(dev, 'GET', ME))).canSubmit, false);
    await sql`UPDATE experience_feedback SET created_at = now() - interval '1 day' WHERE user_id = ${dev.id}`;
    assert.equal((await status(200, call(dev, 'GET', ME))).canSubmit, true);
    await status(201, call(dev, 'POST', ME, { overallRating: 4 }));
  });
  await t('people see only their own ratings', async () => {
    assert.equal((await status(200, call(ada, 'GET', ME))).mine.length, 1);
    assert.equal((await status(200, call(eve, 'GET', ME))).mine.length, 0);
    await status(404, call(ada, 'GET', ADMIN));
    await status(403, call(security, 'GET', ADMIN));
    await status(403, call(security, 'GET', `${ADMIN}/export`));
  });
  await t('administrators filter, summarise, export and mark as reviewed', async () => {
    const list = (q: string) => status(200, call(support, 'GET', `${ADMIN}?q=${run}${q}`));
    assert.equal((await list('')).total, 2);
    assert.equal((await list('&rating=low')).total, 1);
    assert.equal((await list('&rating=positive&type=developer')).total, 1);
    assert.equal((await list('&to=2020-01-01')).total, 0);
    const s = await status(200, call(support, 'GET', `${ADMIN}/summary?q=${run}`));
    assert.equal(s.summary.total, 2);
    assert.equal(s.summary.satisfied.percent, null);
    const csv = await fetchRaw(boss, 'GET', `${ADMIN}/export?q=${run}`);
    const text = await csv.text();
    assert.match(csv.headers.get('content-type') ?? '', /text\/csv/);
    assert.ok(text.includes(`'=Go SDK ${run}`) && !text.includes('@example.com'), 'formulas are neutralised and no emails');
    const { id } = (await list('&rating=low')).feedback[0];
    await status(403, call(support, 'PATCH', `${ADMIN}/${id}`, { status: 'reviewed' }));
    await status(403, call(support, 'GET', `${ADMIN}/export`));
    await status(200, call(boss, 'PATCH', `${ADMIN}/${id}`, { status: 'reviewed' }));
    assert.equal((await list('&status=new')).total, 1);
    await status(400, call(boss, 'PATCH', `${ADMIN}/${id}`, { status: 'deleted' }));
  });
  await t('"Was this result helpful?" works only on your own check and is asked rarely', async () => {
    await check(eve, 1);
    assert.equal((await status(200, call(eve, 'GET', ME))).askResult, true);
    await status(404, call(ada, 'POST', `${ME}/result`, { verificationId: checkId(eve, 1), helpful: false }));
    await status(400, call(eve, 'POST', `${ME}/result`, { verificationId: checkId(eve, 1), helpful: 'yes' }));
    await status(200, call(eve, 'POST', `${ME}/result`, { verificationId: checkId(eve, 1), helpful: false }));
    await status(200, call(eve, 'POST', `${ME}/result`, { verificationId: checkId(eve, 1), helpful: false, comment: 'Too vague' }));
    assert.deepEqual((await sql`SELECT helpful, comment FROM result_feedback WHERE user_id = ${eve.id}`).map((r) => ({ ...r })), [{ helpful: false, comment: 'Too vague' }]);
    assert.equal((await status(200, call(eve, 'GET', ME))).askResult, false);
  });
  const asked = async (u: User) => (await status(200, call(u, 'GET', ME))).askRating;
  const prompt = (u: User, action: string) => status(200, call(u, 'POST', `${ME}/prompt`, { action }));
  const engagement = async (u: User) => (await sql`SELECT *, round(extract(epoch FROM next_reminder_at - now()) / 3600)::int AS wait FROM feedback_engagement WHERE user_id = ${u.id}`)[0];
  const later = (u: User) => sql`UPDATE feedback_engagement SET next_reminder_at = now() - interval '1 minute' WHERE user_id = ${u.id}`;
  const act = (u: User, type: string, n: number, state = 'SAFE INDICATORS') => sql`
    INSERT INTO verifications (id, reference_id, owner_id, type, subject_title, risk_score, risk_classification, verification_status, summary, report_payload)
    VALUES (${`ver_${run}_p${u.id.slice(0, 8)}_${n}`}, ${`REF-${run}`}, ${u.id}, ${type}, 'x', 1, 'Low Risk', ${state}, '-', '{}'::jsonb)`;

  await t('new accounts, repeats and failed checks do not qualify; three features do', async () => {
    assert.equal(await asked(nia), false, 'signing in is not usage');
    await Promise.all([1, 2, 3, 4].map((n) => act(nia, 'url', n)));
    await Promise.all([act(nia, 'document', 5, 'ANALYSIS FAILED'), act(nia, 'qr', 6)]);
    assert.equal(await asked(nia), false);
    assert.deepEqual((await engagement(nia)).features, ['link_check', 'qr_check']);
    assert.equal((await prompt(nia, 'shown')).show, false, 'the browser cannot skip the rule');
    assert.equal(await shouldAsk(nia.id, { needed: 2, hours: [6] }), true, 'the number is configurable');
    await sql`DELETE FROM verifications WHERE owner_id = ${nia.id}`;
    await Promise.all([recordFeature(nia.id, 'identity_check'), recordFeature(nia.id, 'identity_check')]);
    assert.equal(await asked(nia), true, 'features stay known after checks are deleted');
    assert.deepEqual((await engagement(nia)).features.sort(), ['identity_check', 'link_check', 'qr_check']);
  });
  await t('past activity counts at once; a chat needs more than one message', async () => {
    const cid = `cnv_${crypto.randomBytes(10).toString('hex')}`;
    const say = () => sql`INSERT INTO assistant_messages (id, conversation_id, role, content) VALUES (${`msg_${crypto.randomBytes(10).toString('hex')}`}, ${cid}, 'user', 'hi')`;
    await sql`INSERT INTO assistant_conversations (id, user_id, title) VALUES (${cid}, ${oba.id}, 'x')`;
    await Promise.all([say(), act(oba, 'url', 1), act(oba, 'document', 2)]);
    assert.equal(await asked(oba), false);
    await say();
    assert.equal(await asked(oba), true);
  });
  await t('two devices: the question shows on one, and waits even without an answer', async () => {
    const shown = await Promise.all([prompt(nia, 'shown'), prompt(nia, 'shown'), prompt(nia, 'shown')]);
    assert.equal(shown.filter((r) => r.show).length, 1);
    assert.equal(await asked(nia), false);
    assert.equal((await engagement(nia)).wait, 6);
  });
  await t('Not Now waits 6, then 24, then 48 hours, and counts once per showing', async () => {
    await Promise.all([prompt(nia, 'dismissed'), prompt(nia, 'dismissed')]);
    for (const [count, wait] of [[1, 6], [2, 24], [3, 48], [4, 48]]) {
      const e = await engagement(nia);
      assert.deepEqual([e.dismissal_count, e.wait], [count, wait]);
      await later(nia);
      assert.equal(await asked(nia), true);
      assert.equal((await prompt(nia, 'shown')).show, true);
      await prompt(nia, 'dismissed');
    }
  });
  await t('a failed submission changes nothing; a saved one ends the requests', async () => {
    await later(nia);
    await status(400, call(nia, 'POST', ME, { overallRating: 9 }));
    assert.equal(await asked(nia), true);
    await status(201, call(nia, 'POST', ME, { overallRating: 5 }));
    await later(nia);
    assert.equal(await asked(nia), false);
    assert.equal((await prompt(nia, 'shown')).show, false);
    await sql`UPDATE experience_feedback SET created_at = now() - interval '1 day' WHERE user_id = ${nia.id}`;
    await status(201, call(nia, 'POST', ME, { overallRating: 3 }));
    assert.equal((await status(200, call(nia, 'GET', ME))).mine.length, 2, 'the first answer is kept');
  });
  await t('administrators get totals only, and settings are checked', async () => {
    const { prompts } = await status(200, call(support, 'GET', `${ADMIN}/summary`));
    assert.ok(prompts.eligible >= 2 && prompts.shown >= 1 && prompts.submitted >= 1 && prompts.displays >= 5);
    assert.ok(!JSON.stringify(prompts).includes('link_check') && !JSON.stringify(prompts).includes(nia.id));
    for (const v of ['6, 24, 48', '12']) assert.equal(validateSetting('feedback_reminder_hours', v).ok, true);
    for (const v of ['', '0', '6,,24', 'abc', '6, 900']) assert.equal(validateSetting('feedback_reminder_hours', v).ok, false, v);
    assert.deepEqual([1, 2, 3, 4].map((v) => validateSetting('feedback_prompt_features', v).ok), [false, true, true, false]);
  });
} finally {
  await sql`DELETE FROM experience_feedback WHERE user_id = ANY(${users})`;
  await sql`DELETE FROM verifications WHERE owner_id = ANY(${users})`;
  await finish();
}
