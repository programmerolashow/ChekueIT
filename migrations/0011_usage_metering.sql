-- 0011: in-app usage metering (additive only).
-- Plans gain an in-app monthly check limit (NULL = unlimited) and admin-facing
-- fields. usage_counters enforces limits atomically (one row per subject and
-- period); usage_events is the per-check ledger. Guests are identified only by
-- a keyed hash of their IP address, never the address itself.

ALTER TABLE api_plans
  ADD COLUMN app_monthly_checks integer CHECK (app_monthly_checks IS NULL OR app_monthly_checks >= 0),
  ADD COLUMN description text CHECK (description IS NULL OR char_length(description) <= 300),
  ADD COLUMN active boolean NOT NULL DEFAULT true;

UPDATE api_plans
SET app_monthly_checks = 100,
    description = 'Free plan: 100 checks a month in the app, plus a sandbox and a small live quota for the API.',
    updated_at = now()
WHERE id = 'free';

-- subject: 'user:<app user id>' or 'guest:<hmac of ip>'.
-- period:  'm:YYYY-MM' (monthly, UTC) or 'd:YYYY-MM-DD' (daily, UTC).
CREATE TABLE usage_counters (
  subject     text NOT NULL CHECK (char_length(subject) BETWEEN 6 AND 120),
  period      text NOT NULL CHECK (period ~ '^(m:\d{4}-\d{2}|d:\d{4}-\d{2}-\d{2})$'),
  used        integer NOT NULL DEFAULT 0 CHECK (used >= 0),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (subject, period)
);

CREATE TABLE usage_events (
  id          text PRIMARY KEY CHECK (id ~ '^use_[a-f0-9]{24}$'),
  subject     text NOT NULL,
  user_id     text,
  channel     text NOT NULL CHECK (channel IN ('app')),
  kind        text NOT NULL CHECK (kind IN ('url', 'qr', 'document')),
  period      text NOT NULL,
  status      text NOT NULL CHECK (status IN ('reserved', 'counted', 'refunded')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  settled_at  timestamptz
);
CREATE INDEX usage_events_user_idx ON usage_events (user_id, created_at DESC) WHERE user_id IS NOT NULL;
CREATE INDEX usage_events_time_idx ON usage_events (created_at DESC);
