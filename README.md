# ChekueIT: Verify Before You Trust

ChekueIT is a digital-safety and verification platform for people and organisations in any country. It started in Nigeria, which is still its home market. It helps people and organisations check links, QR codes, documents, receipts, senders and agreements **before** they trust them, and it explains every result in plain language.

- **Live app:** https://chekueit.digital
- **Developer portal and API reference:** served by the same app (Developers → API portal)
- **Built by:** Illias Olanrewaju (Founder and Chief Technology Officer)

---

## Contents

1. [Why ChekueIT](#why-chekueit)
2. [Who it is for](#who-it-is-for)
3. [Features](#features)
4. [How ChekueIT decides](#how-chekueit-decides)
5. [Architecture](#architecture)
6. [Project structure](#project-structure)
7. [Getting started](#getting-started)
8. [Configuration](#configuration)
9. [Database](#database)
10. [Testing](#testing)
11. [Deployment](#deployment)
12. [Demo kit: a fictional issuer](#demo-kit-a-fictional-issuer)
13. [Roadmap](#roadmap)
14. [Further documentation](#further-documentation)

---

## Why ChekueIT

Fake bank alerts, look-alike websites, edited receipts, doctored certificates, phishing QR codes and "job offers" that ask for a fee reach people every day, mostly through WhatsApp, SMS and email. Most people have no quick way to check them.

ChekueIT gives them one place to ask "can I trust this?", and an answer that shows its evidence: what was checked, what was found, what could not be checked, and what to do next.

## Who it is for

Every account goes through a short onboarding and picks one of four types. Features and plans follow the account type. Business and institution accounts need an application that an administrator approves; nobody becomes one instantly.

Everyone who signs in with Google after the setting `phone_required_since` must have a phone number, stored with their Google account id. People still signed in from before are asked the next time they sign in. With `google_phone_enabled` on, the number is read from Google first; that needs our own Google OAuth app in Neon Auth with the `user.phonenumbers.read` permission approved.

| Account | Typical use |
|---|---|
| **Personal** | Check a suspicious link, message, QR code or receipt; ask Sentry; report a scam |
| **Business** | Protect staff and customers; check suppliers' documents and links in bulk |
| **Institution** | Universities, agencies and issuers: register authoritative documents and teach ChekueIT to recognise them |
| **Developer** | Use the versioned `v1` API, keys, webhooks and SDKs |

Signed-out visitors see the public landing page. The web app needs an account, while shared report links (`?share=`) stay public.

---

## Features

### Sentry, the ChekueIT Assistant

Sentry is a conversational assistant that lives on every page. It is drawn as a glossy 3D robot with teal eyes and a shield on its chest (`src/assets/sentry/`).

- **Opening it:** click the Sentry button at the bottom right. It opens as a panel docked on the right on desktop and full screen on phones. Close it with its header, the close button or Esc. Whether it is open is remembered.
- **What it does:** paste a link, a message, an email address or a photo of a QR code (decoded in the browser). Sentry picks the right check, runs it through the same services and check limits as the check pages, and explains the result.
  - Links and QR content go to the link analyser.
  - Email addresses and websites go to the Identity Checker.
  - Pasted offers and messages go to the message red-flag check.
- **Evidence first:** verdicts, scores and findings in a Sentry card come from the check's own report, with its reference ID and a link to the full check. The AI only chooses which check to run and writes the explanation. User text is treated as data, so prompt-injection attempts are ignored.
- **Official websites:** Sentry gives the official website or page found by the check, never one from the AI. Web addresses the AI writes that no check returned are removed. "Where does it go?" and "find the official site" re-check the link sent earlier.
- **Without AI** (no key, quota or rate limit): Sentry still runs the checks, routes requests by rules, gives built-in safety guidance ("I already clicked", fake bank alerts, how to report) and says that its explanation is a standard reply.
- **Conversations:** signed-in users' conversations are saved and can be reopened or deleted. Guest chats are never stored.
- **Motion:** Sentry bounces gently, faster while a check runs, and tilts toward the pointer. All motion stops for people who prefer reduced motion.
- **API:** `POST /api/assistant/message`; `GET/DELETE /api/data/assistant/conversations[/:id]`.

### Check a link (`#/url`)

- Follows every redirect hop through an SSRF-safe path (5 hops, DNS validated on each hop). Private-network targets are blocked; a domain that does not resolve is reported as "could not be reached", never as safe.
- Structural and homograph signals, RDAP domain age, and look-alike/brand-impersonation detection.
- Threat intelligence from URLhaus, OpenPhish, Google Safe Browsing, VirusTotal and **ChekueIT Community** (moderator-confirmed scams).
- Gemini writes a plain-language explanation of the result.
- **Where the link leads:** the final domain, who it belongs to, the redirect journey with warnings (shorteners, a change of website, loss of HTTPS, loops), domain registration details, and a text-only preview read by the server. If the end of the link cannot be established, the result says "Destination could not be reliably determined."
- **Find the legitimate website:** when a link looks like, contains or claims to be a known organisation, ChekueIT shows that organisation's official website and, where it can be verified, the exact page (sign-in, payment, registration ...), with the evidence and buttons to visit or copy it. Otherwise it says "No verified official destination found."
- **Opening a link is a decision:** nothing opens by itself. High-risk links cannot be opened from ChekueIT; anything not cleared needs an explicit acknowledgement.
- How all this works, and its limits: [docs/destination-intelligence.md](docs/destination-intelligence.md).

### Scan a QR code (`#/qr`)

- Reads codes from the camera, a photo or a PDF. Uses the browser's native `BarcodeDetector` where available and falls back to jsQR on a cropped, downscaled viewfinder.
- One decode at a time, paused while the tab is hidden, torch control where supported, and on-device timings (camera start, time to decode, assessment time).
- A repeat scan of the same code within 5 minutes reuses the saved result.
- **Payload parsing** (`src/server/qrPayload.ts`):
  - NQR / EMVCo merchant codes: merchant, payment provider, merchant ID, reference, city, country, amount in NGN, static or dynamic, and a CRC check so an edited code is flagged.
  - Wi-Fi codes: the password is masked; open and WEP networks are warned about.
  - Recipients that ChekueIT moderators confirmed as scams are flagged. ChekueIT never starts a payment and never calls a recipient verified.
  - Contact cards, crypto/UPI/payto payment URIs, and tel/sms/mailto.
- Shows where the code leads and the legitimate website, exactly as for links.
- Signed issuer codes (`CHKV1:…`) are verified instantly, before any URL analysis.
- **Verdicts in plain language:** No known threats detected, Suspicious destination, Known malicious destination, Redirect requires further inspection, Unsupported QR payload, Unable to verify. "No known threats" is never presented as "safe".

### Check a document (`#/documents`)

- Checks the real file type (magic bytes) and size, and computes a SHA-256 hash.
- Looks the hash up against records registered by verified issuers; a revocation always outranks a match.
- Gemini performs forensic OCR and field extraction.
- Every report is signed with an HMAC so it cannot be edited after the fact.
- When the document claims to come from a registered issuer, the **Issuer Verification Network** adds its evidence (below).

### Issuer Verification Network

Organisations teach ChekueIT how to recognise their own documents, such as receipts, certificates and letters.

- **Issuer profiles** (`#/organization` → Issuer Verification Network): fields, layout variants, typed rules (required fields, formats, value lists, a signed-QR requirement, severity) and public signing keys (EdDSA or ES256). Profiles can be tested against a sample document before they are submitted for review. Owners and analysts can edit; viewers have read-only access. The approved version stays in use while a newer draft is edited or reviewed.
- **Signing keys:** *retire* a key when replacing it (printed codes stay valid); *revoke* it, with a reason, only if someone else may have the private key (every code it signed fails).
- **Review:** Super Admins approve profiles, request changes, suspend them or revoke an issuer. Every decision is audit-logged.
- **Engine** (`src/server/issuer/`): matches the claimed issuer from the OCR text and applies only **admin-approved** profiles from **verified** organisations. No scripts are executed.
- **Signed QR codes** (`CHKV1:<compact JWS>`) are verified with WebCrypto against the issuer's registered key, and the signed values are compared with the printed ones, so an edited amount is caught. `POST /v1/verify/qr` checks them too.
- **Evidence ranking, never inverted:** issuer registry record > valid signature > pattern match. A pattern match alone is never presented as proof.
- **Result classes:** Issuer Confirmed, Digital Signature Valid, Issuer Pattern Matched, Inconclusive, Suspicious Indicators, Tampering Detected, Issuer Verification Failed. A document from an issuer with no profile is **inconclusive, never fraud**.
- **Fast path:** `POST /api/analyze/issuer-code` checks a signed issuer code instantly, with no AI and no network fetch, and is not metered.

### Identity & Impersonation Checker (`#/identity`)

- **Inputs:** a website, a sender's email (with display name), the organisation they claim to be, and the message itself.
- **Evidence:** official-domain match (a curated list of Nigerian banks, fintechs, government agencies, universities and telcos, global brands, and every ChekueIT-verified organisation), look-alike analysis, RDAP registration age, first public certificate (certificate transparency), threat feeds, free-mail accounts posing as organisations, display-name/domain mismatches, MX records, and scam language (OTP/PIN requests, upfront fees, payments to personal accounts, gift cards or crypto, pressure, secrecy, paid job offers).
- **Look-alike detection** (`src/server/identity/lookalike.ts`): homoglyphs (Cyrillic/Greek letters, digit swaps, `rn`→`m`, punycode), typosquats (Damerau–Levenshtein), brand + lure words (`gtbank-verify`), a brand in the subdomain of an unrelated domain, and the same name on a different domain ending. It also runs in every link and QR check.
- **Results:** Confirmed official, Unverified, Suspicious, or Likely impersonation, with confidence, evidence, next steps, and what the check *cannot* establish. It never claims to verify a social-media account and never calls something fraud on similarity alone.
- Deterministic (no AI); metered as a link check. `POST /api/analyze/identity`.

### Network & device security (`#/security`)

Checks a Wi-Fi network for warning signs (weak protection, copied hotspot names, sign-in pages that ask for too much) and self-checks for device exposure, DNS, app privacy and Bluetooth. The Security centre turns finished checks into a score, reports show what changed since the last check, a monthly reminder is optional, and Sentry can advise from saved checks. A browser cannot scan Wi-Fi or read settings, so results rest on the person's answers and every finding says where it came from. Details and the plan for later phases: `docs/network-device-security.md`.

### Notifications

The bell in the top bar shows unread notifications; the app checks every 15 seconds while it is open. A new scam alert also pops up at the top of whatever page the person is on and stays until they close it. Nothing else pops up. Everyone gets scam alerts (only when a moderator confirms a scam; approving a report alerts nobody) and announcements (Administration → Announcements). Each person also gets their own: report outcomes, organisation and issuer reviews, payments and plan changes, and check limits. A scam alert names the confirmed link, number or account, and shows the moderator's summary only for public reports.

### Community Scam Reporting Network (`#/community`)

A suspicious, high-risk or critical result (link, QR code, document, identity or Sentry check) shows a **Report scam** button that opens the report form already filled in (`src/lib/reportDraft.ts`). Risky checks in History have the same button, however old. Agreement checks don't: one-sided terms are not a scam.

- **Report** links, websites, phone numbers, emails, accounts, payment accounts, messages, fake jobs and QR codes, with up to 3 screenshots stored in a private Cloudflare R2 bucket. Reports can be private or public. Limits: 10 reports a day, one per identifier per reporter every 30 days.
- **Grouping:** reports about the same thing are normalised into one indicator (`0803…` = `+234803…`; `WWW.X.com/login/?utm` = `x.com/login`).
- **No report becomes intelligence on its own:** `unreviewed` → `corroborated` (3+ distinct reporters; only raises it in the review queue) → `confirmed` (a moderator confirms after approving someone else's report). Only **confirmed** indicators feed link, QR and identity checks.
- **Moderation** (Administration → Community reports): approve, reject, mark duplicate, ask for info, escalate or withdraw, with a reason for every decision, all audit-logged. Moderators cannot review their own reports.
- **Public dashboard** (`GET /api/community/dashboard`): totals, top categories, weekly trend, confirmed indicators and moderator-written summaries. Personal data is removed automatically, and no reporter identity is ever exposed.

### Agreements (`#/agreements`)

Explains terms of service, privacy policies and contracts in plain English. Every quoted excerpt is matched against the source text, and the risk score is computed by the server, not the AI.

### ChekueIT Browser Guard (browser extension)

For Chrome, Edge, Brave, Opera and Firefox on computers. Tested automatically in Chrome, Edge and Firefox; not yet tried in Brave or Opera. Source in `extensions/browser-guard/`; linking page at `#/extension`.

- **Two levels.** Every account gets link checks, Sentry and confirmed-scam warnings, within its plan's own limits. Full protection (automatic website checks, page reading, link and download warnings, QR codes, documents, the full dashboard) needs a paid plan (`api_plans.browser_guard`) or any administrator role. The server decides on every request, so an ended plan falls back to the basics at once. Details and API: [docs/browser-guard.md](docs/browser-guard.md).
- **Link checks from anywhere:** type `chekueit`, Space and a link in the address bar, right-click, the toolbar button or Alt+Shift+V. Warning signs show on the device while typing; the full check opens on its own result page.
- **On the device:** the extension downloads hashes of moderator-confirmed scams and compares every page locally. A confirmed scam is stopped with a warning page; a look-alike of a known brand gets a badge and an explanation.
- **Automatic website checks (off until the person chooses):** only the website's name is sent, never in incognito. No AI is used, results are shared and cached (`site_scans`), and a daily limit applies (`guard_daily_site_checks`). No answer is shown as "Could not tell", never as safe.
- **Side panel:** website, link, QR code and document checks, Sentry with its history, activity, settings and account. Right-click works on links, selected text, pictures and pages. Checks and Sentry messages use the same allowance and history as the website.
- **Same logic as the server:** normalisation and look-alike detection are bundled from ChekueIT's own server modules, and `npm run test:extension` proves they match exactly.
- **Linking by device code:** the extension shows a code like `ABCD-EFGH`, the signed-in user approves it at `#/extension`, and the browser that approved it hands back a one-time secret, so a code approved elsewhere connects nothing. The extension receives a scoped token (stored only as a hash, usable only on `/api/extension/*`, revocable at any time; five browsers at most, 90 unused days end it). The extension never sees a password.
- **Reading pages (off until the person allows it):** forms that ask for private details, imitation of known organisations, misleading links and QR codes are looked for on the device. Page text and typed values are never sent, and mail and chat websites are skipped.
- **Link warnings (off until the person allows it):** pointing at a link, or reaching it with the keyboard, shows a warning beside it when it leads to a confirmed scam or a look-alike. Decided on the device.
- **Downloads (off until the person allows it):** risky files are held until the person decides, judged by name and origin. Files are not read or sent, and this is not a virus scan. Files from confirmed scams are never kept.
- **Dashboard:** what was stopped and warned about, by day and website, with a spreadsheet to save.
- **Permissions:** `storage`, `contextMenus`, `webNavigation`, `alarms`, `activeTab`, `sidePanel`, `scripting`, optional `notifications` and `downloads`, and optional access to websites. Required host access is ChekueIT only. Reasons: [docs/browser-guard-store.md](docs/browser-guard-store.md).
- **Install** (not yet in any store): `npm run build:extension` makes a package for each browser. In Chrome, open `chrome://extensions`, turn on Developer mode, then Load unpacked → `extensions/browser-guard/dist`. For a local server: `npm run build:extension -- --dev` → `dist-dev`.

### Installable app (PWA) and share target

- Installable on phones and desktops, with home-screen shortcuts (Check a link, Scan a QR code, Report a scam).
- **Share to ChekueIT** on Android from WhatsApp, SMS or email: a link (even inside a message) opens Check a link prefilled; other text opens Sentry. Nothing runs until you press the button.
- The service worker (`public/sw.js`) caches only the app shell, never `/api/*`, so results are always live. See [docs/mobile-compatibility.md](docs/mobile-compatibility.md).

### History and signed reports

Past checks with the full detail of each signed report, PDF export, and shareable report links. Shared copies are public, so query values, fragments, sign-in details, long tokens and Wi-Fi passwords inside links are hidden before the copy is signed.

Reports are kept as long as the plan shows them (at least 90 days), or for the period chosen in Settings. An hourly job deletes older ones, after an in-app notice a week before (`src/server/retention.ts`).

### Organisations and institutions (`#/organization`)

Organisations go through admin review before they can issue documents. Institutions open on issuing, businesses on checking.

- **Team:** owners invite analysts and viewers by email. The invite is answered inside the app by whoever signs in with that address. The team shares the checks on the organisation's plan, and each person's own plan is used only when those run out.
- **Issued documents:** search, filters, export, a page per document with its history, and revoking with a reason (owner only). Import a CSV with up to 5,000 rows; files are fingerprinted in the browser and never uploaded.
- **QR codes:** a link to the public certificate check, or a code signed in the browser with the organisation's own key. One at a time or from a CSV.
- **Shared checks and link batches:** members choose whether to share their checks. Batches of up to 50 links are saved and can be continued.
- **Activity and settings:** who changed what, editable details, and replies to the reviewer. Reviewed details stay locked.

### Check a certificate (`/issuers`)

A public page for every verified organisation. If the owner turns it on, anyone can check a reference number and see its document type, date and whether it was revoked. The registered name is never shown: a visitor types a name and is told whether it matches.

### Developers

- Versioned public API `v1` with API keys, scopes, quotas and signed webhooks; OpenAPI 3.1 spec as the source of truth (`src/shared/openapi.ts`) with contract tests.
- Developer identity: a developer connects GitHub or GitLab before creating or using keys. Setup and rules: `docs/developer-identity.md`.
- Developer dashboard: keys, usage, a searchable request log, verification results, webhook settings with payloads and retries, alerts for quota and webhook failures, and a playground.
- Public portal: documentation, pricing and limits, support, and a status page.
- SDKs for JavaScript/TypeScript and Python in [`sdks/`](sdks/README.md) (not yet published).

### Plans and billing (`#/billing`)

Plans per account type in Naira (yearly billing 10% off, VAT added), Paystack or Flutterwave checkout, renewals and invoices. Customers abroad can pay through Paddle in the currencies switched on for it (`docs/paddle.md`). Checks, Sentry messages and API requests are metered on the server against the plan's limits. All numbers and rules: `docs/plans-and-limits.md`.

### Languages

People choose from 14 languages at sign-up, in Settings or on the landing page, and the choice is saved on the account: English, Nigerian Pidgin, Yorùbá, Hausa, Igbo, French, Arabic (right-to-left), Swahili, isiZulu, isiXhosa, Afrikaans, Twi, Ewe and Amharic. It covers the app, check results, Sentry, notifications and emails. Untranslated text shows in English; `npm run i18n:check` prints how much each language covers. Details, and what is not translated: `docs/languages.md`.

### Super Admin (`#/admin`)

Google sign-in plus a step-up password. Covers role-based access control, users, organisation and issuer-profile review, community moderation, verifications, platform settings stored in the database, an append-only audit log, billing and support.

An admin given any other role creates their own admin email and password the first time they open Administration, and is signed in at once. They change it in the Security tab. A super admin can reset it (Admins & roles → Reset sign-in), and removing a role deletes it. A Super Admin's sign-in is only ever set with `npm run admin:credentials`.

| Role | Can view | Can do |
|---|---|---|
| Super admin | Everything | Everything |
| Admin | Everything except Admins & roles and full report contents | Review and approve organisations and upgrade requests, suspend users, update support items |
| Support admin | Overview, users, organisations, verifications, support, upgrade requests, community reports, user feedback, announcements | Update support items |
| Security admin | Overview, users, organisations, verifications, community reports, integrations, audit trail, announcements, settings | Decide community reports, open full report contents, manage integrations, suspend users |
| Billing admin | Overview, users, organisations, plans and billing, announcements, settings | Change plans, payments and refunds |

Attached files and internal notes on upgrade requests are for reviewers only, and report screenshots for moderators only. Permissions are in `src/server/rbac.ts`.

### Feedback

Give Feedback opens a questionnaire over the current screen, with questions for the person's account type. After someone has finished using 3 different features (2 or 3, a platform setting), a star rating question appears at a quiet moment. Not Now asks again after 6, 24, then 48 hours. The server works out usage from completed work, in `src/server/feedbackEngagement.ts`. Results are in Administration → User feedback.

### Email

Welcome emails after onboarding, sent through Resend and logged. The sender address is a database setting.

---

## How ChekueIT decides

These rules hold across every check:

- **Evidence over opinion.** Scores and verdicts are computed by the server from evidence. The AI explains; it never decides.
- **Absence is not safety.** A provider that is not configured never counts as clean; a "safe"-style result needs enough independent providers to agree; finding nothing is reported as "no known threats", not "safe".
- **Similarity is not proof.** Look-alikes and pattern matches are worded as evidence of imitation, never as fraud.
- **Unknown is inconclusive.** A document from an issuer ChekueIT does not know is inconclusive, never fake.
- **Say what was not checked.** Every result lists its limitations.
- **Privacy by design.** Browser Guard checks pages on the device, and sends website names only if you turn that on; community data is stripped of personal details; evidence files are private.

---

## Architecture

```
Browser / PWA / browser extension
        │ HTTPS
        ▼
Cloudflare Worker "chekueit"
  ├─ static assets (React + Vite build, SPA fallback)
  └─ /api/* (Hono)
        ├─ analysis services (src/server/*)
        │     ├─ Destination Intelligence (src/shared/destination.ts, src/server/destination/*)
        │     ├─ Gemini (src/server/intel/ai.ts, structured JSON)
        │     └─ threat intel: URLhaus, OpenPhish, Safe Browsing, VirusTotal, ChekueIT Community
        ├─ Neon Postgres (@neondatabase/serverless)
        └─ Cloudflare R2 "chekueit-evidence" (private; served only through authorised routes)
Browser ──▶ Neon Auth (Better Auth, Google sign-in) ── JWT ──▶ /api/data/*
```

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite, Tailwind CSS 4, hash router (`src/lib/router.ts`), Solar icons |
| API | Hono on Cloudflare Workers (`src/worker/*`) |
| Data | Neon Postgres |
| Sign-in | Neon Auth (Managed Better Auth, Google) |
| Files | Cloudflare R2, private bucket `chekueit-evidence` (`EVIDENCE_BUCKET`) |
| AI | Google Gemini through a shared layer that reports quota errors as "AI unavailable" |
| Payments | Paystack, Flutterwave and Paddle |
| Email | Resend |
| Rate limiting | Cloudflare rate-limit bindings (`ANALYSIS_LIMITER`, `API_LIMITER`) |

---

## Project structure

| Path | What it holds |
|---|---|
| `src/App.tsx`, `src/components/` | The web app: check pages, history, organisation portal, admin, billing, settings |
| `src/components/sentry/`, `src/assets/sentry/` | Sentry panel and mascot |
| `src/landing/` | Public landing page and phone walkthrough |
| `src/portal/` | Public developer portal, API reference and status page |
| `src/worker/` | Worker entry (`index.ts`) and route modules: data, admin, issuer, community, assistant, extension, billing, agreements |
| `src/server/` | Analysis engines and services: URL, document, QR, identity, issuer, community, assistant, intel, billing, entitlements, report signing |
| `src/shared/`, `src/types/` | Code and types shared by the app and the Worker, including the OpenAPI spec |
| `extensions/browser-guard/` | Browser extension (Chrome, Edge, Brave, Opera, Firefox) |
| `migrations/` | SQL migrations, applied in order |
| `scripts/` | Migrations, admin bootstrap, tests, demo seeding, extension build |
| `sdks/` | JavaScript/TypeScript and Python API clients |
| `public/` | Manifest, icons, service worker, offline page, security headers |
| `docs/` | Accounts, deployment, mobile compatibility, design audits |

---

## Getting started

**Prerequisites:** Node.js 20+ and npm, a Neon project (Postgres + Auth), and a Cloudflare account for deployment.

```bash
npm install
cp .env.example .env          # fill in the values (see Configuration)
npm run db:migrate            # apply the SQL migrations to DATABASE_URL
npm run dev                   # http://localhost:3000 — the Worker runs inside workerd
```

`npm run dev` uses `@cloudflare/vite-plugin`, so the API runs in the same runtime as production (rate limiters are simulated locally).

**Create the first Super Admin.** Sign in once with Google, then:

```bash
npm run admin:bootstrap -- <neon-auth-user-id> "<reason>"
npm run admin:credentials -- <user-id> <login-email>   # admin sign-in email and step-up password (ADMIN_PASSWORD env or prompt)
```

The dashboard API never grants Super Admin; the bootstrap script is the only way.

---

## Configuration

Secrets are environment variables (`.env` locally, `wrangler secret put` in production). Everything else, such as the email sender, plans and feature settings, lives in the database and is managed from Super Admin. Nothing in `.env` is bundled into the browser.

| Variable | Required | Purpose |
|---|---|---|
| `NODE_ENV` | yes | `development` locally; `wrangler.jsonc` sets `production` |
| `APP_URL` | yes | Public origin, no trailing slash |
| `DATABASE_URL` | yes | Neon pooled connection string (server only) |
| `NEON_AUTH_BASE_URL` | yes | Neon Auth URL (public; served to the browser) |
| `REPORT_SIGNING_SECRET` | yes | HMAC secret for report signatures, at least 32 characters |
| `GEMINI_API_KEY` | yes in production | Document forensics, explanations and Sentry |
| `GEMINI_API_KEY_2`, `GEMINI_API_KEY_3` | optional | Backup keys, used in order when a key runs out of quota. Each needs its own Google project |
| `RESEND_API_KEY` | optional | Account emails; without it emails are logged as skipped |
| `RESEND_WEBHOOK_SECRET` | with Resend webhooks | Signing secret of the webhook in Resend. Webhook address: `/api/webhooks/resend`. Marks bounced and blocked emails as failed |
| `URLHAUS_AUTH_KEY` | optional | URLhaus lookups (free key from abuse.ch) |
| `GOOGLE_SAFE_BROWSING_API_KEY` | optional | Google Safe Browsing adapter |
| `VIRUSTOTAL_API_KEY` | optional | VirusTotal adapter |
| `PAYSTACK_SECRET_KEY` / `PAYSTACK_TEST_SECRET_KEY` | for billing | Paystack checkout and signed webhooks |
| `FLUTTERWAVE_PUBLIC_KEY` / `FLUTTERWAVE_SECRET_KEY` | for billing | Flutterwave v4 client ID and client secret. People pay from their bank account (naira); these plans are renewed by hand |
| `FLUTTERWAVE_ENVIRONMENT` | optional | `sandbox` for Flutterwave test keys. Anything else means live |
| `FLUTTERWAVE_SECRET_HASH` | with Flutterwave | The secret hash set in Flutterwave's dashboard under Webhooks. Webhook address: `/api/webhooks/flutterwave`. Without it webhooks are refused and payments are confirmed on return or by the scheduled check |
| `PADDLE_API_KEY` / `PADDLE_CLIENT_TOKEN` | for payments abroad | Paddle API key and client-side token, both live or both sandbox. Setup: `docs/paddle.md` |
| `PADDLE_WEBHOOK_SECRET` | with Paddle | Secret of the notification destination `/api/webhooks/paddle` |

---

## Database

Migrations live in `migrations/` and are applied in name order by `npm run db:migrate`, each in its own transaction and recorded in `schema_migrations`. **Applied migration files are frozen:** every change goes in a new numbered file. New migrations are tested on a Neon branch before they reach the main database.

| Migration | Adds |
|---|---|
| `0001_init.sql` | Core schema: users, organisations and members, authoritative records, verifications, API keys, audit logs, shared reports, feedback |
| `0002`–`0005` | Super Admin foundation, RBAC tightenings, step-up password |
| `0006`–`0008` | Public API v1, job inputs, developer access |
| `0009_account_onboarding.sql` | Account types and onboarding |
| `0010_email_log.sql` | Email log |
| `0011_usage_metering.sql` | Server-side usage metering |
| `0012`–`0013` | Plans, billing, invoices; plan audiences |
| `0014_agreement_analyses.sql` | Agreement Intelligence |
| `0015_issuer_network.sql` | Issuer profiles, signing keys, organisation review states |
| `0016_community_reports.sql` | Community reports, indicators, moderation |
| `0017_assistant_conversations.sql` | Sentry conversations and messages |
| `0018_extension_devices.sql` | Browser Guard device links and tokens |
| `0019_free_plan_limits.sql` | Smaller free plans, per-minute and per-hour check limits |
| `0020_google_phone.sql` | Phone number linked to the Google account at sign-in |
| `0021_notifications.sql`, `0022_general_notifications.sql` | In-app notifications (the bell) |
| `0023_fake_document_reports.sql` | "Fake document" scam report category |
| `0024_support_requests.sql` | Support requests from the portal |
| `0025_organization_workspace.sql` | Team invites, shared checks, link batches, document history, reviewer replies |
| `0026_developer_alerts.sql` | Developer alert settings |
| `0027_public_certificate_check.sql` | Public certificate check, off by default |
| `0028_admin_attention_seen.sql` | Opened "Needs attention" items, per administrator |
| `0029_organization_applications.sql` | Applications for organisation accounts, with files, history and notes |
| `0030_experience_feedback.sql` | Star ratings, feedback answers and "Was this result helpful?" |
| `0031_feedback_engagement.sql` | When to ask for feedback: features used, reminders, answers |
| `0032_security_assessments.sql` | Wi-Fi and device checks |
| `0033_security_checklists_reminders.sql` | DNS, app privacy and Bluetooth checks; reminder to check again |
| `0034_plan_structure.sql` | New plan limits, Sentry message limits, usage months that follow the subscription |
| `0035_language_preference.sql` | The language saved on each account |
| `0054_developer_identity.sql` | Developer identity: connected GitHub and GitLab accounts, status and history |
| `0055_developer_identity_mandatory.sql` | Every Developer account must connect GitHub or GitLab, staff included |

---

## Testing

```bash
npm run lint                 # TypeScript checks for the app and the Worker
npm run lint:extension       # TypeScript checks for Browser Guard
npm test                     # every suite below except the real browsers, three at a time
npm test -- offline          # only those that need no database or keys (GitHub runs these on every push)
npm run test:verdicts        # what a verdict may claim: links, documents, PDF and shared reports
npm run test:limits          # quotas and payment events under load (uses the database in .env)
npm run test:trust           # revoked codes, API suspension, timeouts, refunds, alerts (uses the database in .env)
npm run test:sdk             # both SDKs against a local server (needs Python)
npm run test:access          # who may do what (uses the database in .env)
npm run test:webhooks        # webhook delivery (uses the database in .env)
npm run test:csp             # content security policy in a real Chrome (run npm run build first)
npm run test:html            # reading hostile web pages
npm run test:issuer          # Issuer Verification Network engine
npm run test:qr              # QR payload parsing and verdicts
npm run test:destination     # destinations, official websites, redirects, SSRF, sharing privacy
npm run test:identity        # identity and look-alike detection
npm run test:security        # Wi-Fi and device risk engine, Security centre score
npm run test:security-api    # Wi-Fi and device checks, end to end (uses the database in .env)
npm run test:community       # community reporting and indicators
npm run test:sentry          # Sentry routing and safety
npm run test:extension       # Browser Guard parity with the server
npm run test:guard           # Browser Guard access, connecting and website checks (uses the database in .env)
npm run test:extension-chrome -- guard   # Browser Guard in a real Chrome; also -- page, -- links, -- protect and -- assist (run npm run build first)
npm run test:extension-firefox           # Browser Guard in a real Firefox
npm run test:agreements      # Agreement Intelligence
npm run test:contract        # public API contract
npm run test:entitlements    # account-type feature gating
npm run test:onboarding      # onboarding
npm run test:i18n            # translation files, matching, emails, saved language
npm run test:usage           # check limits (uses the database in .env)
npm run test:plans           # keys, quotas, history and team limits per plan
npm run test:admin-access    # admin sign-in, end to end (uses the database in .env)
npm run test:notifications   # the bell, end to end (uses the database in .env)
npm run test:phone           # phone number at Google sign-in (uses the database in .env)
npm run test:billing         # plans and billing
npm run test:paddle          # Paddle payments, renewals and refunds (uses the database in .env)
npm run test:org             # organisation workspace and certificate check (uses the database in .env)
npm run test:developer       # developer dashboard details and alerts (uses the database in .env)
npm run test:developer-identity  # connecting GitHub and GitLab, with stand-ins for both (uses the database in .env)
npm run test:email           # email templates
npm run test:retention       # report retention (uses the database in .env)
npm run test:org-requests    # applying for an organisation account (uses the database in .env)
npm run test:experience      # ratings and feedback (uses the database in .env)
```

The engine tests are deterministic and need no network or AI key.

---

## Deployment

ChekueIT runs as one Cloudflare Worker that serves both the app and the API.

```bash
npx wrangler login
npx wrangler secret put DATABASE_URL          # repeat for each secret in Configuration
npm run deploy                                # vite build && wrangler deploy
```

`wrangler.jsonc` binds the R2 bucket (`EVIDENCE_BUCKET` → `chekueit-evidence`) and the rate limiters. Full notes: [docs/deployment/cloudflare.md](docs/deployment/cloudflare.md).

---

## Demo kit: a fictional issuer

"Kobokash Demo Fintech" is **fictional**. All receipts are synthetic, and no real company's branding or document standards are used. Use it on a test database only.

```bash
npx tsx scripts/issuer-demo.mts keys        # demo Ed25519 key pair (private key stays in demo/issuer-network/private/, gitignored)
npx tsx scripts/issuer-demo.mts receipts    # writes 5 sample receipts to demo/issuer-network/
npx tsx scripts/issuer-demo.mts seed --owner-email <you> --stage pending|submitted|live
npx tsx scripts/issuer-demo.mts check       # verifies the receipts' signed codes against the DB
npx tsx scripts/issuer-demo.mts unseed
```

| Receipt | What it shows |
|---|---|
| 1 | Genuine: the signature is valid |
| 2 | Genuine, in an older layout |
| 3 | Amount edited after signing: tampering detected |
| 4 | Signed with an unregistered key |
| 5 | No signed code: fails the issuer's requirement |

**Walkthrough:** register the organisation and approve it (Administration → Organisations); create a "Transaction receipt" profile with fields, two variants, a signed-QR rule and the public key, test it against receipt 1 and submit it; approve it (Administration → Issuer profiles); then upload receipts 1–5 under Check a document and compare the evidence panels, or scan receipt 1's QR under Scan a QR code.

Community demo data: `npx tsx scripts/community-demo.mts seed --confirm-host=<test db host>` adds three fictional `[DEMO]` reporters on `.invalid` emails; `unseed` removes them.

---

## Roadmap

- **Destination Intelligence:** let verified organisations list their own official pages (sign-in, payment), and follow script redirects in an isolated browser.
- **Sentry on WhatsApp.** The assistant's orchestration (`src/server/assistant/sentry.ts`) is channel-independent and the `channel` column reserves `whatsapp`; the app shows it as "Coming soon". There is no WhatsApp integration yet.
- **Browser Guard** in the Chrome, Edge, Firefox and Opera stores.
- **A larger Issuer Verification Network:** an issuer registry that does not require a ChekueIT account (discovered → under review → verified identity → connected issuer → suspended, with a source for every claim), authorised connections to issuers' own verification APIs, and one evidence engine combining registry, API, signature and AI findings. Designed, not yet built.
- Published SDK packages on npm and PyPI.

---

## Further documentation

- [docs/accounts-and-onboarding.md](docs/accounts-and-onboarding.md): account types, onboarding and feature gating
- [docs/destination-intelligence.md](docs/destination-intelligence.md): where links lead, official websites, limits
- [docs/deployment/cloudflare.md](docs/deployment/cloudflare.md): deployment and secrets
- [docs/security/](docs/security/): who may do what, what we hold and for how long, what to do in an incident
- [docs/mobile-compatibility.md](docs/mobile-compatibility.md): what works on each phone and browser
- [sdks/README.md](sdks/README.md): API clients

© Core Technologies LTD. All rights reserved.
