-- 0028: when each administrator last opened a "Needs attention" item, so it
-- comes back only for something newer. One row per administrator and item.
CREATE TABLE admin_attention_seen (
  user_id  text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  item     text NOT NULL CHECK (char_length(item) BETWEEN 1 AND 60),
  seen_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, item)
);
