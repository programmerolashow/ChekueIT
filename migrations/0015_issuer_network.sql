-- Issuer Verification Network: organisations teach ChekueIT how to recognise
-- their own documents. Verification always runs on the last ADMIN-APPROVED
-- snapshot of a profile; edits stay in draft until re-approved.

-- 1. Two more organisation review states (additive).
ALTER TABLE organizations DROP CONSTRAINT IF EXISTS organizations_verification_status_check;
ALTER TABLE organizations ADD CONSTRAINT organizations_verification_status_check
  CHECK (verification_status IN ('pending', 'under_review', 'info_requested', 'verified', 'rejected', 'suspended', 'revoked'));

-- 2. Verification profiles (one per document type an issuer produces).
CREATE TABLE issuer_profiles (
  id                 text PRIMARY KEY CHECK (id ~ '^ipf_[a-f0-9]{20}$'),
  org_id             text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name               text NOT NULL CHECK (char_length(name) BETWEEN 3 AND 120),
  document_category  text NOT NULL CHECK (char_length(document_category) BETWEEN 2 AND 80),
  -- Draft definition: { aliases[], domains[], fields[], variants[], rules[] } (validated in src/server/issuer/profile.ts)
  definition         jsonb NOT NULL DEFAULT '{}'::jsonb,
  status             text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'rejected', 'suspended')),
  -- The definition the engine uses. Only an admin approval writes it.
  approved_definition jsonb,
  approved_version   integer NOT NULL DEFAULT 0,
  approved_at        timestamptz,
  review_reason      text CHECK (review_reason IS NULL OR char_length(review_reason) <= 1000),
  reviewed_by        text REFERENCES app_users(id),
  reviewed_at        timestamptz,
  submitted_at       timestamptz,
  created_by         text NOT NULL REFERENCES app_users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX issuer_profiles_org_idx ON issuer_profiles (org_id, created_at DESC);
CREATE INDEX issuer_profiles_status_idx ON issuer_profiles (status, updated_at DESC);

-- 3. Public signing keys. ChekueIT never holds an issuer's private key.
CREATE TABLE issuer_signing_keys (
  id           text PRIMARY KEY CHECK (id ~ '^isk_[a-f0-9]{20}$'),
  org_id       text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kid          text NOT NULL UNIQUE CHECK (kid ~ '^[A-Za-z0-9._-]{4,64}$'),
  alg          text NOT NULL CHECK (alg IN ('EdDSA', 'ES256')),
  public_jwk   jsonb NOT NULL,
  fingerprint  text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  label        text CHECK (label IS NULL OR char_length(label) <= 80),
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_by   text NOT NULL REFERENCES app_users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz
);
CREATE INDEX issuer_signing_keys_org_idx ON issuer_signing_keys (org_id, created_at DESC);

-- 4. Issuer-side activity log for the portal's history and analytics.
-- No document content or personal data: only which profile ran and the outcome.
CREATE TABLE issuer_verification_events (
  id          bigserial PRIMARY KEY,
  org_id      text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  profile_id  text REFERENCES issuer_profiles(id) ON DELETE SET NULL,
  result      text NOT NULL CHECK (result IN ('issuer_confirmed', 'signature_valid', 'pattern_matched', 'inconclusive',
                                               'suspicious_indicators', 'tampering_detected', 'issuer_verification_failed')),
  channel     text NOT NULL DEFAULT 'app' CHECK (channel IN ('app', 'api', 'test')),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX issuer_verification_events_org_idx ON issuer_verification_events (org_id, created_at DESC);
