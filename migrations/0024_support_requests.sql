-- 0024: support requests from the public Support page share the feedback inbox.
ALTER TABLE feedback DROP CONSTRAINT IF EXISTS feedback_category_check;
ALTER TABLE feedback ADD CONSTRAINT feedback_category_check
  CHECK (category IN ('feature_request', 'bug_report', 'support_request'));
