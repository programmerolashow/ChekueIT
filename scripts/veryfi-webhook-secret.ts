/**
 * Shows the secret Veryfi sent when you saved the webhook URL, so you can
 * enter it in the Veryfi portal. Uses DATABASE_URL and VERYFI_CLIENT_SECRET_KEY in .env.
 *   npm run veryfi:secret             show it
 *   npm run veryfi:secret -- --clear  delete it once Veryfi has accepted it
 */
import 'dotenv/config';
import { clearSubscriptionSecrets, pendingSubscriptionSecrets, veryfiClientSecret } from '../src/server/docintel/veryfiWebhook.ts';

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
  if (!found.length) console.log('No secret from the last 24 hours. Save the webhook URL in Veryfi, then run this again.');
  for (const [i, p] of found.entries()) console.log(`${i === 0 ? 'Newest' : 'Older '}  ${new Date(p.at).toLocaleString()}  ${p.secret}`);
}
