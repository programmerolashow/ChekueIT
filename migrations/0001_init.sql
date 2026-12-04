-- ChekueIT schema on Neon Postgres (replaces Firestore).
-- Identity lives in the neon_auth schema (Neon Managed Better Auth); user ids
-- here are the Neon Auth user id (JWT "sub"). The browser never connects to
-- this database: every read and write goes through the Worker, which enforces
-- the ownership rules that firestore.rules used to enforce.

-- Admins are configured here, not in code or env vars. Matched by verified email.
CREATE TABLE app_admins (
  email       text PRIMARY KEY CHECK (email = lower(email)),
  created_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO app_admins (email) VALUES ('olanrewajuillias@gmail.com');

CREATE TABLE app_users (
  id              text PRIMARY KEY,
  email           text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 254),
  display_name    text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 120),
  role            text NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'business', 'admin')),
  org_id          text,
  retention_days  integer NOT NULL DEFAULT 90 CHECK (retention_days BETWEEN 1 AND 3650),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE organizations (
  id               text PRIMARY KEY,
  name             text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 140),
  official_domain  text NOT NULL CHECK (char_length(official_domain) BETWEEN 3 AND 253),
  sector           text NOT NULL CHECK (char_length(sector) BETWEEN 2 AND 80),
  owner_id         text NOT NULL REFERENCES app_users(id),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organizations_owner_idx ON organizations (owner_id);

CREATE TABLE organization_members (
  org_id       text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id      text NOT NULL REFERENCES app_users(id),
  email        text NOT NULL,
  member_role  text NOT NULL CHECK (member_role IN ('owner', 'analyst', 'viewer')),
  added_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id)
);

CREATE TABLE authoritative_records (
  id                 text PRIMARY KEY,
  org_id             text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  reference_number   text NOT NULL CHECK (char_length(reference_number) BETWEEN 2 AND 128),
  sha256_hash        text NOT NULL CHECK (sha256_hash ~ '^[0-9a-f]{64}$'),
  document_category  text NOT NULL CHECK (char_length(document_category) BETWEEN 2 AND 100),
  recipient_name     text NOT NULL CHECK (char_length(recipient_name) BETWEEN 1 AND 140),
  issued_date        text NOT NULL CHECK (char_length(issued_date) BETWEEN 4 AND 40),
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_by         text NOT NULL REFERENCES app_users(id),
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX authoritative_records_hash_idx ON authoritative_records (sha256_hash);
CREATE INDEX authoritative_records_org_idx ON authoritative_records (org_id, created_at DESC);

CREATE TABLE verifications (
  id                   text PRIMARY KEY,
  reference_id         text NOT NULL CHECK (char_length(reference_id) BETWEEN 4 AND 64),
  owner_id             text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  org_id               text,
  type                 text NOT NULL CHECK (type IN ('document', 'qr', 'url')),
  subject_title        text NOT NULL CHECK (char_length(subject_title) BETWEEN 1 AND 240),
  risk_score           numeric NOT NULL CHECK (risk_score BETWEEN 0 AND 100),
  risk_classification  text NOT NULL CHECK (risk_classification IN ('Low Risk', 'Moderate Risk', 'Elevated Risk', 'High Risk', 'Critical Risk')),
  verification_status  text NOT NULL CHECK (verification_status IN ('VERIFIED', 'SAFE INDICATORS', 'SUSPICIOUS', 'HIGH RISK', 'UNVERIFIED', 'ANALYSIS FAILED')),
  summary              text NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 2000),
  report_payload       jsonb NOT NULL,
  -- Documents only; used by the duplicate-submission check.
  sha256_hash          text GENERATED ALWAYS AS (report_payload->>'sha256Hash') STORED,
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX verifications_owner_idx ON verifications (owner_id, created_at DESC);
CREATE INDEX verifications_created_idx ON verifications (created_at DESC);
CREATE INDEX verifications_owner_hash_idx ON verifications (owner_id, sha256_hash) WHERE sha256_hash IS NOT NULL;

CREATE TABLE api_keys (
  id            text PRIMARY KEY,
  owner_id      text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  org_id        text,
  name          text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 100),
  key_prefix    text NOT NULL CHECK (char_length(key_prefix) BETWEEN 6 AND 24),
  key_hash      text NOT NULL UNIQUE CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  usage_count   integer NOT NULL DEFAULT 0 CHECK (usage_count >= 0),
  last_used_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX api_keys_owner_idx ON api_keys (owner_id);

CREATE TABLE audit_logs (
  id           text PRIMARY KEY,
  actor_id     text NOT NULL,
  actor_email  text NOT NULL CHECK (char_length(actor_email) BETWEEN 3 AND 254),
  action       text NOT NULL CHECK (char_length(action) BETWEEN 2 AND 100),
  target_type  text NOT NULL CHECK (char_length(target_type) BETWEEN 2 AND 60),
  target_id    text NOT NULL CHECK (char_length(target_id) BETWEEN 1 AND 128),
  details      text NOT NULL CHECK (char_length(details) BETWEEN 1 AND 600),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_actor_idx ON audit_logs (actor_id, created_at DESC);
CREATE INDEX audit_logs_created_idx ON audit_logs (created_at DESC);

CREATE TABLE shared_reports (
  id                   text PRIMARY KEY CHECK (id ~ '^[a-zA-Z0-9_-]{16,128}$'),
  reference_id         text NOT NULL,
  type                 text NOT NULL CHECK (type IN ('document', 'qr', 'url')),
  subject_title        text NOT NULL,
  risk_score           numeric NOT NULL,
  risk_classification  text NOT NULL,
  verification_status  text NOT NULL,
  summary              text NOT NULL,
  report_payload       jsonb NOT NULL,
  original_created_at  text,
  integrity            text NOT NULL DEFAULT 'server_signed',
  created_at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE feedback (
  id                    text PRIMARY KEY,
  submitter_id          text NOT NULL,
  contact_email         text CHECK (contact_email IS NULL OR char_length(contact_email) <= 254),
  category              text NOT NULL CHECK (category IN ('feature_request', 'bug_report')),
  severity_or_priority  text NOT NULL CHECK (severity_or_priority IN ('low', 'medium', 'high')),
  subject               text NOT NULL CHECK (char_length(subject) BETWEEN 3 AND 140),
  message               text NOT NULL CHECK (char_length(message) BETWEEN 10 AND 2000),
  page_context          text NOT NULL CHECK (char_length(page_context) BETWEEN 1 AND 60),
  status                text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'reviewed', 'resolved')),
  created_at            timestamptz NOT NULL DEFAULT now()
);
