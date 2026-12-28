-- Flutterwave as a second payment provider, next to Paystack.
-- payments.provider: who took this payment. subscriptions.provider: who holds
-- the saved card used for renewals. Existing rows stay 'paystack'.
ALTER TABLE payments DROP CONSTRAINT payments_provider_check;
ALTER TABLE payments ADD CONSTRAINT payments_provider_check CHECK (provider IN ('paystack', 'flutterwave'));
ALTER TABLE subscriptions DROP CONSTRAINT subscriptions_provider_check;
ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_provider_check CHECK (provider IN ('paystack', 'flutterwave'));
