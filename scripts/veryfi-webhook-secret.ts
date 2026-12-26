/**
 * Shows the secret Veryfi sent when you saved the webhook URL, so you can
 * enter it in the Veryfi portal. It must read the database the live site uses:
 * name the file that holds it with --env. VERYFI_CLIENT_SECRET_KEY comes from .env.
 *   npm run veryfi:secret -- --env .env.main-backup           show it
 *   npm run veryfi:secret -- --env .env.main-backup --clear   delete it once Veryfi has accepted it
 */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { parse } from 'dotenv';

const at = process.argv.indexOf('--env');
const file = at > 0 ? process.argv[at + 1] : '.env';
const url = file ? parse(readFileSync(file)).DATABASE_URL : undefined;
if (!url) {
  console.error(`DATABASE_URL is missing from ${file ?? 'the --env file'}.`);
  process.exit(1);
}
process.env.DATABASE_URL = url; // before the modules below read it
const { clearSubscriptionSecrets, pendingSubscriptionSecrets, veryfiClientSecret } = await import('../src/server/docintel/veryfiWebhook.ts');

console.log(`Database: ${new URL(url).hostname.split('.')[0]} (from ${file})`);
const clientSecret = veryfiClientSecret();
if (!clientSecret) {
  console.error('VERYFI_CLIENT_SECRET_KEY is missing from .env.');
  process.exit(1);
}
if (process.argv.includes('--clear')) {
  await clearSubscriptionSecrets();
  console.log('Deleted.');
} else {
  const found = await pendingSubscriptionSecrets(clientSecret);
  if (!found.length) console.log('No secret from the last 24 hours in this database. Save the webhook URL in Veryfi, then run this again.');
  for (const [i, p] of found.entries()) console.log(`${i === 0 ? 'Newest' : 'Older '}  ${new Date(p.at).toLocaleString()}  ${p.secret}`);
}
export {};
