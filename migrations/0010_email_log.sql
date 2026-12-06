-- 0010: account email log (additive only).
-- One row per email ChekueIT tries to send. dedupe_key makes sending
-- idempotent (e.g. one welcome email per user and account type); a row only
-- goes back to 'sending' from 'failed' or 'skipped'. Bodies are not stored.

CREATE TABLE email_log (
  id           text PRIMARY KEY,
  dedupe_key   text NOT NULL UNIQUE CHECK (char_length(dedupe_key) BETWEEN 3 AND 200),
  user_id      text REFERENCES app_users(id) ON DELETE SET NULL,
  kind         text NOT NULL CHECK (char_length(kind) BETWEEN 2 AND 60),
  to_email     text NOT NULL CHECK (char_length(to_email) BETWEEN 3 AND 254),
  subject      text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 200),
  status       text NOT NULL CHECK (status IN ('sending', 'sent', 'failed', 'skipped')),
  provider_id  text,
  error        text CHECK (error IS NULL OR char_length(error) <= 500),
  attempts     integer NOT NULL DEFAULT 1 CHECK (attempts >= 1),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_log_user_idx ON email_log (user_id, created_at DESC);
CREATE INDEX email_log_status_idx ON email_log (status, created_at DESC);
