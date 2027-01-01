-- API request logs are deleted after 13 months (src/server/retention.ts). While
-- this is set, for example for a court case, one account's log is kept: past the
-- 13 months and past the deletion of the account. Who set it and why is in
-- admin_audit_logs. Only an addition.
ALTER TABLE app_users ADD COLUMN legal_hold_at timestamptz;
CREATE INDEX app_users_legal_hold_idx ON app_users (id) WHERE legal_hold_at IS NOT NULL;
