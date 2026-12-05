-- 0007: inputs for queued asynchronous API jobs (documents run from the cron
-- trigger, which is not bound by the 30 s post-response limit). Rows are
-- deleted as soon as the job starts, so uploaded files are not retained.
CREATE TABLE api_job_inputs (
  verification_id  text PRIMARY KEY REFERENCES api_verifications(id) ON DELETE CASCADE,
  fields           jsonb NOT NULL DEFAULT '{}'::jsonb,
  file_base64      text,
  file_name        text,
  created_at       timestamptz NOT NULL DEFAULT now()
);
