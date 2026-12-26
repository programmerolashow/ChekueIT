-- 0034: the 2027 plan structure. Prices do not change.
--
-- * New limits: Sentry messages, team size, how far back history and the
--   organisation activity log are shown. Older rows are hidden, never deleted.
-- * "Unlimited" becomes "Scale": every plan has a published limit. Plan ids stay
--   the same, so subscriptions, payments and invoices keep pointing at them.
-- * usage_window(): paid plans count from the subscription's own start day, free
--   plans per calendar month in Lagos.
-- * NULL still means "no limit" everywhere.

ALTER TABLE api_plans
  ADD COLUMN sentry_monthly_messages integer CHECK (sentry_monthly_messages IS NULL OR sentry_monthly_messages >= 0),
  ADD COLUMN history_days integer CHECK (history_days IS NULL OR history_days >= 1),
  ADD COLUMN max_members integer CHECK (max_members IS NULL OR max_members BETWEEN 1 AND 1000),
  ADD COLUMN activity_days integer CHECK (activity_days IS NULL OR activity_days >= 1);

-- Personal plans have no API keys.
ALTER TABLE api_plans DROP CONSTRAINT api_plans_max_keys_check;
ALTER TABLE api_plans ADD CONSTRAINT api_plans_max_keys_check CHECK (max_keys BETWEEN 0 AND 500);

UPDATE api_plans p SET
  name = v.name, description = v.description, app_monthly_checks = v.checks, checks_per_minute = v.per_minute, checks_per_hour = v.per_hour,
  sentry_monthly_messages = v.sentry, history_days = v.history, max_members = v.members, activity_days = v.activity,
  live_monthly_quota = v.live, test_monthly_quota = v.sandbox, rate_per_minute = v.rate, max_keys = v.keys, max_webhooks = v.hooks,
  updated_at = now()
FROM (VALUES
  ('free',                'Free',  'For occasional checks.',                                  10, 1, 2,        10, 30,         NULL::int, NULL::int, 0, 0, 10, 0, 0),
  ('personal_plus',       'Plus',  'For regular use.',                                        50, 2, 10,      100, 365,        NULL, NULL, 0, 0, 10, 0, 0),
  ('personal_unlimited',  'Scale', 'For frequent use.',                                      200, 5, 30,      500, NULL,       NULL, NULL, 0, 0, 10, 0, 0),
  ('business_free',       'Free',  'For trying ChekueIT with a small team.',                  50, 5, 30,       10, NULL,       2, 7, 0, 500, 10, 1, 0),
  ('business_plus',       'Plus',  'For small businesses and growing teams.',               1500, NULL, NULL, 250, NULL,       5, 90, 5000, 10000, 60, 3, 2),
  ('business_pro',        'Pro',   'For established businesses and institutions.',          6000, NULL, NULL, 1000, NULL,     15, 365, 25000, 50000, 120, 10, 5),
  ('business_unlimited',  'Scale', 'For organisations that check a lot. Fair use applies.', 20000, NULL, NULL, 3000, NULL,    50, 730, 100000, 150000, 300, 25, 10),
  ('developer_free',      'Free',  'For learning, prototypes and small tests.',               10, 1, 2,        10, 30,         NULL, NULL, 250, 1000, 10, 1, 0),
  ('developer_plus',      'Plus',  'For a first live integration.',                          250, 3, 15,      100, 365,        NULL, NULL, 10000, 10000, 60, 3, 2),
  ('developer_pro',       'Pro',   'For products in steady use.',                           1000, 5, 30,      250, NULL,       NULL, NULL, 50000, 50000, 120, 10, 5),
  ('developer_unlimited', 'Scale', 'For high-volume products. Fair use applies.',           3000, 10, 60,     500, NULL,       NULL, NULL, 150000, 150000, 300, 25, 10)
) AS v(id, name, description, checks, per_minute, per_hour, sentry, history, members, activity, live, sandbox, rate, keys, hooks)
WHERE p.id = v.id;

-- Sentry messages use the same ledger and counters as checks, under their own subject ('sentry:<user id>').
ALTER TABLE usage_events DROP CONSTRAINT usage_events_channel_check;
ALTER TABLE usage_events ADD CONSTRAINT usage_events_channel_check CHECK (channel IN ('app', 'sentry'));
ALTER TABLE usage_events DROP CONSTRAINT usage_events_kind_check;
ALTER TABLE usage_events ADD CONSTRAINT usage_events_kind_check CHECK (kind IN ('url', 'qr', 'document', 'agreement', 'message'));

-- 'c:' = a paid plan's own month, named by the moment it starts (UTC).
ALTER TABLE usage_counters DROP CONSTRAINT usage_counters_period_check;
ALTER TABLE usage_counters ADD CONSTRAINT usage_counters_period_check
  CHECK (period ~ '^(m:\d{4}-\d{2}|d:\d{4}-\d{2}-\d{2}|c:\d{4}-\d{2}-\d{2}T\d{2}:\d{2})$');

CREATE FUNCTION usage_window(uid text, at_time timestamptz DEFAULT now())
RETURNS TABLE (starts_at timestamptz, ends_at timestamptz, period text)
LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_from timestamp;
  v_now timestamp := at_time AT TIME ZONE 'UTC';
  v_n integer;
  v_month timestamp;
BEGIN
  -- Same rule as effective_plan_id(): a subscription in force.
  SELECT s.current_period_start AT TIME ZONE 'UTC' INTO v_from FROM subscriptions s
  WHERE s.user_id = uid
    AND ((s.status = 'active' AND s.current_period_end > at_time - interval '1 day')
      OR (s.status = 'past_due' AND s.grace_until > at_time));
  IF FOUND THEN
    v_n := (date_part('year', v_now) - date_part('year', v_from))::int * 12 + (date_part('month', v_now) - date_part('month', v_from))::int;
    IF v_from + make_interval(months => v_n) > v_now THEN v_n := v_n - 1; END IF;
    v_n := GREATEST(v_n, 0);
    starts_at := (v_from + make_interval(months => v_n)) AT TIME ZONE 'UTC';
    ends_at := (v_from + make_interval(months => v_n + 1)) AT TIME ZONE 'UTC';
    period := 'c:' || to_char(v_from + make_interval(months => v_n), 'YYYY-MM-DD"T"HH24:MI');
  ELSE
    v_month := date_trunc('month', at_time AT TIME ZONE 'Africa/Lagos');
    starts_at := v_month AT TIME ZONE 'Africa/Lagos';
    ends_at := (v_month + interval '1 month') AT TIME ZONE 'Africa/Lagos';
    period := 'm:' || to_char(v_month, 'YYYY-MM');
  END IF;
  RETURN NEXT;
END
$$;

-- As before, but Sentry messages no longer count toward the minute and hour limits on checks.
CREATE OR REPLACE FUNCTION take_app_check(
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

  IF p_hour_cap IS NOT NULL THEN
    SELECT e.created_at INTO v_at FROM usage_events e
    WHERE e.user_id = p_user AND e.channel = 'app' AND e.created_at > clock_timestamp() - interval '1 hour'
    ORDER BY e.created_at DESC OFFSET p_hour_cap - 1 LIMIT 1;
    IF FOUND THEN
      RETURN QUERY SELECT 'hour'::text, v_used, v_at + interval '1 hour';
      RETURN;
    END IF;
  END IF;
  IF p_minute_cap IS NOT NULL THEN
    SELECT e.created_at INTO v_at FROM usage_events e
    WHERE e.user_id = p_user AND e.channel = 'app' AND e.created_at > clock_timestamp() - interval '1 minute'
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
