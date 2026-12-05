-- 0004: Super Admin hardening (additive only).
-- A second factor for the admin panel (email + password, stored as a
-- PBKDF2 hash only), short-lived admin sessions bound to an IP, and an IP
-- allowlist for every /api/admin request.

-- One credential per administrator. The plaintext password is never stored.
CREATE TABLE admin_credentials (
  user_id          text PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  login_email      text NOT NULL CHECK (login_email = lower(login_email) AND char_length(login_email) BETWEEN 3 AND 254),
  password_hash    text NOT NULL CHECK (password_hash LIKE 'pbkdf2-sha256$%'),
  failed_attempts  integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until     timestamptz,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       text
);

-- Unlocked admin sessions. Only the SHA-256 of the token is stored.
CREATE TABLE admin_sessions (
  token_hash  text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  user_id     text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  ip          text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz
);
CREATE INDEX admin_sessions_user_idx ON admin_sessions (user_id, expires_at DESC);

-- When this table has rows, /api/admin answers only these addresses.
-- Entries are exact IPv4/IPv6 addresses or IPv4 CIDR ranges.
CREATE TABLE admin_ip_allowlist (
  entry     text PRIMARY KEY CHECK (char_length(entry) BETWEEN 2 AND 64),
  label     text CHECK (label IS NULL OR char_length(label) <= 80),
  added_by  text,
  added_at  timestamptz NOT NULL DEFAULT now()
);
