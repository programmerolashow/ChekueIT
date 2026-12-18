# Hackathon expansion (Kwara AI Summit 2.0): audit and plan

Date: 2026-12-18 · Branch: `feat/workers-port` @ c6215ec · Status: **audit only, no code changed. Not committed (owner instruction).**

## 1. Contradictions between the brief and the repo

| Brief says | Repo actually has | Plan |
|---|---|---|
| Firebase Auth + Firestore, "do not replace Firebase Auth" | Neon Postgres + Neon Auth (Better Auth, Google only, 15-min EdDSA JWT) | Read the rule as "do not replace **Neon Auth**". There will be no Firestore and no second auth system. |
| "Existing PWA" | No PWA: no manifest, no service worker, and the SVG `apple-touch-icon` is invalid on iOS | Build a PWA from scratch in Phase 8. |
| "Existing storage" for evidence uploads | No object storage: no R2/KV/D1 bindings, and files are processed in memory and discarded | **Owner decision needed** (see §4). |
| Org statuses: Pending / Under Review / Info Required / Approved / Rejected / Suspended / Revoked | `pending, info_requested, verified, rejected, suspended` | Add `under_review` and `revoked` with an *additive* CHECK change. Keep `verified` as the stored value and show it as "Approved". |
| Phase 10 eight features (paused 2026-12-13) | Only `src/types/intel.ts` exists, and nothing uses it | This brief replaces that order. Identity ≈ Phase 10 F3 and Community ≈ F8. Conversation-analyzer types are reused for the assistant's "scam message" tool. |
| Commit and push each slice (memory) | Owner: "Do not commit any of these tasks" | Nothing will be committed or pushed. Changes stay in the working tree. |

Gemini returned a 200 on 2026-12-18, so the 429 blocker looks cleared.

## 2. What exists that we reuse

- **URL engine** (`src/server/urlAnalyzer.ts`, `threatIntel.ts`, `ssrf.ts`): SSRF-safe redirect chain (5 hops, DoH-validated per hop), structural signals, homograph mixed-script check, RDAP age, and URLhaus/OpenPhish/GSB/VirusTotal with a coverage threshold (`intel_min_providers_for_safe`). Gemini runs after these. Caches are in memory and per isolate.
- **Document pipeline** (`/api/analyze/document`, `documentPipeline.ts`, `documentAnalyzer.ts`): magic bytes, real hash, `lookupAuthoritativeHash` (verified issuers only, revocations win), Gemini forensic JSON (OCR text plus extracted fields), and HMAC `signReport`.
- **Orgs** (`organizations`, `organization_members`, `organization_representatives`, `institution_profiles`, `authoritative_records`): admin review with `DECISIONS`, reason required, self-approval blocked, `admin_audit_logs` append-only.
- **Metering**: `meter()`/`settleCheck`/`refundCheck`, `usage_events_kind_check` = url, qr, document, agreement. A new kind needs a migration.
- **AI**: `src/server/intel/ai.ts` `generateJson` (structured, 2 attempts, 429 → `AiUnavailableError` → 503). No streaming anywhere.
- **Admin UI**: `AdminView.tsx` `TABS` + `rbac.ts` `PERMISSIONS` (`threats.manage` already exists, unused).
- **Shell**: hash router (`router.ts` `NAV_PAGES`), `nav.ts` `NAV`/`NAV_GROUPS`/`requires`, mobile `ScanSheet` (not feature-gated, bug), `MoreSheet`.

## 3. Gaps found (fix as part of the relevant phase)

1. `loadAccess` derives the account type from legacy `app_users.role`, not `account_type`, so institutions get `organization` only because onboarding writes `role='business'`. This is fragile. Phase 2 must gate the org portal on `organization` and read `account_type` too.
2. `member_role` (owner/analyst/viewer) is stored but never enforced, and a viewer can register records. Phase 2 will enforce it.
3. `aiRiskContribution` in the document analyzer is requested and never used (harmless; leave it).
4. Issuer matching is exact SHA-256 only, so a re-saved receipt never matches. That is the core reason for issuer profiles.
5. QR: decoding runs on the main thread, every frame redoes canvas allocation and `getContext`, there is no viewfinder crop and no `BarcodeDetector`, rescanning the same code re-runs the full pipeline, and the server pipeline is serial (redirects → intel → Gemini).
6. QR server: lightning/paypal are not recognised as payment, and Wi-Fi/payment payloads are not parsed.
7. There is no brand/known-domain list, no edit-distance lookalike check and no certificate-transparency lookup.
8. `/api/analyze/*` and `/api/data/*` have no CORS, and there is no device-link flow, so the extension needs one.
9. Three UI files still import `lucide-react` directly.

## 4. Owner decisions needed before building

1. **File storage** for community evidence screenshots and issuer sample documents. Options: Cloudflare R2 binding (recommended: same platform, private bucket, served only through authorised Worker routes), Neon Object Storage, or no files (text/URL evidence only, with issuer samples processed in memory and only the extracted structure kept).
2. **Migrations while nothing is committed.** Applying new migrations to the Neon DB records them in the ledger even though the files are not in git. Options: apply them to a Neon branch only and point local dev at it (recommended), or apply them to main.
3. **Deadline.** It decides how far down the priority list to go. Each phase below is about a day of focused work or more.

## 5. Build plan (each phase verified before the next: `npm run lint`, `npm run build`, tests, browser walk with screenshots)

**Phase 2: Issuer Verification Network (flagship)**
- Migration A (additive): org statuses `under_review`, `revoked`; `issuer_profiles` (org, name, document_category, status draft|submitted|approved|rejected|suspended, version); `issuer_profile_rules` (typed rules only: required_field, field_format (bounded regex, RE2-safe length cap), field_relation, value_in_list, qr_format, signature_required, api_check_required, severity); `issuer_signing_keys` (public JWK/PEM only, alg in Ed25519|ES256|RS256, fingerprint, status); `issuer_api_integrations` (https endpoint, method, param/response mapping, timeout ≤ 8 s, credential ciphertext (AES-GCM with a Worker secret `ISSUER_CRED_KEY`), status pending_review|approved|disabled); `issuer_templates` (extracted field layout JSON from samples).
- Engine `src/server/issuer/`: profile match (claimed issuer from OCR fields + `expectedIssuer` → verified org name/domain), rule evaluation (pure, unit-tested), signature verification with WebCrypto (signed QR payload as compact JWS, verified against the registered key), issuer API call through the existing SSRF gate plus an admin-approved host allowlist, and evidence combination into the brief's §3.7 classes. These sit *on top of* the existing `VerificationStatus`, which is unchanged for back-compat.
- The org portal is new sections in `OrganizationView`: profiles, rule builder, rule test against a sample, keys, QR formats, API integration, verification history, analytics (real counts only), and team (enforce `member_role`; invites only if time allows).
- Admin: Issuer tab (profiles, rules, API integrations review, revoke) with permission `issuers.review`.
- Demo: the fictional "Kobokash Demo Fintech (fictional — demonstration only)", a seed script, a synthetic receipt generator that signs a QR payload with a demo key held only in the script, and three receipt variants (genuine, tampered amount, unsigned).

**Phase 3: QR improvements.** Measure a baseline first, via a timing harness in the panel (camera init, decode, assessment), recorded before and after. Then:
- `BarcodeDetector` fast path, with jsQR moved to a Web Worker.
- Viewfinder crop and reused canvas/context.
- Dedup of recent payloads (session cache) and an in-flight request guard.
- Server: payload parsing (Wi-Fi, payment), lookalike check (shared with Phase 4) and the §4.3 classification labels mapped from the existing status.

**Phase 4: Identity checker.**
- `src/server/identity/`: curated brand list (Nigerian banks/fintechs/government/universities, as public domain names only), Damerau-Levenshtein + confusable skeleton (Unicode TR39 subset), and registrable domain via a bundled PSL snapshot.
- RDAP, CT via crt.sh (free, rate-limited, degrades to "unavailable"), page title/meta via the existing safe fetch, and email display-name/domain mismatch.
- Classes: confirmed (matches a ChekueIT-verified org domain), unverified, suspicious, likely impersonating.

**Phase 5: Community reports.**
- Tables: `community_reports` and `community_indicators` (normalised value + hash, report count, distinct reporters, status unreviewed|corroborated|confirmed|rejected).
- Moderation tab, redaction and a public dashboard with aggregate counts only.
- Only `confirmed` indicators feed `runThreatIntelligence` as provider `chekueit_community`, and they are never counted as malicious before confirmation.

**Phase 6: Assistant.**
- Channel-agnostic `src/server/assistant/` (conversation store, tool router → existing services). The model picks tools via a JSON plan and never writes results itself, and result cards are rendered from tool output.
- `#/assistant`. Non-streaming, because the stack has none; a typing state stands in for it.
- WhatsApp is shown as "Coming soon", with no connect button.

**Phase 7: Browser Guard.**
- `extensions/browser-guard/` MV3: permissions `storage`, `contextMenus`, `notifications`, `webNavigation`, and host permission for the ChekueIT origin only.
- Popup, context menu, interstitial page (`warning.html`, redirect via `tabs.update` on a confirmed high risk only), and a local cache.
- Account link via a device code (new `/api/extension/link` endpoints, short-lived extension token scoped to verify only, stored in `chrome.storage.session` with refresh). Anonymous mode uses the guest quota.

**Phase 8: Mobile/PWA.** Manifest, PNG icons, a service worker that caches only the app shell (never `/api/*`), `share_target` → `#/url?u=`, and a documented compatibility table (Kiwi/Edge Android/Firefox Android vs Chrome Android: no extensions).

**Phase 9:** regression run of all `test:*` scripts, browser walks with screenshots and the demo walkthrough doc.
