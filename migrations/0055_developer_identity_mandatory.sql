-- Every Developer account connects GitHub or GitLab, staff included. Until now an
-- administrator with a Developer account was let through. Accounts of another type
-- keep the rule they had. Replaces one function; no data changes.
CREATE OR REPLACE FUNCTION developer_identity_ok(uid text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM developer_verifications WHERE user_id = uid AND status = 'verified')
      OR EXISTS (SELECT 1 FROM app_users u WHERE u.id = uid AND u.account_type IS DISTINCT FROM 'developer'
                 AND (u.account_type IN ('business', 'institution')
                      OR EXISTS (SELECT 1 FROM admin_roles WHERE user_id = uid AND role IN ('SUPER_ADMIN', 'ADMIN'))))
$$;
