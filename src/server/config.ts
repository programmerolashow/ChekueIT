/**
 * Server configuration, read once from the environment (.env locally, secret
 * manager / Cloud Run env in staging and production).
 *
 * Nothing here is ever bundled into the frontend. The browser receives only the
 * public Firebase web config via GET /api/public-config. Firebase web API keys
 * are public identifiers by design; access is enforced by Firebase Auth
 * authorized domains and by this server, not by hiding them.
 */
import 'dotenv/config';

function optional(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

export const config = {
  env: process.env.NODE_ENV === 'production' ? 'production' : 'development',
  port: Number(process.env.PORT) || 3000,
  /** Public origin users reach (e.g. https://app.chekueit.com). Used for share links and CORS. */
  appUrl: optional('APP_URL'),

  firebase: {
    projectId: optional('FIREBASE_PROJECT_ID'),
    /** Public web config served to the browser at runtime. */
    web: {
      apiKey: optional('FIREBASE_WEB_API_KEY'),
      authDomain: optional('FIREBASE_AUTH_DOMAIN'),
      projectId: optional('FIREBASE_PROJECT_ID'),
      appId: optional('FIREBASE_APP_ID'),
      messagingSenderId: optional('FIREBASE_MESSAGING_SENDER_ID'),
      storageBucket: optional('FIREBASE_STORAGE_BUCKET'),
      measurementId: optional('FIREBASE_MEASUREMENT_ID'),
    },
    /** Transitional: named Firestore database, removed when storage moves to MySQL. */
    firestoreDatabaseId: optional('FIRESTORE_DATABASE_ID'),
  },

  cloudflare: {
    /**
     * When set, every request must carry `X-Origin-Auth: <secret>` (added by a
     * Cloudflare Transform Rule). Blocks traffic that bypasses Cloudflare by
     * hitting the origin URL directly, and makes CF-Connecting-IP trustworthy.
     */
    originSecret: optional('CLOUDFLARE_ORIGIN_SECRET'),
  },
} as const;

/** Fails fast at boot with a readable list instead of a cryptic runtime error later. */
export function assertRequiredConfig(): void {
  const missing: string[] = [];
  const w = config.firebase.web;
  if (!config.firebase.projectId) missing.push('FIREBASE_PROJECT_ID');
  if (!w.apiKey) missing.push('FIREBASE_WEB_API_KEY');
  if (!w.authDomain) missing.push('FIREBASE_AUTH_DOMAIN');
  if (!w.appId) missing.push('FIREBASE_APP_ID');
  if (config.env === 'production') {
    if (!optional('REPORT_SIGNING_SECRET')) missing.push('REPORT_SIGNING_SECRET');
    if (!optional('GEMINI_API_KEY')) missing.push('GEMINI_API_KEY');
  }
  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}. See .env.example.`);
  }
  if (config.env === 'production' && !config.cloudflare.originSecret) {
    console.warn('[config] CLOUDFLARE_ORIGIN_SECRET is not set: the origin accepts traffic that bypasses Cloudflare.');
  }
}
