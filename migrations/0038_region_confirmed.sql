-- 0038: when the person confirmed their country and time zone (additive only).
-- NULL = not yet asked: the app asks once, right after sign-in. A time zone of
-- NULL is a real answer ("same as this device"), so it cannot tell us that.
-- People who already have both saved are not asked again.
ALTER TABLE app_users ADD COLUMN region_confirmed_at timestamptz;
UPDATE app_users SET region_confirmed_at = now() WHERE country IS NOT NULL AND timezone IS NOT NULL;
