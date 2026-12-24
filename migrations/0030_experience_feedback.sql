-- 0030: ratings and feedback about ChekueIT itself. Question lists are in
-- src/shared/experienceFeedback.ts. A star rating measures satisfaction, never
-- how accurate a security result was.
CREATE TABLE experience_feedback (
  id                    text PRIMARY KEY CHECK (id ~ '^xfb_[a-f0-9]{20}$'),
  -- Null once the account is deleted.
  user_id               text REFERENCES app_users(id) ON DELETE SET NULL,
  account_type          text NOT NULL CHECK (account_type IN ('personal', 'developer', 'business', 'institution')),
  overall_rating        smallint NOT NULL CHECK (overall_rating BETWEEN 1 AND 5),
  expectation_level     text CHECK (expectation_level IN ('exceeds', 'meets', 'partial', 'does_not_meet')),
  ease_of_use           text CHECK (ease_of_use IN ('very_easy', 'easy', 'average', 'difficult', 'very_difficult')),
  helpfulness           text CHECK (helpfulness IN ('extremely', 'very', 'moderately', 'slightly', 'not_yet')),
  recommendation        text CHECK (recommendation IN ('definitely', 'probably', 'not_sure', 'probably_not', 'definitely_not')),
  favourite_features    text CHECK (char_length(favourite_features) <= 1000),
  improvement_suggestions text CHECK (char_length(improvement_suggestions) <= 1000),
  requested_features    text CHECK (char_length(requested_features) <= 1000),
  category_responses    jsonb NOT NULL DEFAULT '{}'::jsonb,
  additional_comments   text CHECK (char_length(additional_comments) <= 1000),
  status                text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'reviewed')),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
-- One a day per person: stops double sends, never blocks later feedback.
CREATE UNIQUE INDEX experience_feedback_daily_idx ON experience_feedback (user_id, ((created_at AT TIME ZONE 'UTC')::date));
CREATE INDEX experience_feedback_created_idx ON experience_feedback (created_at DESC);

-- "Was this result helpful?" One answer per check, kept apart from the ratings.
CREATE TABLE result_feedback (
  user_id          text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  verification_id  text NOT NULL REFERENCES verifications(id) ON DELETE CASCADE,
  helpful          boolean NOT NULL,
  comment          text CHECK (char_length(comment) <= 500),
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (verification_id, user_id)
);
CREATE INDEX result_feedback_user_idx ON result_feedback (user_id, created_at DESC);
CREATE INDEX result_feedback_created_idx ON result_feedback (created_at DESC);

-- When the person last answered or closed a request for feedback.
ALTER TABLE app_users ADD COLUMN feedback_prompted_at timestamptz, ADD COLUMN result_prompted_at timestamptz;
