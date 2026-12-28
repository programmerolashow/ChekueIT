-- 0036: time zone and currency preferences (additive only). The country is
-- already in app_users.country (0009) and the language in preferred_language
-- (0035); each is its own choice and none is worked out from another.
-- timezone NULL = use the device's own zone. preferred_currency NULL = no choice
-- made; it does not change what anyone is charged. Both are checked by the
-- server against src/shared/regions.ts before saving.
ALTER TABLE app_users
  ADD COLUMN timezone text CHECK (timezone IS NULL OR timezone ~ '^[A-Za-z][A-Za-z0-9_+/-]{1,63}$'),
  ADD COLUMN preferred_currency text CHECK (preferred_currency IS NULL OR preferred_currency ~ '^[A-Z]{3}$');
