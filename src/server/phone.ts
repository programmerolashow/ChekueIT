/**
 * Phone number for accounts that sign in with Google.
 *
 * - Needed only for sign-ins after the setting phone_required_since, so people
 *   who are still signed in are not interrupted.
 * - Read from Google when google_phone_enabled is on and the person agreed to
 *   share it; otherwise they type it. app_users.phone_source records which.
 * - Always stored with the id of the Google account it belongs to.
 */
import { isValidPhone, normalisePhone } from './community/indicators.ts';
import { db } from './db.ts';
import { getSettings } from './settings.ts';

export const GOOGLE_PHONE_SCOPE = 'https://www.googleapis.com/auth/user.phonenumbers.read';

/**
 * E.164 ("+2348030000000"), or null. `country` is the person's own country: a
 * number without a country code is read as a local one from there. Without a
 * country, only Nigerian mobiles are accepted in local form.
 */
export function parsePhone(raw: unknown, country?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().replace(/^00/, '+');
  if (!/^\+?[0-9 ().-]{7,24}$/.test(v)) return null;
  if (country && country !== 'NG' && !v.startsWith('+')) return isValidPhone(v, country) ? normalisePhone(v, country) : null;
  const e164 = normalisePhone(v);
  if (v.startsWith('+') && !v.startsWith('+234')) return isValidPhone(v) ? e164 : null;
  if (!e164 || !/^\+[1-9]\d{7,14}$/.test(e164)) return null;
  if (e164.startsWith('+234') && !/^\+234[789][01]\d{8}$/.test(e164)) return null;
  return v.startsWith('+') || e164.startsWith('+234') ? e164 : null;
}

interface GooglePerson {
  resourceName?: string;
  phoneNumbers?: Array<{ value?: string; canonicalForm?: string; type?: string; metadata?: { primary?: boolean } }>;
}

/** The best number on a Google profile: primary first, then mobile, then the rest. */
export function pickGooglePhone(person: GooglePerson): string | null {
  const rank = (p: NonNullable<GooglePerson['phoneNumbers']>[number]) => (p.metadata?.primary ? 0 : p.type === 'mobile' ? 1 : 2);
  for (const p of [...(person.phoneNumbers ?? [])].sort((a, b) => rank(a) - rank(b))) {
    const n = parsePhone(p.canonicalForm) ?? parsePhone(p.value);
    if (n) return n;
  }
  return null;
}

export interface PhoneState {
  /** Signed in with Google after the cut-off and no number on file. */
  required: boolean;
  /** Google can be asked for the number and hasn't been yet. */
  tryGoogle: boolean;
}

/** Links a number the person gave earlier to their Google account, then reports what is still needed. */
export async function syncPhone(uid: string): Promise<PhoneState> {
  const settings = await getSettings();
  if (!settings.phone_required_since) return { required: false, tryGoogle: false };
  const sql = db();
  const [r] = await sql`
    SELECT u.phone, u.phone_google_id, u.phone_google_checked_at, g."accountId" AS google_id, g.scope
    FROM app_users u
    JOIN LATERAL (SELECT a."accountId", a.scope FROM neon_auth.account a
                  WHERE a."userId"::text = u.id AND a."providerId" = 'google' ORDER BY a."createdAt" LIMIT 1) g ON true
    WHERE u.id = ${uid}
      AND EXISTS (SELECT 1 FROM neon_auth.session s
                  WHERE s."userId"::text = u.id AND s."createdAt" >= ${settings.phone_required_since}::timestamptz)`;
  if (!r) return { required: false, tryGoogle: false };
  if (r.phone && !r.phone_google_id) {
    await sql`UPDATE app_users SET phone_source = 'user', phone_google_id = ${r.google_id}, phone_linked_at = now()
              WHERE id = ${uid} AND phone_google_id IS NULL`;
  }
  return {
    required: !r.phone,
    tryGoogle: settings.google_phone_enabled && !r.phone_google_checked_at && String(r.scope ?? '').includes('user.phonenumbers.read'),
  };
}

/** Query that saves a typed number against the person's Google account (await it, or add it to a transaction). */
export function saveTypedPhone(uid: string, phone: string) {
  return db()`
    UPDATE app_users u SET
      phone_source = CASE WHEN u.phone = ${phone} AND u.phone_source IS NOT NULL THEN u.phone_source ELSE 'user' END,
      phone = ${phone}, phone_linked_at = now(), updated_at = now(),
      phone_google_id = (SELECT a."accountId" FROM neon_auth.account a
                         WHERE a."userId"::text = u.id AND a."providerId" = 'google' ORDER BY a."createdAt" LIMIT 1)
    WHERE u.id = ${uid}`;
}

export type GooglePhoneResult = 'saved' | 'none' | 'wrong_account' | 'unavailable';

/**
 * Asks Google for the number, using the access token the browser got from Neon
 * Auth (tokens are encrypted in the database, so the Worker can't read them).
 * The token must belong to a Google account linked to this user: without that
 * check, anyone could attach someone else's number.
 */
export async function savePhoneFromGoogle(uid: string, accessToken: string, fetcher: typeof fetch = fetch): Promise<GooglePhoneResult> {
  let person: GooglePerson;
  try {
    const res = await fetcher('https://people.googleapis.com/v1/people/me?personFields=phoneNumbers,metadata', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      console.warn(`[phone] Google People API answered ${res.status}`);
      return 'unavailable';
    }
    person = (await res.json()) as GooglePerson;
  } catch (err) {
    console.warn('[phone] Google People API failed:', err instanceof Error ? err.message : err);
    return 'unavailable';
  }
  const sql = db();
  const googleId = person.resourceName?.replace(/^people\//, '') ?? '';
  const [owned] = await sql`
    SELECT 1 FROM neon_auth.account WHERE "userId"::text = ${uid} AND "providerId" = 'google' AND "accountId" = ${googleId}`;
  if (!owned) return 'wrong_account';
  const phone = pickGooglePhone(person);
  if (!phone) {
    await sql`UPDATE app_users SET phone_google_checked_at = now() WHERE id = ${uid}`;
    return 'none';
  }
  await sql`
    UPDATE app_users SET phone = ${phone}, phone_source = 'google', phone_google_id = ${googleId},
      phone_linked_at = now(), phone_google_checked_at = now(), updated_at = now()
    WHERE id = ${uid}`;
  return 'saved';
}
