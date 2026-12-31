-- Saved reports are kept for as long as the person's plan shows them.
--
-- app_users.retention_days: NULL = follow the plan (the new default). A number
-- is a period the person chose. 90 was the default for everybody, so it becomes
-- NULL; nobody loses a report sooner than before.
ALTER TABLE app_users ALTER COLUMN retention_days DROP NOT NULL;
ALTER TABLE app_users ALTER COLUMN retention_days DROP DEFAULT;
UPDATE app_users SET retention_days = NULL WHERE retention_days = 90;

-- How many days this person's reports are kept. NULL = for ever.
-- Following the plan means the longest of: their own plan, the plan of a team
-- they share (same rule as teamPlanFor in server/usage.ts), and a paid plan that
-- is suspended or ended less than 90 days ago. Never less than 90 days.
CREATE FUNCTION report_keep_days(uid text) RETURNS integer
LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN u.retention_days IS NOT NULL THEN u.retention_days
    WHEN EXISTS (SELECT 1 FROM admin_roles a WHERE a.user_id = u.id) THEN NULL
    ELSE (
      SELECT CASE WHEN bool_or(p.history_days IS NULL) THEN NULL ELSE GREATEST(90, max(p.history_days)) END
      FROM api_plans p WHERE p.id = effective_plan_id(u.id)
        OR p.id IN (SELECT s.plan_id FROM subscriptions s WHERE s.user_id = u.id AND (s.status = 'suspended' OR s.ended_at > now() - interval '90 days'))
        OR (p.audience = 'organization'
          AND NOT EXISTS (SELECT 1 FROM organizations mine WHERE mine.owner_id = u.id)
          AND p.id IN (
            SELECT effective_plan_id(o.owner_id) FROM organization_members m JOIN organizations o ON o.id = m.org_id
            WHERE m.user_id = u.id AND m.member_role <> 'owner' AND o.verification_status NOT IN ('rejected', 'suspended', 'revoked'))))
  END
  FROM app_users u WHERE u.id = uid
$$;
