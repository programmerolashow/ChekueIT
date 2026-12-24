-- 0025: organisation workspace: team invites, opt-in shared checks, review
-- replies, organisation activity, revocation details and saved link batches.

-- Invites are matched to the invited person's VERIFIED email after sign-in, so
-- there is no secret link to leak.
CREATE TABLE organization_invites (
  id           text PRIMARY KEY CHECK (id ~ '^inv_[a-f0-9]{16}$'),
  org_id       text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email        text NOT NULL CHECK (email = lower(email) AND char_length(email) BETWEEN 3 AND 254),
  member_role  text NOT NULL CHECK (member_role IN ('analyst', 'viewer')),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  invited_by   text NOT NULL REFERENCES app_users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL DEFAULT now() + interval '14 days',
  responded_at timestamptz
);
CREATE UNIQUE INDEX organization_invites_one_pending ON organization_invites (org_id, email) WHERE status = 'pending';
CREATE INDEX organization_invites_email_idx ON organization_invites (email) WHERE status = 'pending';

-- NULL = this member does not share checks. Only checks made after this time
-- are visible to the team, so turning it on never exposes older ones.
ALTER TABLE organization_members ADD COLUMN share_checks_since timestamptz;
CREATE INDEX organization_members_user_idx ON organization_members (user_id);
CREATE INDEX verifications_org_idx ON verifications (org_id, created_at DESC) WHERE org_id IS NOT NULL;

ALTER TABLE audit_logs ADD COLUMN org_id text;
CREATE INDEX audit_logs_org_idx ON audit_logs (org_id, created_at DESC) WHERE org_id IS NOT NULL;

ALTER TABLE authoritative_records
  ADD COLUMN revoked_at timestamptz,
  ADD COLUMN revoked_by text REFERENCES app_users(id),
  ADD COLUMN revoke_reason text CHECK (revoke_reason IS NULL OR char_length(revoke_reason) BETWEEN 5 AND 500);
CREATE INDEX authoritative_records_ref_idx ON authoritative_records (org_id, lower(reference_number));

-- What the organisation tells the reviewer.
CREATE TABLE organization_review_replies (
  id          bigserial PRIMARY KEY,
  org_id      text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  author_id   text NOT NULL REFERENCES app_users(id),
  message     text NOT NULL CHECK (char_length(message) BETWEEN 10 AND 2000),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organization_review_replies_org_idx ON organization_review_replies (org_id, created_at DESC);

CREATE TABLE link_batches (
  id          text PRIMARY KEY CHECK (id ~ '^lbt_[a-f0-9]{16}$'),
  org_id      text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  created_by  text NOT NULL REFERENCES app_users(id),
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX link_batches_org_idx ON link_batches (org_id, created_at DESC);

CREATE TABLE link_batch_items (
  batch_id             text NOT NULL REFERENCES link_batches(id) ON DELETE CASCADE,
  position             integer NOT NULL CHECK (position BETWEEN 1 AND 50),
  url                  text NOT NULL CHECK (char_length(url) BETWEEN 4 AND 2048),
  status               text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'done', 'failed')),
  verification_id      text,
  verification_status  text,
  risk_score           numeric,
  risk_classification  text,
  error                text CHECK (error IS NULL OR char_length(error) <= 300),
  finished_at          timestamptz,
  PRIMARY KEY (batch_id, position)
);
