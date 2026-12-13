# Phase 10 assessment: eight intelligence, protection and community features

Brief of 2026-12-13. Written before any code for these features. Each feature ships as its own
verified commit (per the owner's rule: commit and push before starting the next one).

## Corrections to the brief (actual stack)

| Brief says | Actual implementation | Consequence |
|---|---|---|
| Firebase Auth + Firestore | Neon Auth (Managed Better Auth) + Neon Postgres since 2026-12-04 | New data = SQL migrations (`npm run db:migrate`) + ownership checks in Worker routes. No Firestore rules. |
| Lucide icons | Solar icons via `src/components/ui/icons.tsx` (org design rule: Bold active, Outline inactive) | New icons are added to the Solar adapter. |
| — | No object storage is configured (already noted in the roadmap) | Evidence and screenshots: see "Files" below. |

## Reusable pieces already in the codebase

- **AI:** `geminiClient.ts`; Gemini is multimodal (images, audio, video, PDFs), so screenshot OCR and conversation reading need no new provider. Gemini also offers Google Search grounding (`tools: [{ googleSearch: {} }]`) with cited sources, which is the only realistic way to "find the official website/accounts" without a curated database.
- **Agreement Intelligence engine** (`src/server/agreements/`): sanitising, paragraph labelling, chunking, excerpt verification against the source (`locateExcerpt`), injection detection, saturating score. Phase 10 generalises it into a shared `src/server/intel/` layer (JSON-schema AI calls with timeout + retry, evidence verification, scoring) instead of eight copies.
- **URL intelligence:** `analyzeUrl` (SSRF-guarded redirect chain, TLS, RDAP domain age, Safe Browsing / VirusTotal / URLhaus) — reused for links found in conversations, job posts and profiles.
- **Documents:** client PDF/DOCX/TXT extraction (`agreementExtract.ts`), image/PDF forensic pipeline (`documentAnalyzer.ts`).
- **Accounts:** `requireUser`, `requireFeature`, onboarding gate, suspension; admin RBAC (`rbac.ts`) with `threats.manage` already defined; append-only `admin_audit_logs`; usage metering (`usage.ts`) with plan and guest limits; rate limiters.
- **UI:** primitives (Card, Sheet, SegmentedControl, Notice, Badge, Dropzone, AnalysisProgress), shell with nav groups, mobile sheets, command palette.

## Shared architecture for Phase 10

- `src/server/intel/ai.ts` — `generateJson(prompt, schema, opts)` with timeout, one retry, untrusted-input delimiting.
- `src/server/intel/evidence.ts` — excerpt verification (moved from agreements/text.ts, re-exported).
- `src/server/intel/similarity.ts` — Levenshtein / Damerau, homoglyph + confusable skeletons, handle normalisation, registrable-domain comparison.
- One generic table `intel_analyses (id, owner_id, kind, title, risk_score, classification, report jsonb, created_at)` for conversation, recruitment, identity and media reports (owner-only, same pattern as `agreement_analyses`). Breach checks store **no identifier** (only a keyed hash and counts).
- Cross-feature findings carry `source` (`ai`, `url_intel`, `community`, `breach_provider`, `search_grounding`), timestamp and confidence; community allegations are never promoted to verified facts.

## External dependencies (owner action)

| Feature | Provider | Status | Needed |
|---|---|---|---|
| 4 Breach checker | Have I Been Pwned v3 `breachedaccount` API | Paid key required (`hibp-api-key` header; Pwned 1 tier ≈ US$4.50/month, 10 RPM). Workers-compatible (HTTPS). | `HIBP_API_KEY` secret. Without it the feature shows "not configured" and never fabricates results. HIBP has no phone-number API: phone checks are not offered. |
| 5 Deepfake / media | Specialised detectors (e.g. Hive AI-generated media detection, Sightengine GenAI, Reality Defender, Resemble Detect for audio) | All paid, sales or self-serve; none configured | Owner chooses a provider and supplies a key. Without one: metadata/provenance checks + Gemini *observations*, labelled as not a detector, classification capped at "Inconclusive" unless a detector agrees. |
| 2, 3 Official-source lookup | Gemini Google Search grounding | Uses the existing `GEMINI_API_KEY`; billed per grounded request beyond the free allowance | Owner OK on the cost. Results show their cited sources; uncited claims are dropped. |
| 8 Evidence uploads | Storage | None configured | Phase 1 stores evidence images (≤ 2 MB each, ≤ 3 per report) in Postgres `bytea`, served only through authorised routes. Move to object storage (Neon Object Storage or R2) when volume grows. |

## Known technical limits

- Workers have no native OCR or ffmpeg: screenshot text comes from Gemini; video frames/audio are not extracted server-side (Gemini accepts video and audio directly up to its inline size limit, ~20 MB per request).
- Profile images cannot be fetched from Instagram/Facebook/TikTok without scraping authenticated content: identity checks use what the user submits (URL, handle, screenshot, contact details) and public web search.
- Image similarity is limited to images the user provides (perceptual hash in the browser); there is no logo database.

## Order and slices (each = one commit)

1. Shared `intel` layer + `intel_analyses` table + Scam Conversation Analyzer (paste, screenshots, chat exports, timeline, "What should you do next?").
2. Recruitment verification.
3. Identity & impersonation detection.
4. Breach checker (needs `HIBP_API_KEY` to go live).
5. Personal Digital Safety Score (self-assessment + measured signals; unassessed ≠ insecure).
6. Media authenticity (needs a detector key for real detection).
7. Scam Awareness Centre (DB-managed content, quizzes, progress, admin CMS).
8. Community Threat Intelligence (reports, moderation workflow, correlation, advisories, alerts).
