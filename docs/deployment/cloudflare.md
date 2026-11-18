# ChekueIT on Cloudflare Workers

ChekueIT runs entirely on **Cloudflare Workers**: one Worker serves the React
build as static assets and the `/api/*` routes. Data and sign-in live in
**Firebase** (project `chekueit`): Firebase Auth (Google sign-in) and Firestore.

```
Browser ──HTTPS──▶ Cloudflare Worker "chekueit"
                    ├─ static assets (Vite build, SPA fallback)
                    └─ /api/*  (Hono) ──▶ Gemini, threat-intel APIs
                                       └─▶ Firestore REST (service account)
Browser ──▶ Firebase Auth / Firestore (client SDK, protected by firestore.rules)
```

Current URLs:

- Production: https://chekueit.olanrewajuillias.workers.dev
- Local: http://localhost:3000

## Layout

| Path | What |
|---|---|
| `wrangler.jsonc` | Worker config: assets, `nodejs_compat`, rate-limit bindings, `NODE_ENV=production` |
| `src/worker/index.ts` | Worker entry: Hono app for `/api/*` |
| `src/server/*` | Analysis, threat intel, report signing (shared by the Worker) |
| `src/server/firebaseAuth.ts` | Firebase ID token verification (jose, Google public keys) |
| `src/server/firestore.ts` | Firestore REST client (service-account JWT) |
| `public/_headers` | Security and cache headers for static assets |
| `firebase.json`, `firestore.rules`, `firestore.indexes.json` | Firestore rules and indexes (`firebase deploy --only firestore`) |

## Local development

```
npm install
cp .dev.vars.example .dev.vars   # or keep using .env; .dev.vars wins if present
npm run dev                      # http://localhost:3000, Worker runs inside workerd
```

`npm run dev` uses `@cloudflare/vite-plugin`, so the API runs in the same
runtime as production (rate limiters are simulated locally).

## Deploy

One-time:

```
npx wrangler login
npx wrangler secret put REPORT_SIGNING_SECRET     # >= 32 chars
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put FIREBASE_PROJECT_ID
npx wrangler secret put FIREBASE_WEB_API_KEY
npx wrangler secret put FIREBASE_AUTH_DOMAIN
npx wrangler secret put FIREBASE_APP_ID
npx wrangler secret put FIREBASE_MESSAGING_SENDER_ID
npx wrangler secret put FIREBASE_STORAGE_BUCKET
npx wrangler secret put FIREBASE_MEASUREMENT_ID
npx wrangler secret put FIREBASE_CLIENT_EMAIL
npx wrangler secret put FIREBASE_PRIVATE_KEY
npx wrangler secret put URLHAUS_AUTH_KEY           # optional
npx wrangler secret put GOOGLE_SAFE_BROWSING_API_KEY  # optional
npx wrangler secret put VIRUSTOTAL_API_KEY         # optional
```

Every release:

```
npm run deploy     # vite build && wrangler deploy
```

Check: `curl https://chekueit.olanrewajuillias.workers.dev/api/health` returns
JSON with `"runtime":"cloudflare-workers"`.

## Firebase setup

1. **Authentication:** Firebase console → Authentication → Get started →
   Sign-in method → **Google** → Enable → pick a support email → Save.
2. **Authorized domains** (Authentication → Settings): `localhost`,
   `chekueit.firebaseapp.com`, `chekueit.web.app`,
   `chekueit.olanrewajuillias.workers.dev`, and any custom domain later.
3. **Firestore rules and indexes:** `firebase deploy --only firestore`.
4. **Service account** for the Worker: Project settings → Service accounts →
   Generate new private key. Put `client_email` and `private_key` into
   `FIREBASE_CLIENT_EMAIL` / `FIREBASE_PRIVATE_KEY` (locally in `.dev.vars`,
   in production via `wrangler secret put`). Never commit the JSON file.

## Runtime differences from the old Node/Express server

- **TLS check:** Workers cannot read a peer certificate. A destination counts
  as valid TLS when an HTTPS request to it succeeds (the runtime always
  validates the chain and expiry). Issuer and days-remaining are no longer
  reported.
- **DNS / SSRF:** hostnames are resolved over DNS-over-HTTPS
  (cloudflare-dns.com) before fetching. Workers cannot reach private networks,
  so this is defence in depth.
- **Rate limiting:** Workers Rate Limiting bindings, keyed on
  `CF-Connecting-IP`: 35 requests/min for analysis, share and `/api/v1`,
  120/min for the rest. Counters are per Cloudflare location, so treat them as
  abuse protection, not exact quotas.
- **MySQL** (`src/server/db`, `drizzle`, `npm run db:migrate`) is not used by
  the Worker. It stays for future use. Reaching Cloud SQL from Workers would
  need Hyperdrive.

## Limits

- Workers **Paid** is recommended. Free allows 10 ms of CPU and 50 outbound
  requests per request; one URL analysis makes roughly 8–12 requests and
  document analysis parses large base64 bodies.
- Request body: 100 MB (the API caps JSON at 16 MB).
- A single static asset may be at most 25 MiB. The main JS chunk is about
  9.7 MB, so it fits, but code-splitting is worth doing.

## Custom domain (later)

Add the domain to Cloudflare, then add to `wrangler.jsonc`:

```jsonc
"routes": [{ "pattern": "app.example.com", "custom_domain": true }]
```

and add it to Firebase authorized domains. Cloud Run, the origin secret and
`npm run cf:setup` (`scripts/cloudflare-setup.ts`) belong to the old Cloud Run
setup and do not apply to the Worker.
