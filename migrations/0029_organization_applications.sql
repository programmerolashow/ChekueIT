-- 0029: requests to become an organisation account. Nobody becomes a business
-- or institution by themselves: an administrator approves the request first.
-- Option lists match src/shared/orgApplication.ts.
CREATE TABLE organization_applications (
  id                    text PRIMARY KEY CHECK (id ~ '^oap_[a-f0-9]{20}$'),
  reference             text NOT NULL UNIQUE,
  user_id               text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  status                text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_review', 'under_review', 'more_info_required', 'approved', 'rejected', 'withdrawn')),
  -- Goes up with every change, so two people cannot act on the same version.
  version               integer NOT NULL DEFAULT 1,
  current_account_type  text,
  full_name             text CHECK (char_length(full_name) <= 140),
  phone                 text CHECK (char_length(phone) <= 30),
  job_title             text CHECK (char_length(job_title) <= 100),
  category              text CHECK (category IN ('business', 'organization', 'institution', 'issuing_institution')),
  institution_category  text CHECK (institution_category IN ('university', 'polytechnic', 'college', 'government_agency', 'professional_body', 'financial_institution', 'healthcare', 'certification_body', 'other')),
  legal_name            text CHECK (char_length(legal_name) <= 140),
  country               text CHECK (country ~ '^[A-Z]{2}$'),
  region                text CHECK (char_length(region) <= 80),
  city                  text CHECK (char_length(city) <= 80),
  website               text CHECK (char_length(website) <= 300),
  email                 text CHECK (char_length(email) <= 254),
  registration_scheme   text CHECK (registration_scheme IN ('cac_rc', 'cac_bn', 'cac_it', 'other', 'none')),
  registration_number   text CHECK (char_length(registration_number) <= 40),
  description           text CHECK (char_length(description) <= 1000),
  reason                text CHECK (char_length(reason) <= 1000),
  authority_evidence    text CHECK (char_length(authority_evidence) <= 1000),
  additional_info       text CHECK (char_length(additional_info) <= 1000),
  -- Written by the reviewer for the applicant.
  admin_feedback        text CHECK (char_length(admin_feedback) <= 1000),
  -- Deferred: approval sets this and creates the organisation in one transaction.
  org_id                text REFERENCES organizations(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  reviewed_by           text REFERENCES app_users(id) ON DELETE SET NULL,
  submitted_at          timestamptz,
  decided_at            timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (status IN ('draft', 'withdrawn') OR (submitted_at IS NOT NULL AND full_name IS NOT NULL AND phone IS NOT NULL AND job_title IS NOT NULL
    AND category IS NOT NULL AND legal_name IS NOT NULL AND country IS NOT NULL AND email IS NOT NULL)),
  CHECK (status NOT IN ('rejected', 'more_info_required') OR admin_feedback IS NOT NULL)
);
-- One open request per person.
CREATE UNIQUE INDEX organization_applications_open_idx ON organization_applications (user_id)
  WHERE status IN ('draft', 'pending_review', 'under_review', 'more_info_required');
CREATE INDEX organization_applications_user_idx ON organization_applications (user_id, created_at DESC);
CREATE INDEX organization_applications_queue_idx ON organization_applications (status, submitted_at DESC);

-- Private files in R2; served only to the applicant and to reviewers.
CREATE TABLE organization_application_documents (
  id              text PRIMARY KEY CHECK (id ~ '^oad_[a-f0-9]{20}$'),
  application_id  text NOT NULL REFERENCES organization_applications(id) ON DELETE CASCADE,
  kind            text NOT NULL CHECK (kind IN ('registration', 'authority', 'supporting')),
  name            text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  mime            text NOT NULL CHECK (mime IN ('application/pdf', 'image/png', 'image/jpeg', 'image/webp')),
  size            integer NOT NULL CHECK (size > 0),
  sha256          text NOT NULL,
  storage_key     text NOT NULL UNIQUE,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organization_application_documents_idx ON organization_application_documents (application_id, created_at);

-- Status history. The message is shown to the applicant.
CREATE TABLE organization_application_events (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  application_id  text NOT NULL REFERENCES organization_applications(id) ON DELETE CASCADE,
  status          text NOT NULL,
  by_admin        boolean NOT NULL,
  actor_id        text REFERENCES app_users(id) ON DELETE SET NULL,
  message         text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organization_application_events_idx ON organization_application_events (application_id, id);

-- Internal: never returned by any route outside /api/admin.
CREATE TABLE organization_application_notes (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  application_id  text NOT NULL REFERENCES organization_applications(id) ON DELETE CASCADE,
  author_id       text REFERENCES app_users(id) ON DELETE SET NULL,
  note            text NOT NULL CHECK (char_length(note) BETWEEN 2 AND 1000),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organization_application_notes_idx ON organization_application_notes (application_id, id);
