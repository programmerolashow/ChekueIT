/**
 * Deterministic tests for the Issuer Verification Network engine (no DB, no AI).
 *   npm run test:issuer
 */
import assert from 'node:assert/strict';
import { checkPattern, validateDefinition, ProfileValidationError } from '../src/server/issuer/profile.ts';
import { evaluateIssuer, findFieldValue, sameValue, type ActiveProfile, type IssuerContext } from '../src/server/issuer/engine.ts';
import type { IssuerDefinition } from '../src/types/issuer.ts';
import type { ExtractedDocumentField } from '../src/types/security.ts';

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

const def: IssuerDefinition = validateDefinition({
  aliases: ['Kobokash Demo Fintech', 'Kobokash'],
  domains: ['kobokash.example'],
  fields: [
    { key: 'reference', label: 'Transaction Reference', aliases: ['Ref'], required: true, signedClaim: 'ref' },
    { key: 'amount', label: 'Amount', aliases: [], required: true, signedClaim: 'amt' },
    { key: 'status', label: 'Status', aliases: [], required: true },
  ],
  variants: [{ name: 'Receipt v2', marker: 'KBK-R2' }],
  rules: [
    { kind: 'field_pattern', field: 'reference', pattern: 'KBK-[0-9]{4}-[0-9]{6}', severity: 'critical' },
    { kind: 'value_in_list', field: 'status', values: ['Successful', 'Reversed'], severity: 'warning' },
    { kind: 'text_present', text: 'Kobokash Demo Fintech', severity: 'warning' },
    { kind: 'signed_qr_required', severity: 'critical' },
  ],
});

const profile: ActiveProfile = {
  id: 'ipf_aaaaaaaaaaaaaaaaaaaa',
  orgId: 'org_demo',
  organizationName: 'Kobokash Demo Fintech',
  name: 'Transaction receipt',
  documentCategory: 'Transaction Receipt',
  version: 1,
  definition: def,
};

const fields: ExtractedDocumentField[] = [
  { label: 'Transaction Reference', value: 'KBK-2026-000123', confidence: 'high' },
  { label: 'Amount', value: '₦25,000.00', confidence: 'high' },
  { label: 'Status', value: 'Successful', confidence: 'high' },
];
const ocr = 'Kobokash Demo Fintech\nKBK-R2\nTransaction Reference: KBK-2026-000123\nAmount: ₦25,000.00\nStatus: Successful';
const validToken = { status: 'valid' as const, kid: 'kbk-demo-1', alg: 'EdDSA', orgId: 'org_demo', organizationName: 'Kobokash Demo Fintech', claims: { ref: 'KBK-2026-000123', amt: '25000.00' } };
const ctx = (token: IssuerContext['token']): IssuerContext => ({ token, profile, matchedBy: 'signed_qr', tokenPayloads: [] });
const noAuth = { matched: false };

console.log('profile validation');
test('rejects nested quantifiers', () => assert.throws(() => checkPattern('(a+)+', 'p'), ProfileValidationError));
test('rejects back-references', () => assert.throws(() => checkPattern('(a)\\1', 'p'), ProfileValidationError));
test('accepts a normal pattern', () => assert.equal(checkPattern('KBK-[0-9]{4}', 'p'), 'KBK-[0-9]{4}'));
test('requires an alias', () => assert.throws(() => validateDefinition({ aliases: [] }), ProfileValidationError));
test('rule must reference a known field', () =>
  assert.throws(() => validateDefinition({ aliases: ['Abc'], fields: [], rules: [{ kind: 'field_pattern', field: 'x', pattern: 'a' }] }), ProfileValidationError));
test('signed-QR rule needs a signed field', () =>
  assert.throws(() => validateDefinition({ aliases: ['Abc'], fields: [{ key: 'a', label: 'A' }], rules: [{ kind: 'signed_qr_required' }] }), ProfileValidationError));
test('unknown rule kind is refused (no scripts)', () =>
  assert.throws(() => validateDefinition({ aliases: ['Abc'], rules: [{ kind: 'javascript', code: 'x' }] }), ProfileValidationError));

console.log('value helpers');
test('amounts compare numerically', () => assert.ok(sameValue('amount', '₦25,000.00', '25000')));
test('changed amount differs', () => assert.ok(!sameValue('amount', '₦250,000.00', '25000.00')));
test('references ignore spacing/case', () => assert.ok(sameValue('reference', 'kbk-2026-000123', 'KBK-2026-000123')));
test('field found by label', () => assert.equal(findFieldValue(def.fields[0], fields, ''), 'KBK-2026-000123'));
test('field found by alias', () => assert.equal(findFieldValue(def.fields[0], [{ label: 'Ref', value: 'X1', confidence: 'high' as const }], ''), 'X1'));
test('field found in OCR line', () => assert.equal(findFieldValue(def.fields[2], [], 'Status: Reversed'), 'Reversed'));

console.log('evaluation');
test('valid signature + matching content = signature_valid', () => {
  const ev = evaluateIssuer({ ctx: ctx(validToken), ocrText: ocr, extractedFields: fields, authMatch: noAuth })!;
  assert.equal(ev.result, 'signature_valid');
  assert.equal(ev.variant, 'Receipt v2');
});
test('valid signature + edited amount = tampering_detected', () => {
  const edited = fields.map((f) => (f.label === 'Amount' ? { ...f, value: '₦250,000.00' } : f));
  const ev = evaluateIssuer({ ctx: ctx(validToken), ocrText: ocr, extractedFields: edited, authMatch: noAuth })!;
  assert.equal(ev.result, 'tampering_detected');
  assert.match(ev.explanation, /250,000/);
});
test('bad signature = tampering_detected', () => {
  const ev = evaluateIssuer({ ctx: ctx({ ...validToken, status: 'invalid', claims: undefined }), ocrText: ocr, extractedFields: fields, authMatch: noAuth })!;
  assert.equal(ev.result, 'tampering_detected');
});
test('unregistered key with profile = issuer_verification_failed', () => {
  const ev = evaluateIssuer({ ctx: ctx({ status: 'unknown_key', kid: 'forger' }), ocrText: ocr, extractedFields: fields, authMatch: noAuth })!;
  assert.equal(ev.result, 'issuer_verification_failed');
});
test('missing required signed QR = issuer_verification_failed', () => {
  const ev = evaluateIssuer({ ctx: ctx({ status: 'absent' }), ocrText: ocr, extractedFields: fields, authMatch: noAuth })!;
  assert.equal(ev.result, 'issuer_verification_failed');
});
test('no signature rule + rules pass = pattern_matched (never proof)', () => {
  const soft = { ...profile, definition: { ...def, rules: def.rules.filter((r) => r.kind !== 'signed_qr_required') } };
  const ev = evaluateIssuer({ ctx: { ...ctx({ status: 'absent' }), profile: soft }, ocrText: ocr, extractedFields: fields, authMatch: noAuth })!;
  assert.equal(ev.result, 'pattern_matched');
  assert.ok(ev.notVerified.some((s) => /No cryptographic/.test(s)));
});
test('warning rule fails = suspicious_indicators', () => {
  const soft = { ...profile, definition: { ...def, rules: def.rules.filter((r) => r.kind !== 'signed_qr_required') } };
  const odd = fields.map((f) => (f.label === 'Status' ? { ...f, value: 'Pending approval' } : f));
  const ev = evaluateIssuer({ ctx: { ...ctx({ status: 'absent' }), profile: soft }, ocrText: ocr, extractedFields: odd, authMatch: noAuth })!;
  assert.equal(ev.result, 'suspicious_indicators');
});
test('registry record outranks signature', () => {
  const ev = evaluateIssuer({
    ctx: ctx(validToken), ocrText: ocr, extractedFields: fields,
    authMatch: { matched: true, status: 'active', organizationName: 'Kobokash Demo Fintech', referenceNumber: 'KBK-2026-000123' },
  })!;
  assert.equal(ev.result, 'issuer_confirmed');
});
test('no profile, claimed issuer = inconclusive, never fraud', () => {
  const ev = evaluateIssuer({ ctx: { token: { status: 'absent' }, profile: null, matchedBy: 'none', claimedIssuer: 'Some Bank', tokenPayloads: [] }, ocrText: '', extractedFields: [], authMatch: noAuth })!;
  assert.equal(ev.result, 'inconclusive');
  assert.match(ev.explanation, /not a sign of fraud/);
});
test('nothing claimed = no issuer section', () => {
  assert.equal(evaluateIssuer({ ctx: { token: { status: 'absent' }, profile: null, matchedBy: 'none', tokenPayloads: [] }, ocrText: '', extractedFields: [], authMatch: noAuth }), null);
});

console.log(`\n${passed} passed`);
