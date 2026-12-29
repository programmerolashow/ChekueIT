-- 0040: complaints (support tickets). One complaint keeps one reference for
-- life; messages, staff notes, developer escalations, files and history all
-- point at it. Option lists match src/shared/complaints.ts.
CREATE TABLE complaints (
  id                 text PRIMARY KEY CHECK (id ~ '^cmp_[a-f0-9]{20}$'),
  reference          text NOT NULL UNIQUE CHECK (reference ~ '^CMP-[A-Z2-9]{8}$'),
  user_id            text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  category           text NOT NULL CHECK (category IN ('technical', 'account', 'payment', 'verification', 'sentry', 'security_privacy', 'feature_request', 'general', 'other')),
  feature            text NOT NULL CHECK (feature ~ '^[a-z_]{2,30}$'),
  subject            text NOT NULL CHECK (char_length(subject) BETWEEN 3 AND 140),
  description        text NOT NULL CHECK (char_length(description) BETWEEN 10 AND 4000),
  -- The browser's own description of itself when the complaint was sent.
  device             text CHECK (char_length(device) <= 400),
  priority           text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status             text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'under_review', 'awaiting_user', 'escalated', 'in_development', 'awaiting_verification', 'resolved', 'closed', 'reopened')),
  assigned_to        text REFERENCES app_users(id) ON DELETE SET NULL,
  tags               text[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 10),
  reopen_count       integer NOT NULL DEFAULT 0,
  last_user_at       timestamptz NOT NULL DEFAULT now(),
  last_staff_at      timestamptz,
  user_seen_at       timestamptz NOT NULL DEFAULT now(),
  acknowledged_at    timestamptz,
  resolved_at        timestamptz,
  closed_at          timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX complaints_user_idx ON complaints (user_id, created_at DESC);
CREATE INDEX complaints_queue_idx ON complaints (status, created_at DESC);
CREATE INDEX complaints_assigned_idx ON complaints (assigned_to, status) WHERE assigned_to IS NOT NULL;
CREATE INDEX complaints_similar_idx ON complaints (category, feature, created_at DESC);

-- The conversation: everything here is shown to the person who complained.
CREATE TABLE complaint_messages (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  complaint_id  text NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  actor_id      text REFERENCES app_users(id) ON DELETE SET NULL,
  from_staff    boolean NOT NULL,
  body          text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX complaint_messages_idx ON complaint_messages (complaint_id, id);

-- Internal: a table of its own, so nothing that serves the customer reads it.
-- 'support' = support's own notes, 'developer' = the talk between support and developers.
CREATE TABLE complaint_notes (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  complaint_id  text NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('support', 'developer')),
  actor_id      text REFERENCES app_users(id) ON DELETE SET NULL,
  actor_role    text NOT NULL,
  body          text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX complaint_notes_idx ON complaint_notes (complaint_id, id);

CREATE TABLE complaint_escalations (
  id             text PRIMARY KEY CHECK (id ~ '^esc_[a-f0-9]{20}$'),
  complaint_id   text NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  status         text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'investigating', 'in_progress', 'fix_implemented', 'ready_for_testing', 'returned', 'cannot_reproduce', 'blocked')),
  summary        text NOT NULL CHECK (char_length(summary) BETWEEN 5 AND 200),
  description    text NOT NULL CHECK (char_length(description) BETWEEN 10 AND 4000),
  steps          text CHECK (char_length(steps) <= 4000),
  expected       text CHECK (char_length(expected) <= 2000),
  actual         text CHECK (char_length(actual) <= 2000),
  feature        text NOT NULL CHECK (feature ~ '^[a-z_]{2,30}$'),
  environment    text CHECK (char_length(environment) <= 500),
  error_details  text CHECK (char_length(error_details) <= 6000),
  severity       text NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  impact         text CHECK (char_length(impact) <= 1000),
  -- Written by the developer. A fix is only a fix when it says what changed.
  fix_summary    text CHECK (char_length(fix_summary) <= 4000),
  deployment     text CHECK (char_length(deployment) <= 2000),
  -- The Super admin who took it on.
  assigned_to    text REFERENCES app_users(id) ON DELETE SET NULL,
  escalated_by   text REFERENCES app_users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  returned_at    timestamptz,
  CHECK (status NOT IN ('fix_implemented', 'ready_for_testing') OR fix_summary IS NOT NULL),
  CHECK ((status = 'returned') = (returned_at IS NOT NULL))
);
-- One open escalation per complaint; earlier ones stay as history.
CREATE UNIQUE INDEX complaint_escalations_open_idx ON complaint_escalations (complaint_id) WHERE status <> 'returned';
CREATE INDEX complaint_escalations_complaint_idx ON complaint_escalations (complaint_id, created_at DESC);
CREATE INDEX complaint_escalations_queue_idx ON complaint_escalations (status, created_at DESC);

-- Private files in R2, served only through authorised routes.
CREATE TABLE complaint_attachments (
  id              text PRIMARY KEY CHECK (id ~ '^cma_[a-f0-9]{20}$'),
  complaint_id    text NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  actor_id        text REFERENCES app_users(id) ON DELETE SET NULL,
  -- false = staff only, never listed to the customer.
  customer_can_see boolean NOT NULL,
  from_staff      boolean NOT NULL,
  -- Support picks the files that belong to the technical problem.
  shared_with_developers boolean NOT NULL DEFAULT false,
  name            text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  mime            text NOT NULL CHECK (mime IN ('application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm')),
  size            integer NOT NULL CHECK (size > 0),
  sha256          text NOT NULL,
  storage_key     text NOT NULL UNIQUE,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX complaint_attachments_idx ON complaint_attachments (complaint_id, created_at);

-- Everything that happened, by whom. Only rows with is_public are shown to the
-- customer, and then without the staff member's name.
CREATE TABLE complaint_events (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  complaint_id  text NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  actor_id      text REFERENCES app_users(id) ON DELETE SET NULL,
  -- CUSTOMER, SYSTEM or the administrator role held at the time.
  actor_role    text NOT NULL,
  type          text NOT NULL CHECK (type ~ '^[a-z_]{3,40}$'),
  details       jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_public     boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX complaint_events_idx ON complaint_events (complaint_id, id);

-- Notifications that open one complaint.
ALTER TABLE notifications
  DROP CONSTRAINT notifications_kind_check,
  ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('scam_report', 'announcement', 'report_update', 'organization', 'billing', 'usage', 'support')),
  DROP CONSTRAINT notifications_page_check,
  ADD CONSTRAINT notifications_page_check CHECK (page IS NULL OR page ~ '^[a-z]{2,30}(/[a-z0-9_]{1,40}){0,2}$');
