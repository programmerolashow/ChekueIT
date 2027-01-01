-- Organisations: pausing one member, handing the organisation to another member,
-- and asking ChekueIT to lift a suspension. Only additions.
ALTER TABLE organization_members ADD COLUMN suspended_at timestamptz
  CHECK (suspended_at IS NULL OR member_role <> 'owner');

ALTER TABLE organizations ADD COLUMN reinstatement_requested_at timestamptz;

CREATE TABLE organization_transfers (
  id            text PRIMARY KEY,
  org_id        text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  from_user     text NOT NULL REFERENCES app_users(id),
  to_user       text NOT NULL REFERENCES app_users(id),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL DEFAULT now() + interval '7 days',
  responded_at  timestamptz,
  CHECK (from_user <> to_user)
);
CREATE UNIQUE INDEX organization_transfers_open_idx ON organization_transfers (org_id) WHERE status = 'pending';
