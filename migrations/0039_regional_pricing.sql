-- 0039: prices in every country's currency, worked out from the naira prices.
-- api_plans stays the baseline and is not touched. Columns named *_kobo hold
-- whole numbers of the smallest unit of the row's currency (kobo for naira).

-- One line per try at fetching rates, so a failing source is visible.
CREATE TABLE exchange_rate_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provider text NOT NULL,
  ok boolean NOT NULL,
  detail text CHECK (char_length(detail) <= 500),
  currencies integer NOT NULL DEFAULT 0,
  effective_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX exchange_rate_runs_recent ON exchange_rate_runs (created_at DESC);

-- Rate history. rate = units of currency for 1 NGN.
CREATE TABLE exchange_rates (
  base text NOT NULL DEFAULT 'NGN' CHECK (base = 'NGN'),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  rate numeric(38, 18) NOT NULL CHECK (rate > 0),
  provider text NOT NULL,
  effective_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (currency, effective_at, provider)
);

-- What administrators decided. country '' = every country that uses the currency.
-- No row = parity, shown, default rounding.
CREATE TABLE regional_rules (
  country text NOT NULL DEFAULT '' CHECK (country = '' OR country ~ '^[A-Z]{2}$'),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$' AND currency <> 'NGN'),
  enabled boolean NOT NULL DEFAULT true,
  adjustment_bps integer NOT NULL DEFAULT 0 CHECK (adjustment_bps BETWEEN -9000 AND 30000),
  min_monthly_minor bigint CHECK (min_monthly_minor > 0),
  rounding jsonb,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (country, currency)
);
CREATE TABLE regional_overrides (
  country text NOT NULL DEFAULT '' CHECK (country = '' OR country ~ '^[A-Z]{2}$'),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$' AND currency <> 'NGN'),
  plan_id text NOT NULL REFERENCES api_plans (id) ON DELETE CASCADE,
  monthly_minor bigint NOT NULL CHECK (monthly_minor > 0),
  yearly_minor bigint NOT NULL CHECK (yearly_minor > 0),
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (country, currency, plan_id)
);

-- Published prices never change; a new version replaces them for new subscribers.
CREATE TABLE price_versions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  calculation integer NOT NULL,
  rates_effective_at timestamptz NOT NULL,
  published_by text NOT NULL,
  note text CHECK (char_length(note) <= 500),
  published_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE regional_prices (
  version_id bigint NOT NULL REFERENCES price_versions (id) ON DELETE CASCADE,
  country text NOT NULL DEFAULT '',
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  plan_id text NOT NULL REFERENCES api_plans (id) ON DELETE CASCADE,
  base_monthly_kobo bigint NOT NULL,
  base_yearly_kobo bigint NOT NULL,
  rate numeric(38, 18) NOT NULL,
  adjustment_bps integer NOT NULL,
  monthly_minor bigint NOT NULL CHECK (monthly_minor > 0),
  yearly_minor bigint NOT NULL CHECK (yearly_minor > 0),
  source text NOT NULL CHECK (source IN ('rate', 'override')),
  PRIMARY KEY (version_id, currency, country, plan_id)
);

-- What each payment company may charge. Off until an administrator confirms the
-- company has approved it for our account; tried_on = started in their sandbox.
CREATE TABLE provider_currencies (
  provider text NOT NULL CHECK (provider IN ('paystack', 'flutterwave')),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  enabled boolean NOT NULL DEFAULT false,
  tried_on date,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, currency)
);
INSERT INTO provider_currencies (provider, currency, enabled, tried_on) VALUES ('paystack', 'NGN', true, '2026-12-28'), ('flutterwave', 'NGN', true, '2026-12-28');
INSERT INTO provider_currencies (provider, currency, tried_on)
  SELECT 'flutterwave', c, '2026-12-28' FROM unnest(ARRAY['USD','GBP','EUR','CAD','GHS','KES','ZAR','INR','AUD','AED','SAR','JPY','CHF','BRL','SGD','NZD','XOF','XAF','UGX','TZS','RWF','EGP']) AS c;

-- The price and currency someone agreed to stay with their subscription.
ALTER TABLE subscriptions
  ADD COLUMN currency text NOT NULL DEFAULT 'NGN' CHECK (currency ~ '^[A-Z]{3}$'),
  ADD COLUMN price_minor bigint CHECK (price_minor > 0),
  ADD COLUMN pending_price_minor bigint CHECK (pending_price_minor > 0),
  ADD COLUMN price_version_id bigint REFERENCES price_versions (id) ON DELETE SET NULL;
UPDATE subscriptions s SET price_minor = COALESCE(
  (SELECT NULLIF(p.price_kobo, 0) FROM payments p
    WHERE p.user_id = s.user_id AND p.plan_id = s.plan_id AND p.billing_interval = s.billing_interval AND p.status IN ('success', 'partially_refunded')
    ORDER BY p.paid_at DESC LIMIT 1),
  (SELECT NULLIF(CASE WHEN s.billing_interval = 'yearly' THEN pl.price_yearly_kobo ELSE pl.price_monthly_kobo END, 0) FROM api_plans pl WHERE pl.id = s.plan_id));

ALTER TABLE payments DROP CONSTRAINT payments_currency_check;
ALTER TABLE payments ADD CONSTRAINT payments_currency_check CHECK (currency ~ '^[A-Z]{3}$');
ALTER TABLE payments ADD COLUMN price_version_id bigint REFERENCES price_versions (id) ON DELETE SET NULL;
ALTER TABLE invoices ADD COLUMN currency text NOT NULL DEFAULT 'NGN' CHECK (currency ~ '^[A-Z]{3}$');
