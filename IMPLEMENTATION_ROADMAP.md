# ChekueIT Implementation Roadmap

Persistent checklist for the product-evolution plan. Each slice is small, verified (type-check,
build, browser/API check) and committed + pushed to `feat/workers-port`. Audit details:
[docs/audit/phase-0-audit.md](docs/audit/phase-0-audit.md).

Legend: `[x]` done and verified · `[ ]` pending · `[~]` in progress

## Phase 0 — Audit
- [x] Backend, database, auth, provider and security audit
- [x] Frontend feature reality + design-system audit
- [x] Mobile responsiveness: no page-level or in-card overflow (070628a, ad6d8f2, 31fec79)

## Phase 1 — Core stabilisation and security (before any new surface)

**Slice 1.1: hardening with no schema change** (done)
- [x] `orgId` on verifications / API keys must be an org the caller belongs to
- [x] SSRF: parse IPv6 to bytes; block IPv4-mapped/compatible, NAT64, 6to4; validate final redirect hop; body-read timeout
- [x] Provider coverage: unconfigured/unavailable never count as clean; VT 404 = unknown; URLhaus host failure = unavailable; don't cache failures; no `SAFE INDICATORS` below a coverage threshold
- [x] `POST /data/verifications` requires a valid server signature
- [x] `POST /data/audit-logs` limited to USER_LOGIN / USER_LOGOUT with server-written details
- [x] Remove `keyHash` from API-key responses; generic error messages; hide `configError`
- [x] `probe=1` admin-only
- [x] Enforce signing-secret length in production

**Slice 1.4: guest sign-in prompt (owner request 2026-12-05)** (done)
- [x] Signed-out users get a sign-in prompt on every action in the main content (buttons, links, file pickers, submits, drops). "Continue as guest" runs the action once; closing cancels it. Never shown to signed-in users; navigation and form fields are not interrupted.

**Slice 1.2: issuer integrity** (done, migrations 0002/0003)
- [x] Organisations get `verification_status` (`pending|info_requested|verified|rejected|suspended`); only `verified` orgs' records produce `VERIFIED`
- [x] Unique `(org_id, sha256_hash)`; lookup prefers verified issuers and revocations; unverified claims are reported, never trusted
- [x] Reports show issuer verification status; organisation page explains the review

**Slice 1.3: document integrity** (done)
- [x] Original bytes required; real size (DB limit `upload_max_mb`) and magic bytes checked on the server
- [x] Images: the analysed image is the hashed file. PDFs: page images are client-rendered and the report says so (`inputBinding`)
- [x] Untrusted text delimited in both Gemini prompts; QR payloads capped (5 × 4096 chars)

## Phase 2 — Super Admin dashboard (owner priority)

**Slice 2.1: RBAC foundation** (done)
- [x] `admin_roles` bound to user id; SUPER_ADMIN only via `npm run admin:bootstrap`
- [x] Append-only `admin_audit_logs` (triggers block UPDATE/DELETE/TRUNCATE); refused attempts are logged too
- [x] Last-SUPER_ADMIN trigger; no self-suspend, self-role change or approving your own organisation
- [x] `/api/admin/*` with per-permission middleware

**Slice 2.1b: Super Admin hardening (owner request 2026-12-05)** (done, migration 0004)
- [x] Panel requires the Google-linked account holding the role
- [x] Second step: admin email + password (PBKDF2 hash only), 30-minute sessions bound to the tab, 5-attempt lockout
- [x] Password and admin email changeable from the Security tab
- [x] ~~IP allowlist~~ removed at the owner's request (migration 0005)

**Slices 2.2–2.6: `#/admin` dashboard** (done)
- [x] Overview (real counts, 30-day trend, computed notifications; billing shown as not set up)
- [x] Users: search, suspend/reactivate (ends sessions), revoke sessions, assign roles
- [x] Organisations/institutions review queue: approve, request info, reject, suspend, reactivate (reason required)
- [x] Verifications (metadata; content needs a logged reason), integrations health, audit trail + user activity
- [x] Platform settings in the DB and enforced server-side: maintenance mode, registrations, upload limit, providers required for "safe", disabled providers, support email
- [x] Admins & role permissions; support/feedback queue

## Audience segmentation, onboarding, billing, PWA (brief of 2026-12-06)
Audit: `docs/audit/phase-9-segmentation-billing-pwa-audit.md`. Details: `docs/accounts-and-onboarding.md`.
- [x] Sidebar pinned on desktop (8a89e3b)
- [x] Feature-based access: `entitlements.ts`, `requireFeature()`, developer tools opt-in (0008), nav/palette/direct-URL guards (db9ecf7)
- [x] Mandatory onboarding: personal / developer / business / institution, non-dismissible overlay, ADMIN + SUPER_ADMIN exempt, server gate `onboarding_required` (0009)
- [x] Welcome emails through Resend, logged in `email_log` (0010). Live sending needs `RESEND_API_KEY` + a verified sender domain
- [ ] Registration certificate / accreditation uploads: **needs object storage** (none configured)
- [ ] Plans + usage ledger + quota enforcement (guest IP quota)
- [ ] Paystack billing (needs test secret key)
- [ ] PWA (manifest, service worker, install, shortcuts, share target)
- [ ] Android widget via TWA; iOS widget with the Expo app

## Agreement Intelligence (brief of 2026-12-13)
"Understand Before You Agree": terms, privacy policies and other agreements explained in plain English.
- [x] `agreement_analyses` (owner-only; the report and its quoted excerpts are stored, never the full document) and `agreement` usage kind (0014)
- [x] Inputs: paste, PDF/DOCX/TXT (text extracted in the browser; scanned pages disclosed, no OCR), public URL (SSRF gate on every hop, manual redirects, 3 MB, 10 s timeouts, sign-in/CAPTCHA pages reported, never bypassed)
- [x] Pipeline: ¶-labelled chunks with the document outline; every excerpt matched against the source or discarded; consolidation pass (duplicates, contradictions, overlooked clauses, missing topics limited to ones no chunk covered); server-computed score with listed factors
- [x] Prompt injection: delimited input, tag stripping, deterministic detection disclosed in the report
- [x] `#/agreements` page under a new "Understand" nav group; saved reports with reopen and delete
- [x] Tests: `npm run test:agreements` (deterministic), `npx tsx scripts/agreements-live.mts` (live Gemini)
- [ ] OCR for scanned PDFs; domain packs (employment, loan, insurance contracts)

## Phase 3+ (unchanged order from the brief)
3 Document intelligence · 4 Threat-intel expansion (Web Risk, PhishTank, OpenPhish, urlscan,
AbuseIPDB, OTX, DNS/CT) · 5 Issuer verification network · 6 Enterprise SaaS (tenancy, API v1,
webhooks, Paystack/Flutterwave billing) · 7 Communication security · 8 Mobile + extension

## External dependencies (owner action needed when reached)
- Google Web Risk, urlscan.io, AbuseIPDB, OTX, PhishTank API keys (Phase 4)
- Paystack and/or Flutterwave merchant account (Phase 6)
- Institutional partners for issuer onboarding (Phase 5)

## Change log
- 2026-12-13: Agreement Intelligence (0014).
- 2026-12-06: Developer tools opt-in and feature-based navigation (0008); mandatory account onboarding (0009).
- 2026-12-05: Slices 1.2, 1.3, 2.1–2.6 and Super Admin hardening (step-up sign-in, Google-only). IP allowlist removed at the owner's request (0005).
- 2026-12-05: Slice 1.4 guest sign-in prompt.
- 2026-12-05: Slice 1.1 security hardening (968fc91).
- 2026-12-05: Phase 0 complete. Responsive fixes 070628a, ad6d8f2; table restyle 31fec79.
