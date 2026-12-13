-- Agreement Intelligence: saved analyses of terms, privacy policies and other
-- agreements. Only the report is stored (with the short excerpts it quotes),
-- never the full submitted document. Rows are visible to their owner only
-- (enforced by the Worker; administrators get no content access here).

CREATE TABLE agreement_analyses (
  id                  text PRIMARY KEY CHECK (id ~ '^agr_[a-f0-9]{24}$'),
  owner_id            text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  reference_id        text NOT NULL CHECK (char_length(reference_id) BETWEEN 4 AND 64),
  title               text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 240),
  organization_name   text CHECK (organization_name IS NULL OR char_length(organization_name) BETWEEN 1 AND 160),
  document_type       text NOT NULL CHECK (document_type IN ('terms', 'privacy', 'cookie', 'subscription', 'eula', 'service', 'other')),
  source_kind         text NOT NULL CHECK (source_kind IN ('text', 'file', 'url')),
  source_name         text CHECK (source_name IS NULL OR char_length(source_name) <= 2048),
  risk_score          integer NOT NULL CHECK (risk_score BETWEEN 0 AND 100),
  risk_band           text NOT NULL CHECK (risk_band IN ('Low Concern', 'Moderate Concern', 'Elevated Concern', 'High Concern', 'Very High Concern')),
  findings_count      integer NOT NULL DEFAULT 0 CHECK (findings_count >= 0),
  high_concern_count  integer NOT NULL DEFAULT 0 CHECK (high_concern_count >= 0),
  report              jsonb NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agreement_analyses_owner_idx ON agreement_analyses (owner_id, created_at DESC);

-- In-app metering: an agreement analysis counts as one check.
ALTER TABLE usage_events DROP CONSTRAINT usage_events_kind_check;
ALTER TABLE usage_events ADD CONSTRAINT usage_events_kind_check CHECK (kind IN ('url', 'qr', 'document', 'agreement'));
