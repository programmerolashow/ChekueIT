-- 0008: developer tools are opt-in (additive only).
-- Before this, every signed-in user could create API keys and webhooks. Now a
-- user (or an admin) must enable developer tools. Keys of a user without them
-- stop authenticating but are kept, so re-enabling restores them.

ALTER TABLE app_users
  ADD COLUMN developer_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN developer_enabled_at timestamptz,
  ADD COLUMN developer_enabled_by text;

-- Grandfather accounts that already use the API (active keys or webhooks).
UPDATE app_users u
SET developer_enabled = true, developer_enabled_at = now(), developer_enabled_by = 'migration_0008'
WHERE EXISTS (SELECT 1 FROM api_keys k WHERE k.owner_id = u.id AND k.status = 'active')
   OR EXISTS (SELECT 1 FROM webhook_endpoints w WHERE w.owner_id = u.id);
