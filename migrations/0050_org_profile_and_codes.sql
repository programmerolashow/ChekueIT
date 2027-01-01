-- Organisation profile and QR codes. Only additions.

-- 1. What the organisation says about itself, and proof that it controls its
--    website: a DNS record carrying the token. The proof names the domain it was
--    made for, so a changed domain is not proved.
ALTER TABLE organizations
  ADD COLUMN description text CHECK (char_length(description) <= 600),
  ADD COLUMN website_proof_token text NOT NULL DEFAULT replace(gen_random_uuid()::text, '-', ''),
  ADD COLUMN website_proved_domain text,
  ADD COLUMN website_proved_at timestamptz;

-- 2. QR codes an organisation made. What is inside a signed code can name a
--    person, so only its fingerprint is kept, never the content.
CREATE TABLE organization_qr_codes (
  id               text PRIMARY KEY,
  org_id           text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind             text NOT NULL CHECK (kind IN ('link', 'signed')),
  reference        text NOT NULL CHECK (char_length(reference) BETWEEN 1 AND 128),
  -- signed: SHA-256 of the signed part. link: SHA-256 of the lower-case reference.
  fingerprint      text NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  kid              text,
  created_by       text REFERENCES app_users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  withdrawn_at     timestamptz,
  withdrawn_by     text REFERENCES app_users(id),
  withdraw_reason  text CHECK (char_length(withdraw_reason) <= 300),
  UNIQUE (org_id, kind, fingerprint),
  CHECK ((withdrawn_at IS NULL) = (withdraw_reason IS NULL))
);
CREATE INDEX organization_qr_codes_list_idx ON organization_qr_codes (org_id, created_at DESC, id);
