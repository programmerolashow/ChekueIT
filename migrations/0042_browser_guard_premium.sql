-- ChekueIT Browser Guard becomes part of paid plans.

-- Which plans include it. The rule itself sits in the database: a free plan can never have it.
ALTER TABLE api_plans ADD COLUMN browser_guard boolean NOT NULL DEFAULT false;
UPDATE api_plans SET browser_guard = true WHERE price_monthly_kobo > 0 AND NOT is_default;
ALTER TABLE api_plans ADD CONSTRAINT api_plans_browser_guard_paid
  CHECK (NOT browser_guard OR (price_monthly_kobo > 0 AND NOT is_default));

-- Approving a link code now also gives the approving browser tab a one-time secret.
-- Only an extension in that same browser can read it, so nobody can be tricked into
-- approving a code that belongs to someone else's browser.
ALTER TABLE extension_link_codes ADD COLUMN confirm_hash text CHECK (confirm_hash IS NULL OR confirm_hash ~ '^[a-f0-9]{64}$');

-- Results of automatic website checks, shared by everyone so each site is looked up once.
-- Holds a hash of the site name and nothing about who visited it.
CREATE TABLE site_scans (
  host_hash   text PRIMARY KEY CHECK (host_hash ~ '^[a-f0-9]{64}$'),
  result      jsonb NOT NULL,
  checked_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL
);
CREATE INDEX site_scans_expires_idx ON site_scans (expires_at);
