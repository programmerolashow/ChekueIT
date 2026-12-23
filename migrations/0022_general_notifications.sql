-- 0022: notifications beyond scam alerts.
--
-- * user_id: NULL = everyone, otherwise only that account.
-- * scam_report rows still take their text from the report when read; every
--   other kind stores its own title and body.
-- * dedupe_key: an event that can run twice (renewals, limits) notifies once.
-- * page: the app page a tap opens.

ALTER TABLE notifications
  DROP CONSTRAINT notifications_kind_check,
  ALTER COLUMN kind DROP DEFAULT,
  ALTER COLUMN report_id DROP NOT NULL,
  ADD COLUMN user_id text REFERENCES app_users(id) ON DELETE CASCADE,
  ADD COLUMN title text CHECK (title IS NULL OR char_length(title) BETWEEN 3 AND 120),
  ADD COLUMN body text CHECK (body IS NULL OR char_length(body) BETWEEN 1 AND 600),
  ADD COLUMN page text CHECK (page IS NULL OR page ~ '^[a-z]{2,30}$'),
  ADD COLUMN dedupe_key text UNIQUE CHECK (dedupe_key IS NULL OR char_length(dedupe_key) <= 200),
  ADD COLUMN created_by text REFERENCES app_users(id) ON DELETE SET NULL,
  ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('scam_report', 'announcement', 'report_update', 'organization', 'billing', 'usage')),
  ADD CONSTRAINT notifications_shape_check CHECK (
    CASE WHEN kind = 'scam_report' THEN report_id IS NOT NULL AND user_id IS NULL
         WHEN kind = 'announcement' THEN report_id IS NULL AND user_id IS NULL AND title IS NOT NULL AND body IS NOT NULL
         ELSE report_id IS NULL AND user_id IS NOT NULL AND title IS NOT NULL AND body IS NOT NULL END);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC) WHERE user_id IS NOT NULL;
