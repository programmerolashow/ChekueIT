-- 0023: a scam report can be about a fake document (certificate, receipt,
-- letter). Results of a document check suggest reporting it.

ALTER TABLE community_reports
  DROP CONSTRAINT community_reports_category_check,
  ADD CONSTRAINT community_reports_category_check CHECK (category IN (
    'suspicious_url', 'fake_website', 'phone_number', 'scam_message', 'fake_job', 'email_address',
    'impersonation', 'payment_request', 'qr_code', 'fake_business', 'fake_document'));
