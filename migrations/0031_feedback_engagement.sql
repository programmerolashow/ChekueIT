-- 0031: when to ask someone for feedback. Stores which kinds of features a
-- person has used (names only, never what they checked), found by the server
-- from work that finished. Rules are in src/server/feedbackEngagement.ts.
CREATE TABLE feedback_engagement (
  user_id            text PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  features           text[] NOT NULL DEFAULT '{}',
  first_eligible_at  timestamptz,
  last_shown_at      timestamptz,
  shown_count        integer NOT NULL DEFAULT 0 CHECK (shown_count >= 0),
  last_dismissed_at  timestamptz,
  dismissal_count    integer NOT NULL DEFAULT 0 CHECK (dismissal_count >= 0),
  next_reminder_at   timestamptz,
  submitted_at       timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

-- Anyone who already sent feedback is never asked.
INSERT INTO feedback_engagement (user_id, submitted_at)
SELECT user_id, min(created_at) FROM experience_feedback WHERE user_id IS NOT NULL GROUP BY user_id;

-- Replaced by the table above.
ALTER TABLE app_users DROP COLUMN feedback_prompted_at;
