-- 1. What a customer wants on their invoices. Each invoice gets its own copy
--    when it is issued, so a later change never touches an older invoice.
CREATE TABLE billing_details (
  user_id     text PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  name        text NOT NULL DEFAULT '' CHECK (char_length(name) <= 160),
  address     text NOT NULL DEFAULT '' CHECK (char_length(address) <= 400),
  tax_id      text NOT NULL DEFAULT '' CHECK (char_length(tax_id) <= 40),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE invoices
  ADD COLUMN bill_to_address text,
  ADD COLUMN bill_to_tax_id text;

-- 2. What the payment company kept of a payment, in the payment's own currency.
--    Empty means not known, never zero.
ALTER TABLE payments
  ADD COLUMN fee_kobo bigint CHECK (fee_kobo >= 0 AND fee_kobo <= total_kobo),
  ADD COLUMN fee_checked_at timestamptz;

-- 3. An issued invoice never changes, and neither do the facts of a payment that
--    was received. Its refunds, period and notes still can.
CREATE FUNCTION forbid_invoice_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'An issued invoice cannot be changed';
END $$;
CREATE TRIGGER invoices_never_change BEFORE UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION forbid_invoice_change();

CREATE FUNCTION keep_payment_facts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.user_id, NEW.reference, NEW.provider, NEW.plan_id, NEW.currency, NEW.price_kobo, NEW.credit_kobo, NEW.subtotal_kobo, NEW.vat_rate, NEW.vat_kobo, NEW.total_kobo)
     IS DISTINCT FROM (OLD.user_id, OLD.reference, OLD.provider, OLD.plan_id, OLD.currency, OLD.price_kobo, OLD.credit_kobo, OLD.subtotal_kobo, OLD.vat_rate, OLD.vat_kobo, OLD.total_kobo)
     OR (OLD.fee_kobo IS NOT NULL AND NEW.fee_kobo IS DISTINCT FROM OLD.fee_kobo) THEN
    RAISE EXCEPTION 'The facts of a received payment cannot be changed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payments_keep_facts BEFORE UPDATE ON payments FOR EACH ROW
  WHEN (OLD.status IN ('success', 'partially_refunded', 'refunded')) EXECUTE FUNCTION keep_payment_facts();
