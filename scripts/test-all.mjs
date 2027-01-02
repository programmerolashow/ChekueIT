/**
 * Runs the test suites, several at once.
 *   npm test                 everything
 *   npm test -- offline      suites that need no database, keys or browser (what GitHub runs)
 *   npm test -- database     suites that use the development database in .env
 * Every suite runs once; a failure is never retried.
 */
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';

const offline = ['verdict', 'destination', 'issuer', 'docintel', 'identity', 'community', 'security', 'sentry', 'agreements', 'html-scan', 'qr-payload', 'ai-fallback', 'contract', 'entitlements', 'onboarding', 'email', 'seo', 'extension', 'sdk'];
const database = [
  // Suites in one inner list share prices or due subscriptions, so they run one after another.
  ['pricing', 'paddle', 'flutterwave', 'billing', 'billing-rules'],
  ['guard-api'], ['admin-access'], ['i18n'], ['limits'], ['trust'], ['issuer-network'], ['access-control'], ['webhook-delivery'], ['plans'], ['usage'], ['developer'], ['developer-identity'], ['security-api'],
  ['account-data'], ['acceptance'], ['staff-notes'], ['org-logo'], ['notifications'], ['org'], ['org-requests'], ['complaints'], ['experience'], ['retention'], ['phone'], ['integrations'],
  ['ops-alerts'], ['resend-webhook'], ['veryfi-webhook'],
];
const which = process.argv[2] ?? 'all';
if (!['all', 'offline', 'database'].includes(which)) throw new Error('Use: npm test [-- offline | database]');
const queue = [...(which === 'offline' ? [] : database), ...(which === 'database' ? [] : offline.map((s) => [s]))];
const lanes = Math.max(1, Math.min(3, availableParallelism() - 1));
const failed = [];
let ran = 0;

const suite = (name) =>
  new Promise((done) => {
    const started = Date.now();
    let out = '';
    const p = spawn(process.execPath, ['--import', 'tsx', `scripts/${name}-test.mts`], { stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => p.kill(), 5 * 60_000);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => {
      clearTimeout(timer);
      ran++;
      console.log(`${code === 0 ? 'ok  ' : 'FAIL'} ${name} (${Math.round((Date.now() - started) / 1000)} s)`);
      if (code !== 0) failed.push({ name, out });
      done();
    });
  });
await Promise.all(Array.from({ length: lanes }, async () => {
  for (let group; (group = queue.shift()); ) for (const name of group) await suite(name);
}));
for (const f of failed) console.log(`\n──── ${f.name}\n${f.out.slice(-6000)}`);
console.log(`\n${ran - failed.length} of ${ran} suites passed`);
process.exit(failed.length ? 1 : 0);
