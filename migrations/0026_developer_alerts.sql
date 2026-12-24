-- Developer alerts: which warnings a developer wants and where they go.
-- No row means the defaults below. developer_alert_log makes each alert go out
-- once, whichever channels are on.
CREATE TABLE developer_alert_prefs (
  user_id         text PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  quota_app       boolean NOT NULL DEFAULT true,
  quota_email     boolean NOT NULL DEFAULT false,
  webhook_app     boolean NOT NULL DEFAULT true,
  webhook_email   boolean NOT NULL DEFAULT false,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE developer_alert_log (
  dedupe_key  text PRIMARY KEY CHECK (char_length(dedupe_key) <= 200),
  user_id     text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX developer_alert_log_user_idx ON developer_alert_log (user_id);

-- Finding the request behind a verification.
CREATE INDEX api_requests_verification_idx ON api_requests (verification_id) WHERE verification_id IS NOT NULL;
