-- Where each API key is used from, so a stolen key can be noticed: its owner is
-- told the first time it works from another country. Only an addition.
CREATE TABLE api_key_places (
  key_id         text NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
  country        text NOT NULL CHECK (country ~ '^[A-Z0-9]{2}$'),
  requests       bigint NOT NULL DEFAULT 1,
  last_ip        text,
  first_seen_at  timestamptz NOT NULL DEFAULT now(),
  last_seen_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (key_id, country)
);
