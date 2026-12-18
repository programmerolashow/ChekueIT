-- Community Scam Reporting Network.
-- Users report suspicious things; reports about the same identifier are grouped
-- into one indicator. A report NEVER becomes threat intelligence on its own:
--   unreviewed  → nothing is published or used
--   corroborated → several distinct reporters (automatic), still not used as evidence of harm
--   confirmed   → a moderator confirmed it; only these feed the verification engine
--   rejected    → a moderator decided it is not a scam

CREATE TABLE community_indicators (
  id                  text PRIMARY KEY CHECK (id ~ '^cin_[a-f0-9]{20}$'),
  kind                text NOT NULL CHECK (kind IN ('url', 'domain', 'phone', 'email', 'handle', 'payment_account', 'message')),
  -- Normalised value (lowercased host, E.164-ish phone, etc.) and its SHA-256.
  value_normalized    text NOT NULL CHECK (char_length(value_normalized) BETWEEN 1 AND 500),
  value_hash          text NOT NULL CHECK (value_hash ~ '^[a-f0-9]{64}$'),
  status              text NOT NULL DEFAULT 'unreviewed' CHECK (status IN ('unreviewed', 'corroborated', 'confirmed', 'rejected')),
  report_count        integer NOT NULL DEFAULT 0 CHECK (report_count >= 0),
  distinct_reporters  integer NOT NULL DEFAULT 0 CHECK (distinct_reporters >= 0),
  top_category        text,
  first_reported_at   timestamptz NOT NULL DEFAULT now(),
  last_reported_at    timestamptz NOT NULL DEFAULT now(),
  review_note         text CHECK (review_note IS NULL OR char_length(review_note) <= 1000),
  reviewed_by         text REFERENCES app_users(id),
  reviewed_at         timestamptz,
  UNIQUE (kind, value_hash)
);
CREATE INDEX community_indicators_status_idx ON community_indicators (status, last_reported_at DESC);

CREATE TABLE community_reports (
  id                    text PRIMARY KEY CHECK (id ~ '^crp_[a-f0-9]{20}$'),
  reporter_id           text NOT NULL REFERENCES app_users(id),
  category              text NOT NULL CHECK (category IN (
                          'suspicious_url', 'fake_website', 'phone_number', 'scam_message', 'fake_job', 'email_address',
                          'impersonation', 'payment_request', 'qr_code', 'fake_business')),
  indicator_id          text REFERENCES community_indicators(id) ON DELETE SET NULL,
  subject_kind          text CHECK (subject_kind IS NULL OR subject_kind IN ('url', 'domain', 'phone', 'email', 'handle', 'payment_account', 'message')),
  subject_value         text CHECK (subject_value IS NULL OR char_length(subject_value) <= 500),
  description           text NOT NULL CHECK (char_length(description) BETWEEN 10 AND 2000),
  evidence_text         text CHECK (evidence_text IS NULL OR char_length(evidence_text) <= 4000),
  -- [{ key, mime, size, sha256 }] objects in the private evidence bucket. Never public.
  evidence_files        jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(evidence_files) = 'array' AND jsonb_array_length(evidence_files) <= 3),
  visibility            text NOT NULL DEFAULT 'private' CHECK (visibility IN ('public', 'private')),
  status                text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'needs_info', 'approved', 'rejected', 'duplicate', 'escalated')),
  duplicate_of          text REFERENCES community_reports(id) ON DELETE SET NULL,
  -- Public text after moderator redaction; only approved public reports show it.
  public_summary        text CHECK (public_summary IS NULL OR char_length(public_summary) <= 600),
  moderator_note        text CHECK (moderator_note IS NULL OR char_length(moderator_note) <= 1000),
  reviewed_by           text REFERENCES app_users(id),
  reviewed_at           timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX community_reports_reporter_idx ON community_reports (reporter_id, created_at DESC);
CREATE INDEX community_reports_status_idx ON community_reports (status, created_at DESC);
CREATE INDEX community_reports_indicator_idx ON community_reports (indicator_id, created_at DESC);

-- Accounts barred from reporting (abuse), without suspending the whole account.
CREATE TABLE community_reporter_bans (
  user_id     text PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  reason      text NOT NULL CHECK (char_length(reason) BETWEEN 5 AND 500),
  banned_by   text NOT NULL REFERENCES app_users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
