-- A logo for a verified organisation. Only additions.
--
-- ChekueIT looks at every logo before the public sees it, because a logo can be
-- used to pass for somebody else. The file is in the private bucket, at
-- logos/<organisation>/<id>.png.
ALTER TABLE organizations
  ADD COLUMN logo_id text CHECK (logo_id ~ '^lgo_[a-f0-9]{20}$'),
  ADD COLUMN logo_waiting_id text CHECK (logo_waiting_id ~ '^lgo_[a-f0-9]{20}$'),
  ADD COLUMN logo_waiting_since timestamptz,
  ADD COLUMN logo_refused_reason text CHECK (char_length(logo_refused_reason) <= 1000),
  ADD CONSTRAINT organizations_logo_waiting CHECK ((logo_waiting_id IS NULL) = (logo_waiting_since IS NULL));
CREATE INDEX organizations_logo_waiting_idx ON organizations (logo_waiting_since) WHERE logo_waiting_id IS NOT NULL;
