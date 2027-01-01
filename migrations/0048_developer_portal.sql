-- Developer portal: which API terms were accepted and when, a note on each key,
-- every webhook attempt, and an old webhook secret that keeps working for a
-- while after it is replaced. Only additions.
CREATE TABLE api_terms_acceptances (
  user_id      text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  version      text NOT NULL,
  accepted_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, version)
);

ALTER TABLE api_keys ADD COLUMN description text CHECK (char_length(description) <= 200);

ALTER TABLE webhook_endpoints
  ADD COLUMN previous_secret_encrypted text,
  ADD COLUMN previous_secret_expires_at timestamptz;

CREATE TABLE webhook_attempts (
  id           bigserial PRIMARY KEY,
  delivery_id  text NOT NULL REFERENCES webhook_deliveries(id) ON DELETE CASCADE,
  attempt      integer NOT NULL,
  status_code  integer,
  error        text,
  duration_ms  integer NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX webhook_attempts_delivery_idx ON webhook_attempts (delivery_id, id);
