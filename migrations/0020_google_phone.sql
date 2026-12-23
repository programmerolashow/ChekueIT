-- 0020: every account that signs in with Google gets a phone number, stored
-- against that Google account.
--
-- * phone_google_id: the Google account id (neon_auth.account."accountId") the
--   number belongs to.
-- * phone_source: 'google' = read from the Google account, 'user' = typed in.
--   Neither is proof of ownership; no SMS code is sent.
-- * phone_google_checked_at: when Google was last asked, so it is asked once.
-- * phone_required_since: only sign-ins after this moment need a number, so
--   people who are still signed in are not interrupted.

ALTER TABLE app_users
  ADD COLUMN phone_source text CHECK (phone_source IN ('google', 'user')),
  ADD COLUMN phone_google_id text CHECK (phone_google_id IS NULL OR char_length(phone_google_id) BETWEEN 1 AND 64),
  ADD COLUMN phone_linked_at timestamptz,
  ADD COLUMN phone_google_checked_at timestamptz;

INSERT INTO system_settings (key, value)
VALUES ('phone_required_since', to_jsonb(to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')))
ON CONFLICT (key) DO NOTHING;
