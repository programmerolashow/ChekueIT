-- 0032: Network & device security. One row per finished assessment; the report
-- holds its findings, evidence, gaps and advice. Wi-Fi passwords are never
-- sent to the server, and a sign-in page is kept as its domain only.
CREATE TABLE security_assessments (
  id          text PRIMARY KEY CHECK (id ~ '^nsa_[a-f0-9]{20}$'),
  user_id     text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('wifi', 'device_exposure')),
  -- Network name or device type, as shown in history.
  subject     text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 80),
  level       text NOT NULL CHECK (level IN ('low', 'moderate', 'high', 'critical', 'inconclusive')),
  -- Null when there was too little to go on.
  risk_score  integer CHECK (risk_score BETWEEN 0 AND 100),
  report      jsonb NOT NULL CHECK (jsonb_typeof(report) = 'object'),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((level = 'inconclusive') = (risk_score IS NULL))
);
CREATE INDEX security_assessments_user_idx ON security_assessments (user_id, created_at DESC);
