-- 0013: which plans an account can buy (its "audience") now looks at more
-- than the account type, so the plans match what the account uses:
--   organization: business or institution accounts, or anyone who owns an organisation
--   developer:    developer accounts, or anyone who turned on developer tools
--   personal:     everyone else
-- effective_plan_id() uses the same rule for the free fallback plan.

CREATE OR REPLACE FUNCTION plan_audience_of(uid text) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT COALESCE((
    SELECT CASE
      WHEN u.account_type IN ('business', 'institution')
        OR EXISTS (SELECT 1 FROM organization_members m WHERE m.user_id = u.id AND m.member_role = 'owner') THEN 'organization'
      WHEN u.account_type = 'developer' OR u.developer_enabled THEN 'developer'
      ELSE 'personal'
    END
    FROM app_users u WHERE u.id = uid), 'personal')
$$;

CREATE OR REPLACE FUNCTION effective_plan_id(uid text) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    (SELECT s.plan_id FROM subscriptions s
      WHERE s.user_id = uid
        AND ((s.status = 'active' AND s.current_period_end > now() - interval '1 day')
          OR (s.status = 'past_due' AND s.grace_until > now()))),
    (SELECT a.plan_id FROM api_accounts a JOIN api_plans p ON p.id = a.plan_id
      WHERE a.user_id = uid AND NOT p.is_default),
    (SELECT p.id FROM api_plans p WHERE p.is_default AND p.audience = plan_audience_of(uid)),
    (SELECT id FROM api_plans WHERE is_default AND audience = 'personal')
  )
$$;
