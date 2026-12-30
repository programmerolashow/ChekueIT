-- 0043: Paddle as a third payment provider, for customers outside Nigeria.
-- Paddle is the seller: it adds and pays the sales tax of each country, and it
-- charges renewals itself. It cannot charge naira.
ALTER TABLE payments DROP CONSTRAINT payments_provider_check;
ALTER TABLE payments ADD CONSTRAINT payments_provider_check CHECK (provider IN ('paystack', 'flutterwave', 'paddle'));
ALTER TABLE subscriptions DROP CONSTRAINT subscriptions_provider_check;
ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_provider_check CHECK (provider IN ('paystack', 'flutterwave', 'paddle'));
ALTER TABLE provider_currencies DROP CONSTRAINT provider_currencies_provider_check;
ALTER TABLE provider_currencies ADD CONSTRAINT provider_currencies_provider_check CHECK (provider IN ('paystack', 'flutterwave', 'paddle'));

-- The company's own id for a payment, when it does not use our reference (txn_...).
ALTER TABLE payments ADD COLUMN provider_ref text CHECK (char_length(provider_ref) <= 100);
CREATE UNIQUE INDEX payments_provider_ref_key ON payments (provider, provider_ref) WHERE provider_ref IS NOT NULL;

-- The subscription at the company that renews this plan (sub_...). Empty when we charge renewals ourselves.
ALTER TABLE subscriptions ADD COLUMN provider_subscription_id text UNIQUE;

-- Every Paddle subscription of ours that is still charging someone. One that no
-- longer belongs to a running plan is cancelled at Paddle by the billing job.
-- No foreign key on purpose: a deleted account must still stop being charged.
CREATE TABLE paddle_subscriptions (
  id          text PRIMARY KEY CHECK (id ~ '^sub_[a-z0-9]{10,40}$'),
  user_id     text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  ended_at    timestamptz
);
CREATE INDEX paddle_subscriptions_open_idx ON paddle_subscriptions (created_at) WHERE ended_at IS NULL;

-- Currencies Paddle supports and we have prices for. Off until an administrator
-- switches them on in Billing, Regional prices.
INSERT INTO provider_currencies (provider, currency)
  SELECT 'paddle', c FROM unnest(ARRAY['USD','EUR','GBP','JPY','AUD','CAD','CHF','HKD','SGD','SEK','ARS','BRL','CLP','CNY','COP','CZK','DKK','HUF','ILS','INR','KRW','MXN','NOK','NZD','PEN','PLN','THB','TRY','TWD','UAH','ZAR']) AS c;
