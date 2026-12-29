/**
 * Welcome email templates (src/server/emailTemplates.ts) and the email_from
 * setting validation. No network: the Resend call itself is not exercised.
 * Run: npm run test:email
 */
import assert from 'node:assert/strict';
import { welcomeEmail } from '../src/server/emailTemplates.ts';
import { validateSetting } from '../src/server/settings.ts';

let failed = 0;
function t(name: string, fn: () => void) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.error(`FAIL ${name}: ${(e as Error).message}`);
  }
}
const base = { firstName: 'Ada', appUrl: 'https://app.example.com/', supportEmail: 'help@example.com' };
const API_WORDS = /\bAPI\b|webhook|sandbox|api key/i;

t('personal email: plain language, no API wording', () => {
  const m = welcomeEmail({ ...base, accountType: 'personal' });
  assert.match(m.subject, /ready/);
  assert.doesNotMatch(m.html + m.text, API_WORDS);
  assert.match(m.html, /https:\/\/app\.example\.com\/#\/dashboard/);
});
t('developer email: dashboard and docs links, sandbox explained', () => {
  const m = welcomeEmail({ ...base, accountType: 'developer' });
  assert.match(m.text, /#\/integrations/);
  assert.match(m.text, /\/developers\/docs/);
  assert.match(m.text, /sandbox/);
});
t('business email: says pending review, never verified', () => {
  const m = welcomeEmail({ ...base, accountType: 'business', organizationName: 'Acme' });
  assert.match(m.text, /sent to ChekueIT for review/);
  assert.doesNotMatch(m.text, /is verified|has been verified/);
  assert.doesNotMatch(m.html + m.text, API_WORDS);
});
t('institution email: issuer confirmation only after verification', () => {
  const m = welcomeEmail({ ...base, accountType: 'institution', organizationName: 'UniTest' });
  assert.match(m.text, /only after ChekueIT verifies it/);
});
t('user input is escaped in HTML', () => {
  const m = welcomeEmail({ ...base, accountType: 'business', firstName: '<script>x</script>', organizationName: 'A&B "Co"' });
  assert.doesNotMatch(m.html, /<script>/);
  assert.match(m.html, /&lt;script&gt;/);
  assert.match(m.html, /A&amp;B &quot;Co&quot;/);
});
t('email_from setting validation', () => {
  assert.equal(validateSetting('email_from', 'ChekueIT <hello@chekueit.digital>').ok, true);
  assert.equal(validateSetting('email_from', 'hello@chekueit.digital').ok, true);
  assert.equal(validateSetting('email_from', '').ok, true);
  assert.equal(validateSetting('email_from', 'not an email').ok, false);
  assert.equal(validateSetting('email_from', 'X\r\nBcc: a@b.com <hello@chekueit.digital>').ok, false);
});

if (failed) process.exit(1);
console.log('All email checks passed.');
