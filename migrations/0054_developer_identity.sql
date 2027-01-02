-- Developer identity: a GitHub or GitLab account, proved by signing in there
-- (OAuth), linked to an existing ChekueIT account. Only additions.
-- Access tokens are used once and never stored, so there is no column for them.

CREATE TABLE developer_identities (
  id                bigserial PRIMARY KEY,
  user_id           text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  provider          text NOT NULL CHECK (provider IN ('github', 'gitlab')),
  -- Host the account lives on: the same number on another GitLab is another person.
  instance          text NOT NULL CHECK (char_length(instance) BETWEEN 1 AND 253),
  -- The provider's own number for the account. Names and email addresses can change hands.
  provider_user_id  text NOT NULL CHECK (provider_user_id ~ '^[0-9]{1,20}$'),
  username          text NOT NULL CHECK (char_length(username) BETWEEN 1 AND 255),
  display_name      text CHECK (char_length(display_name) <= 255),
  email             text CHECK (char_length(email) <= 254),
  avatar_url        text CHECK (avatar_url ~ '^https://' AND char_length(avatar_url) <= 600),
  profile_url       text CHECK (profile_url ~ '^https://' AND char_length(profile_url) <= 600),
  verified_at       timestamptz NOT NULL DEFAULT now(),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, instance, provider_user_id),
  UNIQUE (user_id, provider)
);

-- No row means not_started.
CREATE TABLE developer_verifications (
  user_id           text PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  status            text NOT NULL CHECK (status IN ('pending', 'verified', 'failed', 'disconnected', 'requires_reverification')),
  primary_provider  text CHECK (primary_provider IN ('github', 'gitlab')),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE developer_verification_events (
  id          bigserial PRIMARY KEY,
  user_id     text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  provider    text CHECK (provider IN ('github', 'gitlab')),
  event_type  text NOT NULL CHECK (event_type IN ('started', 'linked', 'failed', 'disconnected', 'reverification_required')),
  detail      text CHECK (char_length(detail) <= 100),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX developer_verification_events_user_idx ON developer_verification_events (user_id, created_at);

-- One sign-in at GitHub or GitLab that has started and not come back yet. Used once.
CREATE TABLE developer_oauth_states (
  state_hash               text PRIMARY KEY,
  user_id                  text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  provider                 text NOT NULL CHECK (provider IN ('github', 'gitlab')),
  browser_hash             text NOT NULL,
  code_verifier_encrypted  text NOT NULL,
  expires_at               timestamptz NOT NULL,
  created_at               timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX developer_oauth_states_user_idx ON developer_oauth_states (user_id);

-- The one rule for using the API. Business and institution accounts were approved
-- by an administrator, and platform administrators were named by one.
CREATE FUNCTION developer_identity_ok(uid text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM developer_verifications WHERE user_id = uid AND status = 'verified')
      OR EXISTS (SELECT 1 FROM app_users WHERE id = uid AND account_type IN ('business', 'institution'))
      OR EXISTS (SELECT 1 FROM admin_roles WHERE user_id = uid AND role IN ('SUPER_ADMIN', 'ADMIN'))
$$;
