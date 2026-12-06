-- 0012: plans per audience with prices, and Paystack billing (additive only).
--
-- * Every plan belongs to one audience: personal, organization (business and
--   institution accounts) or developer. Each audience has one default (free)
--   plan. Prices are stored in kobo, VAT-exclusive, VAT is added at checkout
--   (setting vat_percent).
-- * effective_plan_id(uid) is the single rule for "which plan is this person
--   on" (see the function below).
-- * One subscription per account (UNIQUE user_id). Payments are the money
--   ledger, revenue reads only payments with status 'success' (less refunds).
-- * billing_events makes webhook processing idempotent.

-- ─── Plans ─────────────────────────────────────────────────────────────────
DROP INDEX api_plans_one_default;

ALTER TABLE api_plans
  ADD COLUMN audience text NOT NULL DEFAULT 'personal' CHECK (audience IN ('personal', 'organization', 'developer')),
  ADD COLUMN price_monthly_kobo bigint NOT NULL DEFAULT 0 CHECK (price_monthly_kobo >= 0),
  ADD COLUMN price_yearly_kobo bigint NOT NULL DEFAULT 0 CHECK (price_yearly_kobo >= 0),
  ADD COLUMN sort_order integer NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX api_plans_one_default_per_audience ON api_plans (audience) WHERE is_default;

-- The existing default plan becomes Personal Free (same limits as before).
UPDATE api_plans SET audience = 'personal', sort_order = 0,
  description = '100 checks a month for documents, links and QR codes.', updated_at = now()
WHERE id = 'free';

-- Yearly = monthly x 12 x 0.9 (10% off). Prices in kobo.
-- "Unlimited" plans carry a high fair-use limit, stated in their description.
INSERT INTO api_plans (id, audience, name, description, app_monthly_checks, live_monthly_quota, test_monthly_quota, rate_per_minute, max_upload_mb, max_keys, max_webhooks, is_default, price_monthly_kobo, price_yearly_kobo, sort_order) VALUES
  ('personal_plus',      'personal',     'Plus',      '1,000 checks a month for documents, links and QR codes.',                         1000,   500,    1000,   30,  10, 10,  5,  false, 200000,  2160000,  1),
  ('personal_unlimited', 'personal',     'Unlimited', 'Unlimited checks under a fair-use limit of 10,000 a month.',                      10000,  500,    1000,   30,  10, 10,  5,  false, 500000,  5400000,  2),
  ('business_free',      'organization', 'Free',      '300 checks a month for your organisation.',                                       300,    500,    1000,   30,  10, 10,  5,  true,  0,       0,        0),
  ('business_plus',      'organization', 'Plus',      '3,000 checks a month, plus 5,000 live API requests.',                             3000,   5000,   10000,  60,  10, 10,  5,  false, 1000000, 10800000, 1),
  ('business_pro',       'organization', 'Pro',       '10,000 checks a month, plus 25,000 live API requests.',                           10000,  25000,  25000,  120, 10, 25,  10, false, 2500000, 27000000, 2),
  ('business_unlimited', 'organization', 'Unlimited', 'Unlimited checks under a fair-use limit of 30,000 a month, plus 100,000 live API requests.', 30000, 100000, 100000, 300, 10, 100, 25, false, 5000000, 54000000, 3),
  ('developer_free',     'developer',    'Free',      '500 live API requests and 1,000 sandbox requests a month.',                       100,    500,    1000,   30,  10, 10,  5,  true,  0,       0,        0),
  ('developer_plus',     'developer',    'Plus',      '10,000 live API requests a month.',                                               500,    10000,  10000,  60,  10, 10,  5,  false, 507000,  5475600,  1),
  ('developer_pro',      'developer',    'Pro',       '50,000 live API requests a month.',                                               2000,   50000,  50000,  120, 10, 25,  10, false, 1215000, 13122000, 2),
  ('developer_unlimited','developer',    'Unlimited', 'Unlimited API requests under a fair-use limit of 250,000 a month.',              5000,   250000, 100000, 300, 10, 100, 25, false, 2500000, 27000000, 3);

CREATE OR REPLACE FUNCTION plan_audience_for(account_type text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE account_type WHEN 'developer' THEN 'developer' WHEN 'business' THEN 'organization' WHEN 'institution' THEN 'organization' ELSE 'personal' END
$$;

-- ─── Subscriptions (one per account) ───────────────────────────────────────
CREATE TABLE subscriptions (
  id                    text PRIMARY KEY CHECK (id ~ '^sub_[a-f0-9]{24}$'),
  user_id               text NOT NULL UNIQUE REFERENCES app_users(id) ON DELETE CASCADE,
  plan_id               text NOT NULL REFERENCES api_plans(id),
  billing_interval      text NOT NULL CHECK (billing_interval IN ('monthly', 'yearly')),
  status                text NOT NULL CHECK (status IN ('active', 'past_due', 'cancelled', 'expired', 'suspended')),
  current_period_start  timestamptz NOT NULL,
  current_period_end    timestamptz NOT NULL,
  cancel_at_period_end  boolean NOT NULL DEFAULT false,
  -- Downgrade or interval change scheduled for the next renewal.
  pending_plan_id       text REFERENCES api_plans(id),
  pending_interval      text CHECK (pending_interval IS NULL OR pending_interval IN ('monthly', 'yearly')),
  grace_until           timestamptz,
  renewal_attempt_at    timestamptz,
  renewal_attempts      integer NOT NULL DEFAULT 0,
  provider              text NOT NULL DEFAULT 'paystack' CHECK (provider IN ('paystack')),
  -- Reusable card authorisation for renewals, AES-GCM encrypted (never sent to the browser).
  authorization_enc     text,
  card_brand            text,
  card_last4            text CHECK (card_last4 IS NULL OR card_last4 ~ '^[0-9]{4}$'),
  card_exp              text,
  customer_code         text,
  suspended_reason      text CHECK (suspended_reason IS NULL OR char_length(suspended_reason) <= 500),
  ended_at              timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX subscriptions_due_idx ON subscriptions (status, current_period_end);

-- Which plan a person is on, in order:
--   1. a paid subscription in force (active, or past due inside its grace period),
--   2. a plan an administrator gave them (api_accounts.plan_id, unless it is a free default),
--   3. the free plan of their audience.
CREATE OR REPLACE FUNCTION effective_plan_id(uid text) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    (SELECT s.plan_id FROM subscriptions s
      WHERE s.user_id = uid
        AND ((s.status = 'active' AND s.current_period_end > now() - interval '1 day')
          OR (s.status = 'past_due' AND s.grace_until > now()))),
    (SELECT a.plan_id FROM api_accounts a JOIN api_plans p ON p.id = a.plan_id
      WHERE a.user_id = uid AND NOT p.is_default),
    (SELECT p.id FROM api_plans p WHERE p.is_default AND p.audience = plan_audience_for((SELECT account_type FROM app_users WHERE id = uid))),
    (SELECT id FROM api_plans WHERE is_default AND audience = 'personal')
  )
$$;

-- ─── Payments: the billing money ledger ────────────────────────────────────
CREATE TABLE payments (
  id                text PRIMARY KEY CHECK (id ~ '^pay_[a-f0-9]{24}$'),
  user_id           text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  reference         text NOT NULL UNIQUE CHECK (char_length(reference) BETWEEN 8 AND 100),
  provider          text NOT NULL DEFAULT 'paystack' CHECK (provider IN ('paystack')),
  purpose           text NOT NULL CHECK (purpose IN ('new', 'upgrade', 'renewal')),
  plan_id           text NOT NULL REFERENCES api_plans(id),
  billing_interval  text NOT NULL CHECK (billing_interval IN ('monthly', 'yearly')),
  -- Amounts in kobo. subtotal = plan price - credit, total = subtotal + vat.
  price_kobo        bigint NOT NULL CHECK (price_kobo >= 0),
  credit_kobo       bigint NOT NULL DEFAULT 0 CHECK (credit_kobo >= 0),
  subtotal_kobo     bigint NOT NULL CHECK (subtotal_kobo >= 0),
  vat_rate          numeric(5,2) NOT NULL CHECK (vat_rate >= 0 AND vat_rate <= 50),
  vat_kobo          bigint NOT NULL CHECK (vat_kobo >= 0),
  total_kobo        bigint NOT NULL CHECK (total_kobo > 0),
  currency          text NOT NULL DEFAULT 'NGN' CHECK (currency = 'NGN'),
  status            text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'success', 'failed', 'abandoned', 'refunded', 'partially_refunded')),
  refunded_kobo     bigint NOT NULL DEFAULT 0 CHECK (refunded_kobo >= 0),
  channel           text,
  gateway_response  text,
  failure_reason    text,
  -- For renewals the period is fixed when the charge is created.
  period_start      timestamptz,
  period_end        timestamptz,
  initiated_by      text NOT NULL DEFAULT 'user' CHECK (initiated_by IN ('user', 'system')),
  paid_at           timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (total_kobo = subtotal_kobo + vat_kobo),
  CHECK (refunded_kobo <= total_kobo)
);
CREATE INDEX payments_user_idx ON payments (user_id, created_at DESC);
CREATE INDEX payments_status_idx ON payments (status, created_at DESC);

-- ─── Invoices: one per successful payment ──────────────────────────────────
CREATE SEQUENCE invoice_number_seq START 1001;
CREATE TABLE invoices (
  id              text PRIMARY KEY CHECK (id ~ '^inv_[a-f0-9]{24}$'),
  number          text NOT NULL UNIQUE,
  payment_id      text NOT NULL UNIQUE REFERENCES payments(id),
  user_id         text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  bill_to_name    text NOT NULL,
  bill_to_email   text NOT NULL,
  description     text NOT NULL,
  price_kobo      bigint NOT NULL,
  credit_kobo     bigint NOT NULL,
  subtotal_kobo   bigint NOT NULL,
  vat_rate        numeric(5,2) NOT NULL,
  vat_kobo        bigint NOT NULL,
  total_kobo      bigint NOT NULL,
  period_start    timestamptz NOT NULL,
  period_end      timestamptz NOT NULL,
  issued_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX invoices_user_idx ON invoices (user_id, issued_at DESC);

-- ─── Provider events (idempotency) ─────────────────────────────────────────
CREATE TABLE billing_events (
  provider     text NOT NULL,
  event_key    text NOT NULL CHECK (char_length(event_key) BETWEEN 3 AND 200),
  event_type   text NOT NULL,
  reference    text,
  outcome      text,
  received_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, event_key)
);
CREATE INDEX billing_events_time_idx ON billing_events (received_at DESC);
