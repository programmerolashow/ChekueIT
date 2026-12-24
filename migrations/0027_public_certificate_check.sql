-- Public certificate check: anyone can ask a verified organisation's page
-- whether a reference number was issued. Off until the owner turns it on.
ALTER TABLE organizations ADD COLUMN public_check boolean NOT NULL DEFAULT false;
CREATE INDEX authoritative_records_org_reference_idx ON authoritative_records (org_id, lower(reference_number));
