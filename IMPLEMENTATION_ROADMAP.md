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

**Slice 1.2: issuer integrity (needs migration; depends on the admin approval flow in 2.1)**
- [ ] Organisations get `verification_status` (`pending|verified|rejected|suspended`); only `verified` orgs' records produce `VERIFIED`
- [ ] Unique `(org_id, sha256_hash)`; lookup prefers revoked and verified issuers
- [ ] Reports show issuer verification status

**Slice 1.3: document integrity**
- [ ] Require `rawBase64`; check real byte size and magic bytes on the server
- [ ] Bind the analysed page images to the hashed file
- [ ] Prompt-injection hardening (delimited untrusted data; cap Gemini's ability to lower scores)

## Phase 2 — Super Admin dashboard (owner priority)

**Slice 2.1: RBAC foundation (migration)**
- [ ] `admin_roles` / permissions bound to **user id** (not email); `SUPER_ADMIN` provisioned by a bootstrap script, never via an API
- [ ] Server-only admin audit log (append-only: no UPDATE/DELETE grants for the app role)
- [ ] Self-lockout guards (cannot demote/suspend the last SUPER_ADMIN)
- [ ] `/api/admin/*` route group with per-permission middleware

**Slice 2.2: `#/admin` shell + overview (real counts only)**
**Slice 2.3: users (list, search, suspend/reactivate, revoke sessions)**
**Slice 2.4: organisations/institutions review queue (approve/reject with reason) → unblocks 1.2**
**Slice 2.5: verification monitoring, integrations health, audit log viewer, platform settings (DB-backed)**
**Slice 2.6: admin roles & permissions management, notifications**

## Phase 3+ (unchanged order from the brief)
3 Document intelligence · 4 Threat-intel expansion (Web Risk, PhishTank, OpenPhish, urlscan,
AbuseIPDB, OTX, DNS/CT) · 5 Issuer verification network · 6 Enterprise SaaS (tenancy, API v1,
webhooks, Paystack/Flutterwave billing) · 7 Communication security · 8 Mobile + extension

## External dependencies (owner action needed when reached)
- Super Admin bootstrap: confirm the Neon Auth user id to provision (Slice 2.1)
- Google Web Risk, urlscan.io, AbuseIPDB, OTX, PhishTank API keys (Phase 4)
- Paystack and/or Flutterwave merchant account (Phase 6)
- Institutional partners for issuer onboarding (Phase 5)

## Change log
- 2026-12-05: Slice 1.4 guest sign-in prompt.
- 2026-12-05: Slice 1.1 security hardening (968fc91).
- 2026-12-05: Phase 0 complete. Responsive fixes 070628a, ad6d8f2; table restyle 31fec79.
