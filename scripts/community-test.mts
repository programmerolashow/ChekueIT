/**
 * Deterministic tests for community reporting: normalisation, grouping,
 * redaction and submission validation (no DB, no network).
 *   npm run test:community
 */
import assert from 'node:assert/strict';
import { displayIndicator, guessKind, normaliseIndicator, normalisePhone, redactPII } from '../src/server/community/indicators.ts';
import { draftFromIdentity, draftFromRecord, draftFromSentry, type ReportDraft } from '../src/lib/reportDraft.ts';
import { CommunityInputError, parseReportInput } from '../src/server/community/reportInput.ts';

let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (e) {
    console.error(`  FAIL ${name}`);
    throw e;
  }
}
const h = (k: Parameters<typeof normaliseIndicator>[0], v: string) => normaliseIndicator(k, v);

console.log('grouping: the same thing written differently is one indicator');
test('phone 080… = +23480… = 23480…', () => {
  const a = h('phone', '0803 123 4567').hash;
  assert.equal(h('phone', '+234 803 123 4567').hash, a);
  assert.equal(h('phone', '2348031234567').hash, a);
});
test('foreign local phone uses the reporter\'s country', () => {
  assert.equal(normalisePhone('07123 456789', 'GB'), '+447123456789');
  assert.equal(guessKind('(415) 555-2671', 'US'), 'phone');
});
test('foreign personal data is masked', () => {
  for (const v of ['DE89 3704 0044 0532 0130 00', 'GB29NWBK60161331926819', '123-45-6789', '1234 5678 9012', 'sort code 20-00-00', '07123 456789', '(415) 555-2671', '415-555-2671'])
    assert.ok(!redactPII(`Pay ${v} now`).includes(v), `${v} -> ${redactPII(`Pay ${v} now`)}`);
  assert.equal(redactPII('Sent on 28 December 2026 at 10:30, asked for 250,000.'), 'Sent on 28 December 2026 at 10:30, asked for 250,000.');
});
test('Nigerian phone normalised', () => assert.equal(normalisePhone('0803-123-4567'), '+2348031234567'));
test('URL: case, www, query and trailing slash ignored', () =>
  assert.equal(h('url', 'HTTPS://WWW.Evil-Bank.com/login/?utm=1#x').hash, h('url', 'evil-bank.com/login').hash));
test('bare domain becomes a domain indicator', () => assert.equal(h('url', 'https://evil-bank.com/').kind, 'domain'));
test('IDN host stored as punycode', () => assert.match(h('domain', 'gtbаnk.com').normalized, /^xn--/));
test('email lowercased', () => assert.equal(h('email', 'Scam@Example.COM').normalized, 'scam@example.com'));
test('handle without @', () => assert.equal(h('handle', '@Fake_Support').normalized, 'fake_support'));
test('message whitespace and case ignored', () =>
  assert.equal(h('message', 'You  have WON ₦50,000!\nClick now').hash, h('message', 'you have won ₦50,000! click now').hash));
test('different kinds never collide', () => assert.notEqual(h('email', 'a@b.co').hash, h('handle', 'abco').hash));

console.log('kind guessing');
test('email', () => assert.equal(guessKind('x@y.com'), 'email'));
test('phone', () => assert.equal(guessKind('0803 123 4567'), 'phone'));
test('NUBAN account', () => assert.equal(guessKind('0123456789'), 'payment_account'));
test('handle', () => assert.equal(guessKind('@someone'), 'handle'));
test('url', () => assert.equal(guessKind('evil.com/pay'), 'url'));
test('text', () => assert.equal(guessKind('you have won a prize'), 'message'));

console.log('redaction (public text)');
test('email, phone, account and card masked', () => {
  const r = redactPII('Mail me at ada@x.com or call 08031234567, pay 0123456789, card 4111 1111 1111 1111');
  assert.ok(!/ada@x\.com|08031234567|0123456789|4111/.test(r), r);
});
test('ordinary text kept', () => assert.equal(redactPII('They asked for a ₦5,000 processing fee.'), 'They asked for a ₦5,000 processing fee.'));
test('account shown masked even when confirmed', () => assert.equal(displayIndicator('payment_account', '0123456789'), '012****789'));

console.log('submission validation');
const base = { category: 'suspicious_url', subject: 'https://evil.example/login', description: 'They sent this link pretending to be my bank.' };
test('valid url report', () => assert.equal(parseReportInput(base).indicator?.kind, 'url'));
test('unknown category refused', () => assert.throws(() => parseReportInput({ ...base, category: 'other' }), CommunityInputError));
test('short description refused', () => assert.throws(() => parseReportInput({ ...base, description: 'bad' }), CommunityInputError));
test('phone category rejects a link', () => assert.throws(() => parseReportInput({ ...base, category: 'phone_number' }), /phone number/));
test('kind outside category falls back to the category default', () =>
  assert.equal(parseReportInput({ ...base, category: 'phone_number', subject: '0803 123 4567', subjectKind: 'url' }).indicator?.kind, 'phone'));
test('scam message grouped by its text', () =>
  assert.equal(parseReportInput({ category: 'scam_message', description: 'Got this SMS this morning.', evidenceText: 'You have won N50,000, send your BVN' }).indicator?.kind, 'message'));
test('nothing to report refused', () => assert.throws(() => parseReportInput({ category: 'fake_job', description: 'A fake job offer reached me.' }), CommunityInputError));
test('more than 3 files refused', () => assert.throws(() => parseReportInput({ ...base, files: [{}, {}, {}, {}] }), /at most 3/));
test('visibility defaults to private', () => assert.equal(parseReportInput(base).visibility, 'private'));

console.log('reports started from a check result');
/** What the form sends when the person just presses Submit. */
const submitted = (d: ReportDraft | null) => {
  assert.ok(d);
  const message = d.kind === 'message';
  return parseReportInput({
    category: d.category,
    subjectKind: message ? undefined : d.kind,
    subject: message ? undefined : d.subject || undefined,
    description: d.description,
    evidenceText: (message ? d.subject : d.evidenceText) || undefined,
  });
};
const urlRecord = (over = {}, payload = {}) =>
  ({
    type: 'url', referenceId: 'CHK-1', riskScore: 85, riskClassification: 'Critical Risk', verificationStatus: 'HIGH RISK', summary: 'Imitates a bank.',
    reportPayload: { payloadType: 'url', inputUrl: 'https://bit.ly/abc', destinationDomain: 'evil.example', scoreFactors: [{ factor: 'Lookalike', impact: 40, evidence: 'Copies a bank name', severity: 'high', category: 'x' }], ...payload },
    ...over,
  }) as unknown as Parameters<typeof draftFromRecord>[0];
test('risky link: reports the link received, and submits as is', () => {
  const r = submitted(draftFromRecord(urlRecord()));
  assert.equal(r.indicator?.normalized, 'bit.ly/abc');
  assert.match(r.evidenceText!, /Leads to: evil\.example/);
});
test('suspicious status is enough, even with a low score', () =>
  assert.ok(draftFromRecord(urlRecord({ riskScore: 30, riskClassification: 'Moderate Risk', verificationStatus: 'SUSPICIOUS' }))));
test('safe, unverified and failed results suggest nothing', () => {
  for (const verificationStatus of ['VERIFIED', 'SAFE INDICATORS', 'UNVERIFIED', 'ANALYSIS FAILED'])
    assert.equal(draftFromRecord(urlRecord({ riskScore: 20, riskClassification: 'Moderate Risk', verificationStatus })), null);
});
test('QR code with text is reported as that text', () => {
  const r = submitted(draftFromRecord(urlRecord({ type: 'qr' }, { payloadType: 'text', inputUrl: 'Send your PIN to claim the prize' })));
  assert.equal(r.category, 'qr_code');
  assert.equal(r.indicator?.kind, 'message');
});
test('fake document submits without a sender, and its notes are not an indicator', () => {
  const r = submitted(draftFromRecord(urlRecord({ type: 'document' }, { sha256Hash: 'a'.repeat(64), detectedCategory: 'Certificate', qrAnalyses: [] })));
  assert.equal(r.category, 'fake_document');
  assert.equal(r.indicator, null);
});
test('old saved check without newer fields can still be reported', () => {
  const old = { ...urlRecord(), subjectTitle: 'old-scam.example', createdAtIso: '2024-01-01T00:00:00Z', reportPayload: {} } as unknown as Parameters<typeof draftFromRecord>[0];
  assert.equal(submitted(draftFromRecord(old)).indicator?.normalized, 'old-scam.example');
});
const identity = (classification: string, input: object) =>
  ({ classification, input, summary: 'Free mailbox posing as a bank.', findings: [], referenceId: 'CHK-2' }) as unknown as Parameters<typeof draftFromIdentity>[0];
test('identity check: email taken out of the display name', () =>
  assert.equal(submitted(draftFromIdentity(identity('suspicious', { email: 'GTBank Care <support.gtbank@gmail.com>' }))).indicator?.normalized, 'support.gtbank@gmail.com'));
test('identity check: unverified suggests nothing', () => assert.equal(draftFromIdentity(identity('unverified', { email: 'a@b.co' })), null));
test('Sentry: message uses the full chat text, link uses the link, low risk suggests nothing', () => {
  const card = { tool: 'check_message', input: 'You have won…', ok: true, verdict: 'Suspicious (high confidence)', tone: 'elevated', summary: 'Asks for a fee.' } as const;
  assert.equal(submitted(draftFromSentry(card, 'You have won N500,000, pay a fee now')).indicator?.normalized, 'you have won n500,000, pay a fee now');
  assert.equal(submitted(draftFromSentry({ ...card, tool: 'check_link', input: 'https://evil.example/pay', tone: 'moderate', verdict: 'Suspicious destination' }, '')).indicator?.kind, 'url');
  assert.equal(draftFromSentry({ ...card, tone: 'low', verdict: 'Confirmed official (high confidence)' }, ''), null);
});

console.log(`\n${passed} passed`);
