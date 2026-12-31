/**
 * Tests must never reach a real payment account. Import this straight after
 * dotenv/config and before the app's own modules: it drops every payment key
 * that is live, or that cannot be told apart from a live one.
 */
import 'dotenv/config';

delete process.env.PAYSTACK_SECRET_KEY;
if (!process.env.PAYSTACK_TEST_SECRET_KEY?.startsWith('sk_test_')) delete process.env.PAYSTACK_TEST_SECRET_KEY;
if (!process.env.PADDLE_API_KEY?.startsWith('pdl_sdbx_')) delete process.env.PADDLE_API_KEY;
if (process.env.FLUTTERWAVE_ENVIRONMENT !== 'sandbox') {
  delete process.env.FLUTTERWAVE_PUBLIC_KEY;
  delete process.env.FLUTTERWAVE_SECRET_KEY;
}

// Billing tests run the real billing cycle over every subscription that is due,
// so they must never see the live database.
const LIVE_BRANCH = 'br-dry-rain-bhxylzud';
if (process.env.DATABASE_URL) {
  // The driver itself, not the app's modules: those must load after the test has set them up.
  const { neon } = await import('@neondatabase/serverless');
  const [r] = await neon(process.env.DATABASE_URL)`SELECT current_setting('neon.branch_id', true) AS branch`;
  if (r?.branch === LIVE_BRANCH) {
    console.error('DATABASE_URL points at the live database. Tests refuse to run on it.');
    process.exit(1);
  }
}
