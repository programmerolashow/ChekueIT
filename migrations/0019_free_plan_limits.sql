-- 0019: smaller free plans, plus per-minute and per-hour limits on in-app checks.
--
-- * checks_per_minute / checks_per_hour: rolling limits per account, separate
--   from the monthly allowance. NULL = no limit (all paid plans today).
-- * take_app_check(): one atomic decision for a signed-in check. An advisory
--   lock per account stops parallel requests from slipping past the limits.
--   Failed checks still count toward the minute and hour (they used outside
--   services) but are refunded from the monthly allowance as before.
-- * Existing API keys and webhooks above the new limits keep working; only
--   creating more is refused.

ALTER TABLE api_plans
  ADD COLUMN checks_per_minute integer CHECK (checks_per_minute IS NULL OR checks_per_minute >= 1),
  ADD COLUMN checks_per_hour integer CHECK (checks_per_hour IS NULL OR checks_per_hour >= 1);

UPDATE api_plans SET app_monthly_checks = 30, checks_per_minute = 3, checks_per_hour = 10,
  description = '30 checks a month for documents, links and QR codes.', updated_at = now()
WHERE id = 'free';

UPDATE api_plans SET app_monthly_checks = 100, checks_per_minute = 5, checks_per_hour = 30,
  live_monthly_quota = 250, test_monthly_quota = 500, rate_per_minute = 10, max_keys = 2, max_webhooks = 1,
  description = '100 checks a month for your organisation.', updated_at = now()
WHERE id = 'business_free';

UPDATE api_plans SET app_monthly_checks = 50, checks_per_minute = 3, checks_per_hour = 15,
  live_monthly_quota = 250, test_monthly_quota = 500, rate_per_minute = 10, max_keys = 2, max_webhooks = 1,
  description = '250 live API requests and 500 sandbox requests a month.', updated_at = now()
WHERE id = 'developer_free';

-- outcome: 'ok', 'month', 'minute' or 'hour'. retry_at is set for minute and hour.
CREATE FUNCTION take_app_check(
  p_id text, p_subject text, p_user text, p_kind text, p_period text,
  p_month_cap integer, p_minute_cap integer, p_hour_cap integer
) RETURNS TABLE (outcome text, month_used integer, retry_at timestamptz)
LANGUAGE plpgsql AS $$
DECLARE
  v_used integer;
  v_at timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('app_check:' || p_subject, 0));

  SELECT c.used INTO v_used FROM usage_counters c WHERE c.subject = p_subject AND c.period = p_period;
  v_used := COALESCE(v_used, 0);
  IF p_month_cap IS NOT NULL AND v_used >= p_month_cap THEN
    RETURN QUERY SELECT 'month'::text, v_used, NULL::timestamptz;
    RETURN;
  END IF;

  -- The Nth most recent check inside the window decides when a slot frees up.
  IF p_hour_cap IS NOT NULL THEN
    SELECT e.created_at INTO v_at FROM usage_events e
    WHERE e.user_id = p_user AND e.created_at > clock_timestamp() - interval '1 hour'
    ORDER BY e.created_at DESC OFFSET p_hour_cap - 1 LIMIT 1;
    IF FOUND THEN
      RETURN QUERY SELECT 'hour'::text, v_used, v_at + interval '1 hour';
      RETURN;
    END IF;
  END IF;
  IF p_minute_cap IS NOT NULL THEN
    SELECT e.created_at INTO v_at FROM usage_events e
    WHERE e.user_id = p_user AND e.created_at > clock_timestamp() - interval '1 minute'
    ORDER BY e.created_at DESC OFFSET p_minute_cap - 1 LIMIT 1;
    IF FOUND THEN
      RETURN QUERY SELECT 'minute'::text, v_used, v_at + interval '1 minute';
      RETURN;
    END IF;
  END IF;

  INSERT INTO usage_counters AS c (subject, period, used) VALUES (p_subject, p_period, 1)
  ON CONFLICT (subject, period) DO UPDATE SET used = c.used + 1, updated_at = now()
  RETURNING c.used INTO v_used;
  INSERT INTO usage_events (id, subject, user_id, channel, kind, period, status, created_at)
  VALUES (p_id, p_subject, p_user, 'app', p_kind, p_period, 'reserved', clock_timestamp());
  RETURN QUERY SELECT 'ok'::text, v_used, NULL::timestamptz;
END
$$;
