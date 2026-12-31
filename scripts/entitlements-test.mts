/**
 * Entitlement rules (src/server/entitlements.ts) and nav visibility
 * (src/components/shell/nav.ts canSee) agree on who sees what.
 * Run: npm run test:entitlements
 */
import assert from 'node:assert/strict';
import { featuresFor, type AccountFacts } from '../src/server/entitlements.ts';

const base: AccountFacts = { accountType: 'user', developerEnabled: false, apiAccessSuspended: false, orgMember: false, adminRole: null };
const cases: Array<[string, Partial<AccountFacts>, string[], string[]]> = [
  ['personal account', {}, ['verify', 'history'], ['developer', 'organization', 'admin']],
  ['personal + developer tools', { developerEnabled: true }, ['developer'], ['organization', 'admin']],
  ['developer tools but API suspended by admin', { developerEnabled: true, apiAccessSuspended: true }, [], ['developer']],
  ['business account', { accountType: 'business' }, ['organization'], ['developer', 'admin']],
  ['member of an organisation (personal type)', { orgMember: true }, ['organization'], ['developer']],
  ['support admin', { adminRole: 'SUPPORT_ADMIN' }, ['admin'], ['developer', 'organization']],
  ['billing admin', { adminRole: 'BILLING_ADMIN' }, ['admin'], ['developer', 'organization']],
  ['platform admin', { adminRole: 'ADMIN' }, ['developer', 'organization', 'admin'], []],
  ['super admin', { adminRole: 'SUPER_ADMIN' }, ['developer', 'organization', 'admin'], []],
];

let failed = 0;
for (const [name, facts, has, lacks] of cases) {
  const f = featuresFor({ ...base, ...facts });
  try {
    for (const x of ['verify', 'history', ...has]) assert.ok(f.includes(x as never), `${name}: expected ${x}`);
    for (const x of lacks) assert.ok(!f.includes(x as never), `${name}: must not have ${x}`);
    console.log(`ok   ${name}: ${f.join(', ')}`);
  } catch (e) {
    failed++;
    console.error(`FAIL ${(e as Error).message}`);
  }
}

// Nav: personal accounts see no developer, organisation or admin pages.
const { NAV, canSee } = await import('../src/components/shell/nav.ts');
const personal = featuresFor(base);
const visible = Object.values(NAV).filter((n) => canSee(n, personal)).map((n) => n.id);
for (const hidden of ['integrations', 'organization', 'audit', 'admin']) {
  if (visible.includes(hidden as never)) {
    failed++;
    console.error(`FAIL personal nav shows ${hidden}`);
  }
}
console.log(`personal nav: ${visible.join(', ')}`);
if (failed) process.exit(1);
console.log('All entitlement checks passed.');
process.exit(0); // the menu module keeps timers open
