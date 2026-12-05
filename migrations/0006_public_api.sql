-- 0006: public API platform (additive only).
-- Sandbox/live keys with scopes and expiry, API plans and quotas, request
-- log (usage, analytics, rate limiting), API verification jobs, idempotency,
-- webhooks with delivery history, and service health / status incidents.

-- ─── API keys: environment, scopes, expiry, rotation ───────────────────────
ALTER TABLE api_keys
  ADD COLUMN environment text NOT NULL DEFAULT 'live' CHECK (environment IN ('test', 'live')),
  ADD COLUMN scopes text[] NOT NULL DEFAULT ARRAY['urls:verify', 'qr:verify', 'documents:verify', 'issuers:verify', 'verifications:read', 'usage:read', 'webhooks:manage'],
  ADD COLUMN app_name text CHECK (app_name IS NULL OR char_length(app_name) <= 80),
  ADD COLUMN expires_at timestamptz,
  ADD COLUMN revoked_at timestamptz,
  ADD COLUMN rotated_from text,
  ADD COLUMN created_by text;
CREATE INDEX api_keys_org_idx ON api_keys (org_id) WHERE org_id IS NOT NULL;

-- ─── Plans (configured in the DB; no billing provider yet) ─────────────────
CREATE TABLE api_plans (
  id                   text PRIMARY KEY CHECK (id ~ '^[a-z0-9_]{2,32}$'),
  name                 text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 60),
  live_monthly_quota   integer NOT NULL CHECK (live_monthly_quota >= 0),
  test_monthly_quota   integer NOT NULL CHECK (test_monthly_quota >= 0),
  rate_per_minute      integer NOT NULL CHECK (rate_per_minute BETWEEN 1 AND 10000),
  max_upload_mb        integer NOT NULL CHECK (max_upload_mb BETWEEN 1 AND 10),
  max_keys             integer NOT NULL CHECK (max_keys BETWEEN 1 AND 500),
  max_webhooks         integer NOT NULL CHECK (max_webhooks BETWEEN 0 AND 100),
  is_default           boolean NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX api_plans_one_default ON api_plans (is_default) WHERE is_default;
INSERT INTO api_plans (id, name, live_monthly_quota, test_monthly_quota, rate_per_minute, max_upload_mb, max_keys, max_webhooks, is_default)
VALUES ('free', 'Free', 500, 1000, 30, 10, 10, 5, true);

-- Per-account API state. No row = default plan, access enabled.
CREATE TABLE api_accounts (
  user_id          text PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  plan_id          text NOT NULL REFERENCES api_plans(id),
  access           text NOT NULL DEFAULT 'enabled' CHECK (access IN ('enabled', 'suspended')),
  suspended_reason text CHECK (suspended_reason IS NULL OR char_length(suspended_reason) <= 500),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- ─── Request log: the single source for usage, quotas and analytics ────────
CREATE TABLE api_requests (
  id               text PRIMARY KEY,
  key_id           text,
  owner_id         text,
  org_id           text,
  environment      text CHECK (environment IN ('test', 'live')),
  method           text NOT NULL,
  endpoint         text NOT NULL CHECK (char_length(endpoint) <= 120),
  status_code      integer NOT NULL,
  error_code       text,
  duration_ms      integer NOT NULL CHECK (duration_ms >= 0),
  billable         boolean NOT NULL DEFAULT false,
  verification_id  text,
  ip               text,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX api_requests_key_time_idx ON api_requests (key_id, created_at DESC);
CREATE INDEX api_requests_owner_time_idx ON api_requests (owner_id, created_at DESC);
CREATE INDEX api_requests_time_idx ON api_requests (created_at DESC);

-- ─── Verification jobs created through the API ─────────────────────────────
CREATE TABLE api_verifications (
  id             text PRIMARY KEY CHECK (id ~ '^ver_[a-f0-9]{24}$'),
  key_id         text NOT NULL,
  owner_id       text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  org_id         text,
  environment    text NOT NULL CHECK (environment IN ('test', 'live')),
  type           text NOT NULL CHECK (type IN ('url', 'qr', 'document', 'issuer_document')),
  status         text NOT NULL CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
  input_summary  jsonb NOT NULL DEFAULT '{}'::jsonb,
  result         jsonb,
  error_code     text,
  error_message  text CHECK (error_message IS NULL OR char_length(error_message) <= 500),
  metadata       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  started_at     timestamptz,
  completed_at   timestamptz
);
CREATE INDEX api_verifications_owner_idx ON api_verifications (owner_id, environment, created_at DESC);
CREATE INDEX api_verifications_org_idx ON api_verifications (org_id, environment, created_at DESC) WHERE org_id IS NOT NULL;
CREATE INDEX api_verifications_open_idx ON api_verifications (status, created_at) WHERE status IN ('queued', 'processing');

-- ─── Idempotency (24 h) ────────────────────────────────────────────────────
CREATE TABLE api_idempotency (
  key_id           text NOT NULL,
  idempotency_key  text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 1 AND 255),
  request_hash     text NOT NULL,
  status_code      integer,
  response_body    jsonb,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (key_id, idempotency_key)
);
CREATE INDEX api_idempotency_created_idx ON api_idempotency (created_at);

-- ─── Webhooks ──────────────────────────────────────────────────────────────
CREATE TABLE webhook_endpoints (
  id                text PRIMARY KEY CHECK (id ~ '^whk_[a-f0-9]{24}$'),
  owner_id          text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  org_id            text,
  environment       text NOT NULL CHECK (environment IN ('test', 'live')),
  url               text NOT NULL CHECK (url LIKE 'https://%' AND char_length(url) <= 2048),
  description       text CHECK (description IS NULL OR char_length(description) <= 200),
  events            text[] NOT NULL,
  -- AES-GCM ciphertext of the signing secret (key derived from a Worker secret).
  secret_encrypted  text NOT NULL,
  secret_prefix     text NOT NULL,
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  disabled_reason   text,
  consecutive_failures integer NOT NULL DEFAULT 0,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX webhook_endpoints_owner_idx ON webhook_endpoints (owner_id, environment);

CREATE TABLE webhook_deliveries (
  id                text PRIMARY KEY CHECK (id ~ '^evt_[a-f0-9]{24}$'),
  endpoint_id       text NOT NULL REFERENCES webhook_endpoints(id) ON DELETE CASCADE,
  owner_id          text NOT NULL,
  event             text NOT NULL,
  payload           jsonb NOT NULL,
  status            text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed')),
  attempts          integer NOT NULL DEFAULT 0,
  next_attempt_at   timestamptz,
  last_status_code  integer,
  last_error        text,
  last_duration_ms  integer,
  created_at        timestamptz NOT NULL DEFAULT now(),
  delivered_at      timestamptz
);
CREATE INDEX webhook_deliveries_due_idx ON webhook_deliveries (next_attempt_at) WHERE status = 'pending';
CREATE INDEX webhook_deliveries_endpoint_idx ON webhook_deliveries (endpoint_id, created_at DESC);

-- ─── Service health and status page ────────────────────────────────────────
CREATE TABLE service_checks (
  id          bigserial PRIMARY KEY,
  component   text NOT NULL,
  status      text NOT NULL CHECK (status IN ('operational', 'degraded', 'down', 'not_configured')),
  latency_ms  integer,
  checked_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX service_checks_component_idx ON service_checks (component, checked_at DESC);

CREATE TABLE status_incidents (
  id           text PRIMARY KEY,
  kind         text NOT NULL CHECK (kind IN ('incident', 'maintenance', 'announcement')),
  title        text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 140),
  message      text NOT NULL CHECK (char_length(message) BETWEEN 3 AND 2000),
  impact       text NOT NULL DEFAULT 'minor' CHECK (impact IN ('none', 'minor', 'major', 'critical')),
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  starts_at    timestamptz NOT NULL DEFAULT now(),
  resolved_at  timestamptz,
  created_by   text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX status_incidents_time_idx ON status_incidents (starts_at DESC);
