/**
 * Server configuration, read from the Worker's environment. On Cloudflare
 * Workers (nodejs_compat, compatibility date >= 2025-04-01) vars and secrets
 * are exposed on process.env. Locally they come from .env via the
 * Cloudflare Vite plugin; in production from `wrangler secret put`.
 *
 * Nothing here is ever bundled into the frontend. The browser receives only the
 * public Firebase web config via GET /api/public-config. Firebase web API keys
 * are public identifiers by design; access is enforced by Firebase Auth
 * authorized domains and by this server, not by hiding them.
 */
function optional(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

export const config = {
  env: process.env.NODE_ENV === 'production' ? 'production' : 'development',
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
    /** Named Firestore database; "(default)" when unset. */
    firestoreDatabaseId: optional('FIRESTORE_DATABASE_ID'),
    /** Service account used for server-side Firestore access (REST). */
    clientEmail: optional('FIREBASE_CLIENT_EMAIL'),
    privateKey: optional('FIREBASE_PRIVATE_KEY'),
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
  }
  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}. See .env.example.`);
  }
  // Not fatal: URL analysis falls back to deterministic checks and document
  // analysis returns a clear error, but the app (sign-in, history) still works.
  if (!optional('GEMINI_API_KEY')) {
    console.warn('[config] GEMINI_API_KEY not set: AI checks disabled, document analysis unavailable.');
  }
  if (!config.firebase.clientEmail || !config.firebase.privateKey) {
    console.warn('[config] FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY not set: sharing, API keys and document history are disabled.');
  }
}
