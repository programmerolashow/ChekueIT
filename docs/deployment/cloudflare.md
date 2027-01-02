# ChekueIT on Cloudflare Workers

ChekueIT runs entirely on **Cloudflare Workers**: one Worker serves the React
build as static assets and the `/api/*` routes. Data and sign-in live in
**Neon** (project `ChekueIT`, id `wild-glitter-50885583`, AWS eu-central-1):
Postgres for data and Neon Auth (Managed Better Auth, Google sign-in).

```
Browser ──HTTPS──▶ Cloudflare Worker "chekueit"
                    ├─ static assets (Vite build, SPA fallback)
                    └─ /api/*  (Hono) ──▶ Gemini, threat-intel APIs
                                       └─▶ Neon Postgres (HTTP driver, DATABASE_URL)
Browser ──▶ Neon Auth (sign-in only; sends its JWT to /api/data/*)
```

Current URLs:

- Production: https://chekueit.digital
- Local: http://localhost:3000

## Layout

| Path | What |
|---|---|
| `wrangler.jsonc` | Worker config: assets, `nodejs_compat`, rate-limit bindings, `NODE_ENV=production` |
| `src/worker/index.ts` | Worker entry: Hono app for `/api/*` |
| `src/server/*` | Analysis, threat intel, report signing (shared by the Worker) |
| `src/worker/dataRoutes.ts` | `/api/data/*`: all app data; verifies the JWT and enforces ownership |
| `src/server/neonAuth.ts` | Neon Auth JWT verification (jose, EdDSA, branch JWKS) |
| `src/server/db.ts` | Neon Postgres client (`@neondatabase/serverless`) |
| `migrations/*.sql`, `scripts/migrate.ts` | Schema, applied with `npm run db:migrate` (applied files are frozen) |
| `public/_headers` | Security and cache headers for static assets |

## Local development

```
npm install
cp .env.example .env            # fill in values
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
npx wrangler secret put GEMINI_API_KEY_2           # optional backup key
npx wrangler secret put GEMINI_API_KEY_3           # optional backup key
npx wrangler secret put DATABASE_URL
npx wrangler secret put NEON_AUTH_BASE_URL
npx wrangler secret put URLHAUS_AUTH_KEY           # optional
npx wrangler secret put GOOGLE_SAFE_BROWSING_API_KEY  # optional
npx wrangler secret put VIRUSTOTAL_API_KEY         # optional
npx wrangler secret put GITHUB_CLIENT_ID           # developer identity, docs/developer-identity.md
npx wrangler secret put GITHUB_CLIENT_SECRET
npx wrangler secret put GITLAB_CLIENT_ID
npx wrangler secret put GITLAB_CLIENT_SECRET
npx wrangler secret put VERYFI_CLIENT_SECRET_KEY   # checks Veryfi webhook signatures
```

Every release:

```
npm run deploy     # vite build && wrangler deploy
```

Check: `curl https://chekueit.digital/api/health` returns
JSON with `"runtime":"cloudflare-workers"`.

## Neon setup

1. **Schema:** `npm run db:migrate` (reads `DATABASE_URL` from `.env`). Add a
   new numbered file in `migrations/` for every change; never edit an applied one.
2. **Auth trusted domains** (Neon console → Auth → Configuration): localhost is
   allowed; `https://chekueit.digital` is added. Add any
   custom domain before pointing users at it.
3. **Google sign-in** uses Neon's shared Google credentials, which are for
   development. For production, create a Google OAuth client and set it under
   Neon Auth → OAuth providers → Google (redirect URI
   `<NEON_AUTH_BASE_URL>/callback/google`).
4. **Admins** are rows in `app_admins` (matched by verified email).
5. **Email** uses Neon's shared sender; production needs custom SMTP
   (https://neon.com/docs/auth/production-checklist).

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
- **Data store:** Neon Postgres, reached only from the Worker. Firebase/Firestore
  was removed (Dec 2026); the browser no longer talks to a database directly.

## Limits

- Workers **Paid** is recommended. Free allows 10 ms of CPU and 50 outbound
  requests per request; one URL analysis makes roughly 8–12 requests and
  document analysis parses large base64 bodies.
- Request body: 100 MB (the API caps JSON at 20 MB).
- A single static asset may be at most 25 MiB. The main JS chunk is about
  9.7 MB, so it fits, but code-splitting is worth doing.

## Custom domain (later)

Add the domain to Cloudflare, then add to `wrangler.jsonc`:

```jsonc
"routes": [{ "pattern": "app.example.com", "custom_domain": true }]
```

and add it to the Neon Auth trusted domains. Cloud Run, the origin secret and
`npm run cf:setup` (`scripts/cloudflare-setup.ts`) belong to the old Cloud Run
setup and do not apply to the Worker.
