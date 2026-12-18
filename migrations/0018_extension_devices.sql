-- ChekueIT Browser Guard: linking the browser extension to an account with a
-- device code (no password ever enters the extension).
-- Codes and tokens are stored only as SHA-256 hashes.

CREATE TABLE extension_link_codes (
  id                text PRIMARY KEY CHECK (id ~ '^elc_[a-f0-9]{20}$'),
  user_code_hash    text NOT NULL UNIQUE CHECK (user_code_hash ~ '^[a-f0-9]{64}$'),
  poll_secret_hash  text NOT NULL UNIQUE CHECK (poll_secret_hash ~ '^[a-f0-9]{64}$'),
  device_name       text NOT NULL CHECK (char_length(device_name) BETWEEN 1 AND 80),
  user_id           text REFERENCES app_users(id) ON DELETE CASCADE,
  approved_at       timestamptz,
  claimed_at        timestamptz,
  expires_at        timestamptz NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX extension_link_codes_expires_idx ON extension_link_codes (expires_at);

-- A linked browser. The token only authorises verification calls
-- (/api/extension/*), never account or data routes.
CREATE TABLE extension_devices (
  id            text PRIMARY KEY CHECK (id ~ '^ext_[a-f0-9]{20}$'),
  user_id       text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  device_name   text NOT NULL CHECK (char_length(device_name) BETWEEN 1 AND 80),
  token_hash    text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz
);
CREATE INDEX extension_devices_user_idx ON extension_devices (user_id) WHERE revoked_at IS NULL;
