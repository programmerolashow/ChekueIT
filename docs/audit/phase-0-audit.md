# Phase 0 — Technical Audit (2026-12-05)

Branch `feat/workers-port` @ `31fec79`. Read-only audit of the backend (worker, server modules,
migrations, auth, providers) and the frontend (pages, data flow, design system). Every claim
below was traced to code; line references are as of this commit.

## 1. Architecture

- **Frontend:** Vite + React 19 + Tailwind v4 SPA, served by Workers Static Assets with SPA
  fallback. Hash router (`src/lib/router.ts`). Design system in `src/components/ui/*`
  (Solar icons, semantic tokens).
- **Backend:** one Cloudflare Worker (Hono, base path `/api`, `src/worker/index.ts`). Only
  `/api/*` executes the Worker (`wrangler.jsonc`).
- **Database:** Neon Postgres over HTTP (`src/server/db.ts`), parameterised tagged templates.
  One migration, `migrations/0001_init.sql`, applied by `scripts/migrate.ts`
  (`schema_migrations` table, no checksums).
- **Auth:** Neon Auth (Google sign-in). Browser sends `Authorization: Bearer <JWT>`; Worker
  verifies via JWKS with `jose` (`src/server/neonAuth.ts`). Admin = row in `app_admins`
  looked up **by email** on every request.
- **External calls:** Gemini, URLhaus, OpenPhish, Google Safe Browsing v4, VirusTotal v3,
  RDAP (rdap.org), Cloudflare DoH, and target URLs (redirect-chain + TLS inspection).
- **Bindings:** `ASSETS`, `ANALYSIS_LIMITER` (35/min/IP), `API_LIMITER` (120/min/IP).
  No KV, R2, D1, Queues, Cron or Durable Objects.

### Tables (0001_init.sql)
`app_admins`, `app_users` (role `user|business|admin`), `organizations`,
`organization_members` (`owner|analyst|viewer`), `authoritative_records`, `verifications`
(jsonb report, generated `sha256_hash`), `api_keys` (sha256-hashed), `audit_logs`,
`shared_reports`, `feedback`. No FKs on `app_users.org_id`, `verifications.org_id`,
`api_keys.org_id`, `audit_logs.actor_id`. No RLS; Worker connects as DB owner.

## 2. What is real today

| Area | Status |
|---|---|
| URL analysis (`POST /api/analyze/url`) | Real: SSRF-guarded fetch, redirects, TLS, RDAP, 4 providers, Gemini signal, HMAC-signed report |
| Document analysis (`POST /api/analyze/document`) | Real: SHA-256, authoritative-hash lookup, duplicate check, Gemini OCR/forensics, signed report |
| QR | Client-side decode (jsQR) → URL analyser |
| History | Real for signed-in users (Postgres); guests use localStorage (30 records) |
| Sharing | Real: only server-signed reports can be shared; public read |
| Organisations | Minimal: create, list, issuer hash registry, revoke/restore. No members/invites |
| API keys | Real: hashed, shown once, revocable, usage counter. `/api/v1/verify` is URL-only |
| Audit log | Real table, but clients can write arbitrary entries |
| Feedback | Write-only (no read endpoint) |
| Bulk jobs | In-browser only (lost on reload), max 10 |
| Admin | Single global flag; no admin routes, no user management, no admin audit trail |
| Retention setting | Stored, **never enforced** (no purge job) |
| "Immutable" audit log | Label only; plain table |
| Dashboard totals | Computed from at most 100 (signed-in) / 30 (guest) client rows |
| Billing, plans, RBAC, issuer verification, webhooks, members | Do not exist |

## 3. Security findings (ranked)

### Critical
1. **Issuer impersonation.** Any verified user can create an organisation with any name and
   domain (`dataRoutes.ts:300-320`), register any SHA-256 (`:362-384`), and every matching
   upload then gets a signed "VERIFIED … issued by <org>" report (`documentAnalyzer.ts:297-319`),
   shareable publicly. The lookup is global (`index.ts:120-123`).
2. **Revocation masking.** Hash lookup is `LIMIT 1` with no ORDER BY across all orgs
   (`index.ts:123`); another org registering the same hash as active can hide a revocation.
3. **Hash not bound to analysed content.** The hash comes from client `rawBase64` while Gemini
   sees client-rendered `pageImagesBase64` (`index.ts:246-251`, `documentAnalyzer.ts:50-76`).

### High
4. **SSRF:** IPv4-mapped IPv6 in hex form (`::ffff:7f00:1`) bypasses the check
   (`ssrf.ts:45-60`); NAT64/6to4/IPv4-compatible ranges not blocked.
5. **SSRF:** final redirect hop not validated, then `HEAD` sent to it
   (`urlAnalyzer.ts:195-238, 642`).
6. **Admin bound to an email string**, not an immutable user id (`dataRoutes.ts:37-41, 74`).
7. **Forgeable audit entries:** `POST /data/audit-logs` accepts any action text
   (`dataRoutes.ts:159-171`).
8. **Unsigned reports accepted into history** (`dataRoutes.ts:223-254`) and can trigger fake
   `SECURITY_ALERT` rows.
9. **Missing provider = clean:** unconfigured/unavailable add 0 risk and can still yield
   `SAFE INDICATORS` (`urlAnalyzer.ts:796-814, 941`); VirusTotal 404 returned as `clean`
   (`threatIntel.ts:355-362`); URLhaus host-lookup failure falls through to `clean`
   (`:159-178`); `unavailable` results cached 10 min.

### Medium
10. Prompt injection: untrusted filename, PDF text, QR summaries and page `<title>` go straight
    into Gemini prompts (`documentAnalyzer.ts:95-102`, `urlAnalyzer.ts:360-369`).
11. Body limit trusts `content-length`; declared file size trusted; no magic-byte check.
12. Public `GET /api/providers?probe=1&refresh=1` triggers paid outbound calls (amplification).
13. URL body read has no timeout after headers arrive (`urlAnalyzer.ts:224-256`).
14. `orgId` not membership-checked on verifications / API keys (`dataRoutes.ts:252, 446`).
15. Shares: guest-creatable, permanent, no owner, no revoke.
16. Error messages and missing-env names leak to clients (`index.ts:179, 222, 276`).
17. No Content-Security-Policy anywhere.

### Low / debt
18. `keyHash` returned to clients (`dataRoutes.ts:416`).
19. No per-key quota; rate limiter silently skipped if binding missing.
20. Signing secret length not enforced in production (`config.ts:32-34`).
21. Unbounded per-isolate caches (`threatIntel.ts:8-10`).
22. Retention never enforced; DELETE of verifications not audited.
23. Gemini calls have no timeout; model id `gemini-4-hydrogen` unverified; `User-Agent: aistudio-build`.
24. Admin seed (a personal email) hardcoded in frozen migration `0001_init.sql`.

## 4. Frontend findings

- Role gating in the UI is display-only; the server re-checks everything (good).
- `PATCH /data/me` lets a user self-assign `business` (grants nothing server-side today).
- UX gaps: History delete and registry Revoke have no confirmation or error display; Settings
  save swallows errors; QuickFeedbackModal lacks a focus trap; bulk queue silently lost on reload.
- Design-system leftovers: `ReportDetailView`, `QuickFeedbackModal`, `RiskAlertToast` still use
  lucide-react and the legacy slate palette; filter/form areas of Audit Logs, Organization and
  Settings still legacy (their tables were migrated in `31fec79`).
- API reference documents a `RateLimit-Reset` header the Worker never sends (it sends `Retry-After`).

## 5. Dead code / leftovers

- `worker-configuration.d.ts` still declares Firebase vars and lacks `DATABASE_URL`,
  `NEON_AUTH_BASE_URL` (re-run `npm run cf:types`).
- Firestore-named functions in `storageService.ts` now call Postgres.
- Cloud Run leftovers: `scripts/cloudflare-setup.ts`, `.env.cloudflare.example`, `cf:setup`.
- `APP_URL` unused; `aiRiskContribution` requested but unused; `package.json` name `react-example`;
  `metadata.json` (AI Studio).

## 6. Environment variables

`NODE_ENV`, `DATABASE_URL`, `NEON_AUTH_BASE_URL`, `REPORT_SIGNING_SECRET` (≥32 chars),
`GEMINI_API_KEY`, `URLHAUS_AUTH_KEY` (optional), `GOOGLE_SAFE_BROWSING_API_KEY`,
`VIRUSTOTAL_API_KEY`, `APP_URL` (unused), `DISABLE_HMR` (dev).
