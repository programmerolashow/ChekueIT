-- 0005: owner decision (2026-12-05): no IP restriction on the admin panel.
-- Admin access stays protected by the Google-linked account and the
-- admin email + password step. admin_sessions.ip is kept for the audit trail.
DROP TABLE admin_ip_allowlist;
