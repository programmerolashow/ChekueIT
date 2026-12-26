-- 0033: Network & device security, phases 2 and 3. More kinds of check (DNS,
-- app privacy, Bluetooth), and an opt-in monthly reminder to check again.
ALTER TABLE security_assessments
  DROP CONSTRAINT security_assessments_kind_check,
  ADD CONSTRAINT security_assessments_kind_check CHECK (kind IN ('wifi', 'device_exposure', 'dns', 'privacy', 'bluetooth'));
ALTER TABLE app_users ADD COLUMN security_reminders boolean NOT NULL DEFAULT false;
