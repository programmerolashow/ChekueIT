-- The language each person reads ChekueIT in. Existing accounts stay in English.
-- language_updated_at is empty until the person has chosen (or declined to choose),
-- so the app can offer the choice once. The list of languages is in
-- src/shared/languages.ts; the server checks against it before saving.
ALTER TABLE app_users
  ADD COLUMN preferred_language text NOT NULL DEFAULT 'en' CHECK (preferred_language ~ '^[a-z]{2,3}$'),
  ADD COLUMN language_updated_at timestamptz;
