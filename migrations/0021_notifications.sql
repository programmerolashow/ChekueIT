-- 0021: in-app notifications for every account (the bell in the top bar).
--
-- * One row per approved community report, shared by all accounts. The text is
--   built when it is read, so withdrawing an approval removes it everywhere.
-- * app_users.notifications_seen_at: anything newer is unread. Starts at now(),
--   so existing and new accounts don't open to a pile of old alerts.

CREATE TABLE notifications (
  id            text PRIMARY KEY CHECK (id ~ '^ntf_[a-f0-9]{20}$'),
  kind          text NOT NULL DEFAULT 'scam_report' CHECK (kind IN ('scam_report')),
  report_id     text NOT NULL UNIQUE REFERENCES community_reports(id) ON DELETE CASCADE,
  indicator_id  text REFERENCES community_indicators(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_created_idx ON notifications (created_at DESC);
CREATE INDEX notifications_indicator_idx ON notifications (indicator_id, created_at DESC) WHERE indicator_id IS NOT NULL;

ALTER TABLE app_users ADD COLUMN notifications_seen_at timestamptz NOT NULL DEFAULT now();
