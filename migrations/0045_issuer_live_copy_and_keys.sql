-- 1. The approved name and document type, next to approved_definition. Editing
--    a profile no longer switches it off, so what is live needs its own copy of
--    everything an administrator approved.
ALTER TABLE issuer_profiles ADD COLUMN approved_name text;
ALTER TABLE issuer_profiles ADD COLUMN approved_document_category text;
UPDATE issuer_profiles SET approved_name = name, approved_document_category = document_category WHERE approved_definition IS NOT NULL;

-- 2. A retired key signs nothing new, but the codes it signed stay valid.
--    Revoked is for a key somebody else may have: every code it signed fails.
ALTER TABLE issuer_signing_keys DROP CONSTRAINT issuer_signing_keys_status_check;
ALTER TABLE issuer_signing_keys ADD CONSTRAINT issuer_signing_keys_status_check CHECK (status IN ('active', 'retired', 'revoked'));
ALTER TABLE issuer_signing_keys ADD COLUMN retired_at timestamptz;
ALTER TABLE issuer_signing_keys ADD COLUMN revoke_reason text CHECK (revoke_reason IS NULL OR char_length(revoke_reason) <= 300);

-- 3. Checks through a signed QR code and the public page count too.
ALTER TABLE issuer_verification_events DROP CONSTRAINT issuer_verification_events_channel_check;
ALTER TABLE issuer_verification_events ADD CONSTRAINT issuer_verification_events_channel_check CHECK (channel IN ('app', 'api', 'test', 'qr', 'public'));
