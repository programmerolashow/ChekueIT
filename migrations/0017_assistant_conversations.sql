-- Sentry (ChekueIT Assistant): saved conversations for signed-in users.
-- Channel-agnostic: 'web' today; 'whatsapp' is reserved for the future official
-- WhatsApp Business Platform integration (nothing writes it yet).
-- Guests can chat, but their conversations are never stored.

CREATE TABLE assistant_conversations (
  id          text PRIMARY KEY CHECK (id ~ '^cnv_[a-f0-9]{20}$'),
  user_id     text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  channel     text NOT NULL DEFAULT 'web' CHECK (channel IN ('web', 'whatsapp')),
  title       text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assistant_conversations_user_idx ON assistant_conversations (user_id, updated_at DESC);

CREATE TABLE assistant_messages (
  id               text PRIMARY KEY CHECK (id ~ '^msg_[a-f0-9]{20}$'),
  conversation_id  text NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
  role             text NOT NULL CHECK (role IN ('user', 'assistant')),
  content          text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 8000),
  -- Structured results of the checks Sentry actually ran (rendered as cards).
  tool_results     jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(tool_results) = 'array'),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assistant_messages_conversation_idx ON assistant_messages (conversation_id, created_at);
