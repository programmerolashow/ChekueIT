-- 0002: Super Admin foundation (additive only).
-- Roles bound to the immutable user id, admin audit trail, account status,
-- organisation review workflow, DB-backed platform settings.
-- Constraints that tighten existing data live in 0003.

-- ─── Accounts ───────────────────────────────────────────────────────────────
ALTER TABLE app_users
  ADD COLUMN status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  ADD COLUMN suspended_reason text CHECK (suspended_reason IS NULL OR char_length(suspended_reason) <= 500),
  ADD COLUMN last_seen_at timestamptz;

CREATE INDEX app_users_created_idx ON app_users (created_at DESC);
CREATE INDEX app_users_status_idx ON app_users (status);

-- ─── Administrative roles (one per user; permissions are derived in code) ──
CREATE TABLE admin_roles (
  user_id     text PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  role        text NOT NULL CHECK (role IN ('SUPER_ADMIN', 'ADMIN', 'SECURITY_ADMIN', 'SUPPORT_ADMIN', 'BILLING_ADMIN')),
  granted_by  text REFERENCES app_users(id),
  granted_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX admin_roles_role_idx ON admin_roles (role);

-- ─── Administrative audit trail (append-only enforced in 0003) ─────────────
CREATE TABLE admin_audit_logs (
  id           text PRIMARY KEY,
  actor_id     text NOT NULL,
  actor_email  text NOT NULL CHECK (char_length(actor_email) BETWEEN 3 AND 254),
  actor_role   text NOT NULL,
  action       text NOT NULL CHECK (char_length(action) BETWEEN 2 AND 100),
  target_type  text NOT NULL CHECK (char_length(target_type) BETWEEN 2 AND 60),
  target_id    text NOT NULL CHECK (char_length(target_id) BETWEEN 1 AND 128),
  reason       text CHECK (reason IS NULL OR char_length(reason) <= 1000),
  metadata     jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip           text,
  result       text NOT NULL DEFAULT 'success' CHECK (result IN ('success', 'denied', 'failed')),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX admin_audit_logs_created_idx ON admin_audit_logs (created_at DESC);
CREATE INDEX admin_audit_logs_actor_idx ON admin_audit_logs (actor_id, created_at DESC);
CREATE INDEX admin_audit_logs_target_idx ON admin_audit_logs (target_type, target_id);

-- ─── Organisations: category + review workflow ─────────────────────────────
-- New organisations start 'pending'. Only 'verified' issuers can produce an
-- issuer-confirmed (VERIFIED) document result.
ALTER TABLE organizations
  ADD COLUMN org_type text NOT NULL DEFAULT 'business' CHECK (org_type IN (
    'business', 'company', 'financial_institution', 'recruitment_agency',
    'professional_body', 'government', 'educational_institution', 'other')),
  ADD COLUMN verification_status text NOT NULL DEFAULT 'pending' CHECK (verification_status IN (
    'pending', 'info_requested', 'verified', 'rejected', 'suspended')),
  ADD COLUMN website text CHECK (website IS NULL OR char_length(website) <= 253),
  ADD COLUMN contact_email text CHECK (contact_email IS NULL OR char_length(contact_email) <= 254),
  ADD COLUMN review_reason text CHECK (review_reason IS NULL OR char_length(review_reason) <= 1000),
  ADD COLUMN reviewed_by text REFERENCES app_users(id),
  ADD COLUMN reviewed_at timestamptz;

CREATE INDEX organizations_status_idx ON organizations (verification_status, created_at DESC);

-- ─── Platform settings (feature configuration lives in the DB) ─────────────
CREATE TABLE system_settings (
  key         text PRIMARY KEY CHECK (key ~ '^[a-z0-9_.]{2,64}$'),
  value       jsonb NOT NULL,
  updated_by  text REFERENCES app_users(id),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- ─── Bootstrap: existing email-based admins become SUPER_ADMIN, bound to ───
-- their user id. No email is hardcoded here; future super admins are
-- provisioned with scripts/bootstrap-super-admin.ts, never through the API.
INSERT INTO admin_roles (user_id, role)
SELECT u.id, 'SUPER_ADMIN'
FROM app_admins a
JOIN app_users u ON lower(u.email) = a.email
ON CONFLICT (user_id) DO NOTHING;
