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
