/**
 * Deterministic tests for community reporting: normalisation, grouping,
 * redaction and submission validation (no DB, no network).
 *   npm run test:community
 */
import assert from 'node:assert/strict';
import { displayIndicator, guessKind, normaliseIndicator, normalisePhone, redactPII } from '../src/server/community/indicators.ts';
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

console.log(`\n${passed} passed`);
