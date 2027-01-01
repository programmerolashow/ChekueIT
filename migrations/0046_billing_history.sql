-- What the revenue figures need and nothing kept so far. Only additions: two
-- tables filled by triggers, so every way of changing a payment or a
-- subscription is covered.

-- 1. When money went back. payments.refunded_kobo is only the total, so a refund
--    was counted in the month of the payment instead of its own. A refund that
--    failed later is a negative row.
CREATE TABLE payment_refunds (
  id           bigserial PRIMARY KEY,
  payment_id   text NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  amount_kobo  bigint NOT NULL CHECK (amount_kobo <> 0),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payment_refunds_payment_idx ON payment_refunds (payment_id);
CREATE INDEX payment_refunds_time_idx ON payment_refunds (created_at);

CREATE FUNCTION log_payment_refund() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO payment_refunds (payment_id, amount_kobo)
  VALUES (NEW.id, NEW.refunded_kobo - CASE WHEN TG_OP = 'UPDATE' THEN OLD.refunded_kobo ELSE 0 END);
  RETURN NULL;
END $$;
CREATE TRIGGER payments_refund_added AFTER INSERT ON payments FOR EACH ROW WHEN (NEW.refunded_kobo > 0) EXECUTE FUNCTION log_payment_refund();
CREATE TRIGGER payments_refund_changed AFTER UPDATE OF refunded_kobo ON payments FOR EACH ROW WHEN (NEW.refunded_kobo <> OLD.refunded_kobo) EXECUTE FUNCTION log_payment_refund();
-- Earlier refunds: the last change of the payment is the closest date there is.
INSERT INTO payment_refunds (payment_id, amount_kobo, created_at) SELECT id, refunded_kobo, updated_at FROM payments WHERE refunded_kobo > 0;

-- 2. Every state a subscription has been in. subscriptions holds one row per
--    person, so somebody who left and came back looked as if they never left.
--    No person is named here: a deleted account leaves only an id behind.
CREATE TABLE subscription_changes (
  id               bigserial PRIMARY KEY,
  subscription_id  text NOT NULL,
  status           text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX subscription_changes_idx ON subscription_changes (subscription_id, created_at DESC);

CREATE FUNCTION log_subscription_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO subscription_changes (subscription_id, status) VALUES (OLD.id, 'deleted');
  ELSE
    INSERT INTO subscription_changes (subscription_id, status) VALUES (NEW.id, NEW.status);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER subscriptions_added_or_removed AFTER INSERT OR DELETE ON subscriptions FOR EACH ROW EXECUTE FUNCTION log_subscription_change();
CREATE TRIGGER subscriptions_status_changed AFTER UPDATE OF status ON subscriptions FOR EACH ROW WHEN (NEW.status <> OLD.status) EXECUTE FUNCTION log_subscription_change();
-- Existing ones: active from their start, then whatever they are now.
INSERT INTO subscription_changes (subscription_id, status, created_at) SELECT id, 'active', created_at FROM subscriptions;
INSERT INTO subscription_changes (subscription_id, status, created_at) SELECT id, status, COALESCE(ended_at, updated_at) FROM subscriptions WHERE status <> 'active';
