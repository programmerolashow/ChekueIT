/**
 * Deterministic tests for QR payload parsing and QR verdicts (no network).
 *   npm run test:qr
 */
import assert from 'node:assert/strict';
import { emvCrc, hideSecrets, parseEmvTlv, parseQrPayload, qrVerdict } from '../src/server/qrPayload.ts';
import type { UrlAnalysisReport } from '../src/types/security.ts';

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
const tlv = (tag: string, v: string) => `${tag}${String(v.length).padStart(2, '0')}${v}`;
function emv(fields: string) {
  const body = `${fields}6304`;
  return body + emvCrc(body);
}
const field = (d: ReturnType<typeof parseQrPayload>, label: string) => d.fields.find((f) => f.label === label)?.value;

console.log('EMV / NQR');
const good = emv(tlv('00', '01') + tlv('01', '12') + tlv('53', '566') + tlv('54', '2500.00') + tlv('59', 'Mama Put Kitchen') + tlv('60', 'Ilorin'));
test('CRC of the EMVCo sample is known', () => assert.equal(emvCrc('123456789'), '29B1'));
test('TLV parses', () => assert.equal(parseEmvTlv(good)?.get('59'), 'Mama Put Kitchen'));
test('merchant code recognised', () => assert.equal(parseQrPayload(good).kind, 'emv_merchant'));
test('amount and NGN currency', () => assert.equal(field(parseQrPayload(good), 'Amount'), 'NGN 2500.00'));
test('dynamic code', () => assert.equal(field(parseQrPayload(good), 'Code type'), 'Single-use (dynamic)'));
test('valid checksum', () => assert.equal(field(parseQrPayload(good), 'Checksum'), 'Valid'));
const tampered = good.replace('Mama Put Kitchen', 'Mama Put Kitchem');
test('edited merchant name breaks checksum', () => assert.equal(field(parseQrPayload(tampered), 'Checksum'), 'Does not match'));
test('broken TLV is plain text', () => assert.equal(parseQrPayload('000201xx').kind, 'text'));

console.log('Wi-Fi');
const wifi = parseQrPayload('WIFI:T:WPA;S:Cafe\\;Guest;P:secret123;H:true;;');
test('escaped ; in SSID', () => assert.equal(field(wifi, 'Network name'), 'Cafe;Guest'));
test('password masked', () => assert.ok(!JSON.stringify(wifi).includes('secret123')));
test('hidden flag', () => assert.equal(field(wifi, 'Hidden network'), 'Yes'));
test('open network warned', () => assert.ok(parseQrPayload('WIFI:T:nopass;S:Free;;').notes[0].startsWith('This is an open network')));
test('WEP warned', () => assert.ok(parseQrPayload('WIFI:T:WEP;S:Old;P:abc;;').notes.some((n) => n.startsWith('WEP'))));

console.log('other payloads');
test('vCard name', () => assert.equal(field(parseQrPayload('BEGIN:VCARD\nVERSION:3.0\nFN:Ada Bello\nTEL;TYPE=CELL:+2348000000000\nEND:VCARD'), 'Phone'), '+2348000000000'));
test('bitcoin amount', () => assert.equal(field(parseQrPayload('bitcoin:bc1qexample?amount=0.01'), 'Amount'), '0.01'));
test('UPI recipient', () => assert.equal(field(parseQrPayload('upi://pay?pa=shop@bank&pn=Shop&am=10'), 'Recipient'), 'shop@bank'));
test('tel', () => assert.equal(parseQrPayload('tel:+2348012345678').kind, 'phone'));
test('url', () => assert.equal(parseQrPayload('https://example.com').kind, 'url'));

console.log('worldwide');
const abroad = emv(tlv('00', '01') + tlv('53', '702') + tlv('54', '5.00') + tlv('58', 'SG') + tlv('59', 'Kopi Shop'));
test('foreign merchant code: own currency, no NQR label', () => assert.deepEqual([field(parseQrPayload(abroad), 'Amount'), parseQrPayload(abroad).label], ['SGD 5.00', 'Merchant payment code']));
test('Nigerian label kept', () => assert.equal(parseQrPayload(good).label, 'NQR / EMV merchant payment code'));
test('UPI currency', () => assert.equal(field(parseQrPayload('upi://pay?pa=shop@bank&am=10&cu=INR'), 'Amount'), 'INR 10'));
const sepa = (iban: string) => parseQrPayload(['BCD', '002', '1', 'SCT', 'BFSWDE33BER', 'Wikimedia', iban, 'EUR123.45', '', '', 'Donation'].join('\n'));
test('SEPA', () => assert.deepEqual(['Recipient name', 'Account check', 'Amount', 'Payment reference'].map((k) => field(sepa('DE89370400440532013000'), k)), ['Wikimedia', 'Valid', 'EUR 123.45', 'Donation']));
test('SEPA with a changed account number', () => assert.equal(field(sepa('DE89370400440532013001'), 'Account check'), 'Does not match'));
test('Swiss QR-bill', () => {
  const l = Array(31).fill(''); Object.assign(l, { 0: 'SPC', 1: '0200', 2: '1', 3: 'CH4431999123000889012', 4: 'S', 5: 'Max Muster AG', 18: '1949.75', 19: 'CHF', 27: 'QRR', 28: '210000000003139471430009017', 30: 'EPD' });
  assert.deepEqual(['Recipient name', 'Account check', 'Amount', 'Payment reference'].map((k) => field(parseQrPayload(l.join('\n')), k)), ['Max Muster AG', 'Valid', 'CHF 1949.75', '210000000003139471430009017']);
});
const otp = 'otpauth://totp/Acme:ada@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Acme';
test('sign-in code: named, secret never shown', () => {
  assert.equal(parseQrPayload(otp).kind, 'authentication');
  assert.equal(field(parseQrPayload(otp), 'Service'), 'Acme');
  assert.ok(!JSON.stringify(parseQrPayload(otp)).includes('JBSWY') && !hideSecrets(otp).includes('JBSWY'));
  assert.equal(hideSecrets('https://a.com/?secret=1'), 'https://a.com/?secret=1');
});
test('others recognised', () => assert.deepEqual(['FIDO:/123', 'market://details?id=com.x', 'geo:1,2', 'BEGIN:VCALENDAR\nSUMMARY:Party', 'MECARD:N:Ada;TEL:+44;;', 'solana:abc?amount=1'].map((x) => parseQrPayload(x).kind), ['authentication', 'app', 'location', 'event', 'vcard', 'payment_uri']));
test('recognised is not "unsupported"', () => assert.equal(qrVerdict({ payloadType: 'other', verificationStatus: 'UNVERIFIED', threatIntel: [], redirectChain: [], ssrfBlocked: false }, 'location'), 'unable_to_verify'));

console.log('verdicts');
const base: Pick<UrlAnalysisReport, 'payloadType' | 'verificationStatus' | 'threatIntel' | 'redirectChain' | 'ssrfBlocked'> = {
  payloadType: 'url', verificationStatus: 'SAFE INDICATORS', threatIntel: [], redirectChain: [{ step: 1, url: 'https://a', statusCode: 200, host: 'a' }], ssrfBlocked: false,
};
test('clean = no known threats', () => assert.equal(qrVerdict(base), 'no_known_threats'));
test('malicious intel wins', () => assert.equal(qrVerdict({ ...base, threatIntel: [{ provider: 'URLhaus', status: 'malicious', details: '' } as never] }), 'known_malicious'));
test('suspicious', () => assert.equal(qrVerdict({ ...base, verificationStatus: 'SUSPICIOUS' }), 'suspicious_destination'));
test('redirect limit reached', () => assert.equal(qrVerdict({ ...base, redirectChain: [{ step: 6, url: 'https://a', statusCode: 302, host: 'a' }] }), 'redirect_needs_inspection'));
test('low coverage = unable to verify', () => assert.equal(qrVerdict({ ...base, verificationStatus: 'UNVERIFIED' }), 'unable_to_verify'));
test('plain text = unsupported', () => assert.equal(qrVerdict({ ...base, payloadType: 'text', verificationStatus: 'UNVERIFIED' }), 'unsupported_payload'));

console.log(`\n${passed} passed`);
