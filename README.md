# ChekueIT: Verify Before You Trust

## Hackathon manual (Kwara AI Summit 2.0)

ChekueIT is a digital-safety and verification platform. It helps people and organisations check links, QR codes, documents, receipts and agreements before they trust them. This section explains what existed before the hackathon and what was added during it.

### Stack

- **Frontend**: React + Vite + Tailwind, using a hash router (`src/lib/router.ts`) and Solar icons.
- **API**: Hono on Cloudflare Workers (`src/worker/*`), with analysis services in `src/server/*`.
- **Data and sign-in**: Neon Postgres (`@neondatabase/serverless`) and Neon Auth (Better Auth, Google sign-in). There is no Firebase.
- **AI**: Gemini through the shared layer `src/server/intel/ai.ts`. It returns structured JSON and reports quota errors as "AI unavailable".
- **Hosting**: https://chekueit.olanrewajuillias.workers.dev. Deployment notes are in `docs/deployment/cloudflare.md`.

### Features that existed before the hackathon

| Area | What it does |
|---|---|
| **Check a link** (`#/url`) | Follows each redirect hop through an SSRF-safe path (5 hops, DNS validated per hop). It also runs structural and homograph signals and checks RDAP domain age. Threat intel comes from URLhaus, OpenPhish, Google Safe Browsing and VirusTotal. A provider that is not configured never counts as clean, and a "safe" result needs a minimum number of providers to agree. Gemini then explains the result. |
| **Scan a QR code** (`#/qr`) | Reads a code from the camera, a photo or a PDF. Each payload is classified, and any URL inside goes through the link engine. |
| **Check a document** (`#/documents`) | Checks magic bytes and file size and computes a real SHA-256 hash. The hash is looked up against records from verified issuers, and a revocation outranks a match. Gemini then does forensic OCR and field extraction. Every report is signed with an HMAC. |
| **Agreements** (`#/agreements`) | Explains terms, privacy policies and contracts in plain English. Every quoted excerpt is matched against the source text, and the score is computed by the server. |
| **History and results** | Shows past checks and the full detail of each signed report. |
| **Organisations / institutions** | An organisation goes through admin review before it can issue documents. Once approved it can register authoritative document records and run bulk link checks. |
| **Developers** | API keys, usage, a public `v1` API, a playground and an API portal. SDKs are in `sdks/`. |
| **Super Admin** (`#/admin`) | Google sign-in plus a step-up password. Covers RBAC, users, organisation review, verifications, platform settings stored in the DB, an append-only audit log, and support. |
| **Accounts** | Mandatory onboarding as personal, developer, business or institution. Features are gated per account type, and there is a guest sign-in prompt and a usage ledger. |

### Added during the hackathon

#### 1. Issuer Verification Network (flagship)

Organisations teach ChekueIT how to recognise their own documents.

- **Migration** `migrations/0015_issuer_network.sql` adds:
  - two organisation states, `under_review` and `revoked`;
  - the tables `issuer_profiles` (a draft definition plus an approved snapshot) and `issuer_signing_keys` (public keys only, EdDSA or ES256), plus supporting tables.
  - At the time of this commit it has only been applied to the hackathon Neon branch.
- **Engine** (`src/server/issuer/`):
  - It matches the claimed issuer from the OCR text, then applies only **admin-approved** profiles from **verified** organisations.
  - Rules are typed (required fields, formats, value lists, a signed-QR requirement, severity). No scripts are executed.
  - Signed QR codes (`CHKV1:<compact JWS>`) are verified with WebCrypto against the issuer's registered public key, and the signed values are compared with the printed ones.
  - Evidence ranks as follows, and the order is never inverted: issuer registry record > valid signature > pattern match. A pattern match alone is never presented as proof.
  - Result classes: Issuer Confirmed, Digital Signature Valid, Issuer Pattern Matched, Inconclusive, Suspicious Indicators, Tampering Detected, Issuer Verification Failed.
  - A document from an issuer with no profile is reported as **inconclusive, never as fraud**.
- **Organisation portal** (`#/organization` → Issuer Verification Network): create profiles, define fields, variants and rules, register public keys, test draft rules against a sample document, and submit for review. Only the owner or an analyst can do this; a viewer has read-only access.
- **Super Admin**: a new **Issuer profiles** tab. Admins approve profiles, request changes or suspend them, and can revoke an issuer. Every decision is written to the audit log.
- **QR fast path**: `POST /api/analyze/issuer-code` checks a signed issuer code instantly. It uses no AI and no network fetch, and it is not metered.
- **Reports** gain an issuer evidence panel (`src/components/issuer/IssuerEvidencePanel.tsx`) that shows what was actually verified.

#### 2. QR scanner improvements

- Uses the native `BarcodeDetector` where the browser has it, and falls back to jsQR otherwise.
- jsQR decodes a cropped, downscaled viewfinder area on a reused canvas.
- Only one decode runs at a time, and scanning pauses while the tab is hidden. Torch control is available where the device supports it.
- A repeat scan of the same code within 5 minutes reuses the saved result, and a guard stops a second request while one is in flight.
- The panel shows real timings measured on the device: camera start, time to decode, average decode time and assessment time.
- Signed issuer codes are recognised and verified before any URL analysis.
- **Payload parsing** (`src/server/qrPayload.ts`):
  - NQR / EMVCo merchant codes: merchant, city, amount in NGN, static or dynamic code, and a CRC checksum check, so an edited code is flagged.
  - Wi-Fi codes: the password is masked, and open or WEP networks are warned about.
  - Also parsed: contact cards, crypto/UPI/payto payment URIs, and tel/sms/mailto.
- **Plain-language QR verdicts**: No known threats detected, Suspicious destination, Known malicious destination, Redirect requires further inspection, Unsupported QR payload, and Unable to verify. "No known threats" is never presented as "safe".

#### 3. Lookalike / brand-impersonation detection (shared with the coming Identity Checker)

- `src/server/identity/lookalike.ts` checks hostnames against a curated list of official domains: Nigerian banks, fintechs, government agencies, universities and telcos, plus major global brands.
- It also checks against the domains of every **ChekueIT-verified organisation** (`verifiedBrands.ts`), so a site imitating a verified issuer is caught too.
- It detects:
  - homoglyphs (Cyrillic/Greek letters, digit swaps, `rn`→`m`), including punycode;
  - typosquats (Damerau–Levenshtein distance);
  - brand + lure words (`gtbank-verify`);
  - a brand name placed in the subdomain of an unrelated domain;
  - the same name on a different domain ending.
- An official domain is never flagged, and every match is worded as evidence of imitation, not proof of fraud.
- It runs automatically in every link and QR check.

#### 4. Identity & Impersonation Checker (`#/identity`, `POST /api/analyze/identity`)

- **Inputs**: a website, a sender's email (including its display name), the organisation they claim to be, and the message itself.
- **Evidence gathered**:
  - official-domain match (curated list + ChekueIT-verified organisations);
  - lookalike analysis;
  - RDAP registration age;
  - first public certificate (crt.sh certificate transparency);
  - threat feeds;
  - free-mail accounts posing as organisations;
  - display-name/domain mismatches;
  - MX records;
  - scam language (OTP/PIN requests, upfront fees, payments to personal accounts, gift cards/crypto, pressure, secrecy, paid job offers).
- **Results**: Confirmed official, Unverified, Suspicious, or Likely impersonation, with a confidence level, the evidence behind it, next steps, and what the check *cannot* establish.
  - It never claims to verify a social-media account.
  - It never calls something fraud on similarity or missing information alone.
- Metered as a link check. Deterministic: no AI.

Tests: `npm run test:identity` (46) and `npm run test:qr` (24).

#### 5. Community Scam Reporting Network (`#/community`)

- **Report**:
  - Signed-in users report links, websites, phone numbers, emails, accounts, payment accounts, messages, fake jobs and QR codes.
  - They can attach up to 3 screenshots, stored in a **private Cloudflare R2 bucket** (`EVIDENCE_BUCKET`). The server checks the real image type, and only the reporter and moderators can open them.
  - Reporters choose whether a report is private or public.
  - Limits: 10 reports a day, and one report per identifier per reporter every 30 days.
- **Grouping**: reports about the same thing are normalised into one indicator, however they were written (`0803…` = `+234803…`, `WWW.X.com/login/?utm` = `x.com/login`).
- **No report becomes intelligence on its own**:
  1. `unreviewed`.
  2. `corroborated`: 3 or more distinct reporters. Raised automatically; it only moves the indicator up the review queue.
  3. `confirmed`: a moderator confirms it after approving a report that someone else submitted.
  - Only **confirmed** indicators feed the link, QR and identity checks, as the provider "ChekueIT Community". Corroborated ones are shown but never scored, and finding nothing never counts as "safe".
- **Moderation** (Administration → Community reports, permission `threats.manage`):
  - Decisions: approve, reject, duplicate, ask for info (with a note to the reporter), escalate, withdraw an approval.
  - Moderators can confirm, reject or reopen indicators, and restrict abusive reporters without suspending their account.
  - Every decision needs a reason and goes to the audit log, and viewing evidence is logged too.
  - Moderators cannot review their own reports.
- **Public dashboard** (`GET /api/community/dashboard`, no sign-in): totals, top categories, weekly trend, confirmed indicators, and approved summaries written by moderators. Emails, phone, account and card numbers are removed automatically. No reporter identity, private report or unconfirmed identifier is ever exposed.
- **Migration** `0016_community_reports.sql`. Demo data: `npx tsx scripts/community-demo.mts seed --confirm-host=<hackathon db host>` adds three fictional `[DEMO]` reporters on `.invalid` emails; `unseed` removes them.
- **Screenshot storage is switched off in `wrangler.jsonc`** until R2 is enabled on the Cloudflare account, because a binding to a missing bucket fails the deploy. Until then, text reports work and screenshot uploads return a clear "not available" message. To turn it on: enable R2 in the Cloudflare dashboard, run `npx wrangler r2 bucket create chekueit-evidence`, then uncomment the `r2_buckets` line.

Tests: `npm run test:community` (27).

#### 6. Sentry, the ChekueIT Assistant (right-side panel)

- **Opening it**: click the Sentry bot button (bottom right) on any page. Sentry opens as a panel docked on the right on desktop, or full screen on phones. Click Sentry in the panel header, the close button or Esc to collapse it. Whether it is open is remembered.
- **What it does**: paste a link, a message, an email address or a photo of a QR code (decoded in the browser). Sentry picks the right existing check, runs it through the same services and daily quota as the check pages (each check is metered), and explains the result.
  - Link and QR content go to the link analyser, so community-confirmed scams are flagged.
  - Email addresses and websites go to the identity checker.
  - Pasted offers and messages go to the message red-flag check.
- **Evidence first**: verdicts, scores and findings shown in a card come from the check's own report, with its reference ID and a link to the full check page. The AI only plans which check to run and writes the explanation. It may target only something the user actually sent, and user text is treated as data, so prompt-injection attempts are ignored.
- **When the AI is unavailable** (no key, quota or rate limit): Sentry still runs the checks, routes requests by rules, gives built-in safety guidance (reporting, "I already clicked", fake bank alerts), and says that its explanation is a standard reply.
- **Conversations**: signed-in users' conversations are saved (`assistant_conversations` / `assistant_messages`, migration `0017`) and can be reopened or deleted from the history view. Guest chats are never stored.
- **Channels**: the orchestration (`src/server/assistant/sentry.ts`) does not depend on the web UI, and the `channel` column reserves `whatsapp`. **WhatsApp is shown as "Coming soon" only: there is no WhatsApp integration.**
- API: `POST /api/assistant/message`; `GET/DELETE /api/data/assistant/conversations[/:id]`.

Tests: `npm run test:sentry` (17).

#### 7. ChekueIT Browser Guard (Chrome MV3 extension, `extensions/browser-guard/`)

- **Automatic protection runs on your device.** The extension downloads the hashes of links and domains that ChekueIT moderators confirmed as scams (`GET /api/extension/blocklist`) and checks every page against them locally. Pages you visit are never sent to ChekueIT.
  - A confirmed scam is stopped before it loads, with a warning page. You can go back, see the full check, or open it anyway for that session.
  - A look-alike of a known brand only gets a `?` badge and an explanation, because similarity is not proof of fraud.
- **Full checks only on request.** "Check this page" in the popup, or right-click → "Check this link with ChekueIT", calls `POST /api/extension/check`. It uses the same analyser and is metered like the link-check page.
- **Same logic as the server.** Normalisation and look-alike detection are bundled from ChekueIT's own server modules, with browser shims for `node:url` and `node:crypto`. `npm run test:extension` (22) proves the hashes and punycode decoding match the server exactly.
- **Account link by device code.** The extension never sees a password.
  1. The popup shows a code, like `ABCD-EFGH`, and opens ChekueIT → **Browser Guard** (`#/extension`).
  2. The signed-in user approves the code there.
  3. The extension collects a token, once.
  - Tokens (`chkx_…`) are stored only as hashes and work only on `/api/extension/*`; data routes refuse them.
  - Users can unlink browsers on the same page. Unlinking revokes the token immediately, and linking and unlinking are audit-logged.
  - Without linking, full checks use the guest daily limit.
- **Migration** `0018_extension_devices.sql`.
- **Install (not in the Chrome Web Store)**: run `npm run build:extension`, open `chrome://extensions`, turn on Developer mode, then Load unpacked → `extensions/browser-guard/dist`. In the popup, the server selector chooses between the deployed ChekueIT and `localhost:3000`.
- **Permissions**: `storage`, `contextMenus`, `webNavigation`, `alarms`, `activeTab`, plus host access to the ChekueIT origins only. There are no content scripts, and the extension never reads page content.
- Phone browsers such as Chrome for Android do not support extensions.

#### 8. Mobile: installable app (PWA)

- **Install**: `manifest.webmanifest` with ChekueIT icons (any + maskable), standalone display, and home-screen shortcuts (Check a link, Scan a QR code, Report a scam).
- **Share target**: on Android, after installing, Share → ChekueIT from WhatsApp, SMS or email.
  - A link, including one buried inside the message text, opens **Check a link** prefilled.
  - Text without a link opens **Sentry** with the text in the message box.
  - Nothing runs until you press the button, and shared content survives signing in.
- **Service worker** (`public/sw.js`) caches **only the app shell**: the page, hashed assets, icons and an offline page. It never caches `/api/*`, non-GET requests or other origins, so check results always come live from the server. It is not registered under the Vite dev server.
- **Compatibility**: [docs/mobile-compatibility.md](docs/mobile-compatibility.md) lists what works on each phone. iOS and Firefox have no share target, and phones cannot run Browser Guard.

#### Fix: dead domains are no longer scored as SSRF blocks

A domain that does not resolve used to score +85 as "SSRF blocked". It is now a low "Website could not be reached" factor: threat feeds and RDAP still run, and the result is never shown as safe. Real private-network targets are still blocked.

#### Demo kit (fictional issuer)

"Kobokash Demo Fintech" is **fictional**. All receipts are synthetic, and no real company's branding or document standards are used.

```bash
npx tsx scripts/issuer-demo.mts keys                       # demo Ed25519 key pair (private key stays in demo/issuer-network/private/, gitignored)
npx tsx scripts/issuer-demo.mts receipts                   # writes 5 sample receipts to demo/issuer-network/
npx tsx scripts/issuer-demo.mts seed --owner-email <you> --stage pending|submitted|live   # hackathon Neon branch only
npx tsx scripts/issuer-demo.mts check                      # verifies the receipts' signed codes against the DB
npx tsx scripts/issuer-demo.mts unseed
npm run test:issuer                                        # 23 deterministic engine tests
```

The sample receipts are:

| File | What it shows |
|---|---|
| 1 | A genuine receipt: the signature is valid |
| 2 | A genuine receipt in an older layout |
| 3 | The amount was edited after signing: tampering detected |
| 4 | Signed with an unregistered key |
| 5 | No signed code: fails the issuer's requirement |

#### Demo walkthrough

1. A business user registers "Kobokash Demo Fintech", and the Super Admin approves it under Administration → Organisations.
2. The organisation creates a "Transaction receipt" profile, with fields, two layout variants, a signed-QR rule and its public key. It tests the profile against receipt 1, then submits it.
3. The Super Admin approves the profile under Administration → Issuer profiles.
4. Under Check a document, upload receipts 1 to 5 and compare the evidence panels. Then scan the QR code on receipt 1 under Scan a QR code, which verifies instantly.

### Not built yet

Sentry on WhatsApp (shown as "Coming soon" only), Browser Guard in the Chrome Web Store, and a Firefox build of the extension.

---

Further documentation: `IMPLEMENTATION_ROADMAP.md`, `docs/accounts-and-onboarding.md`, `docs/deployment/cloudflare.md`, `sdks/README.md`.
