-- 0009: mandatory account onboarding (additive only).
-- Account type, platform role (admin_roles), organisation role
-- (organization_members.member_role), verification status
-- (organizations.verification_status) and entitlements stay separate.
-- Option lists match src/shared/onboarding.ts.

-- ─── People ─────────────────────────────────────────────────────────────────
ALTER TABLE app_users
  ADD COLUMN first_name text CHECK (first_name IS NULL OR char_length(first_name) BETWEEN 1 AND 80),
  ADD COLUMN last_name text CHECK (last_name IS NULL OR char_length(last_name) BETWEEN 1 AND 80),
  ADD COLUMN phone text CHECK (phone IS NULL OR phone ~ '^\+?[0-9 ()-]{7,20}$'),
  ADD COLUMN country text CHECK (country IS NULL OR country ~ '^[A-Z]{2}$'),
  ADD COLUMN region text CHECK (region IS NULL OR char_length(region) BETWEEN 1 AND 80),
  ADD COLUMN account_type text CHECK (account_type IS NULL OR account_type IN ('personal', 'developer', 'business', 'institution')),
  -- Set only by the Worker after the onboarding transaction commits.
  ADD COLUMN onboarding_completed_at timestamptz;

CREATE INDEX app_users_account_type_idx ON app_users (account_type);

-- ─── Developer profile ─────────────────────────────────────────────────────
CREATE TABLE developer_profiles (
  user_id             text PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  developer_type      text NOT NULL CHECK (developer_type IN ('independent', 'software_engineer', 'freelancer', 'startup_founder', 'agency', 'team_member', 'other')),
  primary_role        text NOT NULL CHECK (primary_role IN ('frontend', 'backend', 'fullstack', 'mobile', 'devops', 'architect', 'other')),
  primary_technology  text NOT NULL CHECK (primary_technology IN ('javascript', 'python', 'php', 'java', 'csharp', 'go', 'ruby', 'other')),
  intents             text[] NOT NULL CHECK (cardinality(intents) BETWEEN 1 AND 8
                        AND intents <@ ARRAY['website', 'mobile_app', 'backend', 'saas', 'fintech', 'enterprise', 'personal_testing', 'other']),
  project_name        text CHECK (project_name IS NULL OR char_length(project_name) <= 120),
  website_url         text CHECK (website_url IS NULL OR (website_url ~ '^https?://' AND char_length(website_url) <= 300)),
  repository_url      text CHECK (repository_url IS NULL OR (repository_url ~ '^https?://' AND char_length(repository_url) <= 300)),
  expected_usage      text NOT NULL CHECK (expected_usage IN ('testing', 'low', 'medium', 'high', 'enterprise', 'not_sure')),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- ─── Organisations: business and institution details ───────────────────────
-- An institution may have no website; its official email domain is used instead.
ALTER TABLE organizations ALTER COLUMN official_domain DROP NOT NULL;

ALTER TABLE organizations
  ADD COLUMN account_category text NOT NULL DEFAULT 'business' CHECK (account_category IN ('business', 'institution')),
  ADD COLUMN display_name text CHECK (display_name IS NULL OR char_length(display_name) BETWEEN 2 AND 140),
  ADD COLUMN legal_form text CHECK (legal_form IS NULL OR legal_form IN ('private_limited', 'public_limited', 'sole_proprietorship', 'partnership', 'startup', 'non_profit', 'cooperative', 'other')),
  ADD COLUMN country text CHECK (country IS NULL OR country ~ '^[A-Z]{2}$'),
  ADD COLUMN region text CHECK (region IS NULL OR char_length(region) BETWEEN 1 AND 80),
  ADD COLUMN address text CHECK (address IS NULL OR char_length(address) BETWEEN 5 AND 300),
  ADD COLUMN registration_scheme text CHECK (registration_scheme IS NULL OR registration_scheme IN ('cac_rc', 'cac_bn', 'cac_it', 'other', 'none')),
  ADD COLUMN registration_number text CHECK (registration_number IS NULL OR char_length(registration_number) BETWEEN 2 AND 40),
  ADD COLUMN tax_id text CHECK (tax_id IS NULL OR char_length(tax_id) BETWEEN 4 AND 30),
  ADD COLUMN intended_uses text[] NOT NULL DEFAULT '{}' CHECK (cardinality(intended_uses) <= 10),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX organizations_category_idx ON organizations (account_category, verification_status);

-- Authorised representative (one per organisation; the person who registered it).
CREATE TABLE organization_representatives (
  org_id      text PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  user_id     text NOT NULL REFERENCES app_users(id),
  full_name   text NOT NULL CHECK (char_length(full_name) BETWEEN 2 AND 140),
  job_title   text NOT NULL CHECK (char_length(job_title) BETWEEN 2 AND 100),
  email       text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 254),
  phone       text NOT NULL CHECK (phone ~ '^\+?[0-9 ()-]{7,20}$'),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Issuer details. Issuer capabilities follow organizations.verification_status,
-- which only an administrator can set to 'verified'.
CREATE TABLE institution_profiles (
  org_id                   text PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  category                 text NOT NULL CHECK (category IN ('university', 'polytechnic', 'college', 'government_agency', 'professional_body', 'financial_institution', 'healthcare', 'certification_body', 'other')),
  accreditation_number     text CHECK (accreditation_number IS NULL OR char_length(accreditation_number) BETWEEN 2 AND 60),
  accreditation_authority  text CHECK (accreditation_authority IS NULL OR char_length(accreditation_authority) BETWEEN 2 AND 140),
  official_email_domain    text CHECK (official_email_domain IS NULL OR official_email_domain ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'),
  updated_at               timestamptz NOT NULL DEFAULT now()
);
