-- 0003: tightenings for the admin foundation (kept apart from 0002's additions).

-- One record per (issuer, document hash): a second org can no longer shadow a
-- revocation, and an org cannot register the same hash twice.
CREATE UNIQUE INDEX authoritative_records_org_hash_uidx ON authoritative_records (org_id, sha256_hash);

-- Admin audit trail is append-only, including for the table owner the Worker
-- connects as (triggers apply to owners; only a superuser can disable them).
CREATE FUNCTION forbid_admin_audit_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'admin_audit_logs is append-only';
END;
$$;

CREATE TRIGGER admin_audit_logs_no_update_delete
  BEFORE UPDATE OR DELETE ON admin_audit_logs
  FOR EACH ROW EXECUTE FUNCTION forbid_admin_audit_mutation();

CREATE TRIGGER admin_audit_logs_no_truncate
  BEFORE TRUNCATE ON admin_audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_admin_audit_mutation();

-- Lock-out guard: the platform can never be left without a SUPER_ADMIN,
-- whether by demotion, removal, or deleting the user (cascade).
CREATE FUNCTION keep_one_super_admin() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.role = 'SUPER_ADMIN'
     AND (TG_OP = 'DELETE' OR NEW.role <> 'SUPER_ADMIN')
     AND (SELECT count(*) FROM admin_roles WHERE role = 'SUPER_ADMIN') <= 1 THEN
    RAISE EXCEPTION 'Cannot remove the last SUPER_ADMIN';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER admin_roles_keep_super_admin
  BEFORE UPDATE OR DELETE ON admin_roles
  FOR EACH ROW EXECUTE FUNCTION keep_one_super_admin();
