/**
 * Onboarding validation (src/server/onboarding.ts): every account type, the
 * required fields, CAC number rules, and that privileged fields are ignored.
 * Run: npm run test:onboarding
 */
import assert from 'node:assert/strict';
import { validateOnboarding } from '../src/server/onboarding.ts';

const person = { firstName: 'Ada', lastName: 'Obi', displayName: 'Ada O', country: 'NG', region: 'Lagos', phone: '+234 803 000 0000' };
const org = {
  legalName: 'Acme Trust Ltd',
  displayName: 'Acme',
  legalForm: 'private_limited',
  country: 'NG',
  region: 'Lagos',
  address: '12 Marina Road, Lagos Island',
  sector: 'Banking',
  website: 'acme.ng',
  registrationScheme: 'cac_rc',
  registrationNumber: 'rc1234567',
  intendedUses: ['fraud_prevention', 'customer_documents'],
};
const rep = { fullName: 'Ada Obi', jobTitle: 'Head of Risk', email: 'ada@acme.ng', phone: '+2348030000000' };
const developer = { developerType: 'independent', primaryRole: 'backend', primaryTechnology: 'python', intents: ['backend'], expectedUsage: 'testing' };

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
const ok = (body: unknown) => {
  const r = validateOnboarding(body, 'ada@example.com');
  if (!r.ok) throw new Error(`expected valid, got ${r.field}: ${r.error}`);
  return r.value;
};
const bad = (body: unknown, field: string) => {
  const r = validateOnboarding(body, 'ada@example.com');
  assert.equal(r.ok, false, 'expected invalid');
  if (!r.ok) assert.equal(r.field, field);
};

t('personal: minimal valid', () => {
  const v = ok({ accountType: 'personal', person: { ...person, phone: '' } });
  assert.equal(v.accountType, 'personal');
  assert.equal(v.developer, null);
  assert.equal(v.organization, null);
});
t('personal: phone required when the sign-in needs one', () => {
  const r = validateOnboarding({ accountType: 'personal', person: { ...person, phone: '' } }, 'ada@example.com', { phoneRequired: true });
  assert.ok(r.ok === false && r.field === 'person.phone');
});
t('personal: Nigerian state must be from the list', () => bad({ accountType: 'personal', person: { ...person, region: 'Atlantis' } }, 'person.region'));
t('personal: other countries take free-text region or none', () => ok({ accountType: 'personal', person: { ...person, country: 'GH', region: '' } }));
t('personal: business fields are not stored', () => {
  const v = ok({ accountType: 'personal', person, organization: org, representative: rep, developer });
  assert.equal(v.organization, null);
  assert.equal(v.developer, null);
});
t('unknown account type rejected', () => bad({ accountType: 'admin', person }, 'accountType'));
t('privileged fields are ignored', () => {
  const v = ok({ accountType: 'personal', person, role: 'SUPER_ADMIN', adminRole: 'SUPER_ADMIN', verificationStatus: 'verified', planId: 'enterprise' });
  assert.deepEqual(Object.keys(v).sort(), ['accountType', 'developer', 'organization', 'person', 'representative']);
});
t('developer: valid, needs phone', () => {
  const v = ok({ accountType: 'developer', person, developer: { ...developer, repositoryUrl: 'github.com/ada' } });
  assert.equal(v.developer?.repositoryUrl, 'https://github.com/ada');
  bad({ accountType: 'developer', person: { ...person, phone: '' }, developer }, 'person.phone');
});
t('developer: no company needed, intents required', () => {
  bad({ accountType: 'developer', person, developer: { ...developer, intents: [] } }, 'developer.intents');
  bad({ accountType: 'developer', person, developer: { ...developer, intents: ['backend', 'hacking'] } }, 'developer.intents');
});
t('business: valid, CAC RC normalised', () => {
  const v = ok({ accountType: 'business', person, organization: org, representative: rep });
  assert.equal(v.organization?.registrationNumber, 'RC 1234567');
  assert.equal(v.organization?.orgType, 'company');
  assert.equal(v.organization?.officialDomain, 'acme.ng');
  assert.equal(v.organization?.category, 'business');
});
t('business: BN number under RC scheme rejected', () => bad({ accountType: 'business', person, organization: { ...org, registrationNumber: 'BN 123' }, representative: rep }, 'organization.registrationNumber'));
t('business: unregistered business allowed', () => {
  const v = ok({ accountType: 'business', person, organization: { ...org, registrationScheme: 'none', registrationNumber: '' }, representative: rep });
  assert.equal(v.organization?.registrationNumber, null);
});
t('business: representative required', () => bad({ accountType: 'business', person, organization: org }, 'representative.fullName'));
t('business: bad representative phone', () => bad({ accountType: 'business', person, organization: org, representative: { ...rep, phone: 'call me' } }, 'representative.phone'));
t('institution: website or email domain required', () => {
  const inst = { ...org, legalForm: undefined, sector: undefined, institutionCategory: 'university', website: '', officialEmailDomain: '', intendedUses: ['academic_certificates'] };
  bad({ accountType: 'institution', person, organization: inst, representative: rep }, 'organization.website');
  const v = ok({ accountType: 'institution', person, organization: { ...inst, officialEmailDomain: '@unilorin.edu.ng' }, representative: rep });
  assert.equal(v.organization?.officialDomain, 'unilorin.edu.ng');
  assert.equal(v.organization?.orgType, 'educational_institution');
  assert.equal(v.organization?.category, 'institution');
});
t('institution: business uses rejected', () => {
  const inst = { ...org, institutionCategory: 'university', intendedUses: ['fraud_prevention'] };
  bad({ accountType: 'institution', person, organization: inst, representative: rep }, 'organization.intendedUses');
});

if (failed) process.exit(1);
console.log('All onboarding checks passed.');
