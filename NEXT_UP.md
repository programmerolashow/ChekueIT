# Next up

Suggested work that has not started. Tick an item when it ships.

## Continue here: Veryfi (paused 2026-12-25)

The code is finished, tested and pushed. **Nothing of it is live yet**, so Veryfi still cannot save the webhook
address. Details: `docs/document-intelligence.md`.

- Commit `a9f40c2`: the webhook only. Commit `51fbd9c`: second reading of receipts and invoices (off by default).
- The live site was compared with `0950d1f` and matches it, so deploying `a9f40c2` adds only the webhook.

In this order:

- [ ] **Deploy the webhook only**: build `a9f40c2` in a clean git worktree and run `wrangler deploy` there. Not from
      the main folder, which also holds the second reading.
- [ ] **Add the Worker secret** `VERYFI_CLIENT_SECRET_KEY` from `.env`, without printing it.
- [ ] **Test the live address**: opens (200), handshake, wrong signature (401), signed event, same event twice. Check
      that `npm run veryfi:secret` can read the code, then remove the test rows and the test code.
- [ ] **Save the address in Veryfi** (owner): Settings, Keys, webhook URL. Run `npm run veryfi:secret`, enter the
      code within 24 hours, then run `npm run veryfi:secret -- --clear`.
- [ ] **Turn on the second reading** (owner decides): needs `VERYFI_CLIENT_ID` and `VERYFI_API_KEY` (in `.env`,
      tested) as Worker secrets, approval to deploy `51fbd9c`, then Administration, Settings, Second reading by Veryfi.
      The account does return fraud analysis (checked with one made-up receipt on 2026-12-25).
- [ ] **Measure accuracy** with genuine and edited Nigerian receipts before claiming to detect edited receipts.
- [ ] **Trello**: cards 71 to 74 still say "needs deploying", but those features are live. They need testing on a
      phone and a desktop.

## Developer portal

Suggested on 2026-12-24 from a read of the code (the live portal was not walked through).

Already in place: test and live keys with scopes and rotation, usage charts, request log, signed webhooks
with retries, playground, docs, OpenAPI spec and status page.

Main gap: the public API offers less than the app can do.

### First: make the current API easier to adopt

- [ ] **Predictable test results** (small). Test keys run real checks, so developers cannot reliably trigger
      "high risk" or "failed" in automated tests. Add reserved test inputs, clearly marked as simulated.
      _Needs a decision:_ the docs currently promise "no canned or simulated test responses". Only the
      reserved inputs would be simulated.
- [ ] **Publish the SDKs to npm and PyPI** (small). The JavaScript and Python clients exist in `sdks/`, but
      developers must copy the source. _Needs:_ npm and PyPI accounts.
- [x] **API quota alerts at 80% and 100%** (small). Warn developers before a live integration stops. First
      check what the existing usage notifications cover.

### Second: give people more reason to pay

- [ ] **Message/SMS scam check API** (medium). Listed as "Planned" in the portal. Likely buyers: fintechs,
      telcos and chat apps.
- [ ] **Identity/impersonation and agreement check APIs** (medium). Both checks run in the app but have no
      public endpoint. Mostly wrapping existing code.

### Then

- [ ] **Better request debugging** (small to medium). Search, filters and details are done; CSV export is not. Add
      search, filters, a detail view and CSV export, without storing sensitive request bodies.
- [ ] **Bulk URL checks** (medium). For platforms that screen many links at once.
- [ ] **Team access to keys and webhooks** (large). Wait until a company asks for it.

### Not now

More SDK languages, OAuth apps, a developer forum and GraphQL. They add upkeep before there is demand.

## Organization portal (business and institution accounts)

Suggested on 2026-12-24 from a read of the code (the live pages were not walked through).

Business and institution accounts share one Organization page: profile and review status, issued-document
records, issuer profiles with signing keys and activity, and a bulk check of up to 10 links.

### Fix first

- [x] **Team members cannot use the portal.** Owner, analyst and viewer roles exist, but nobody can be invited,
      and `GET /organizations` returns only organizations the caller owns.
- [x] **Viewers could register official documents.** `POST /organizations/:orgId/records` checks membership, not
      role. Must be fixed before invites ship.
- [x] **Older records become unreachable.** The page shows only the caller's own latest 100 records, with no
      search or paging, so an older one cannot be found and revoked.
- [x] **Revoking a record is too easy.** One click, no confirmation or reason, and a failure shows no error.

### First: make it usable for a real school or company

- [x] **Team invites and roles** (medium, both). Include member removal and an organization activity log.
      _Needs a decision:_ plans belong to a person, not an organization. Should members share the owner's
      monthly checks (recommended) or use their own?
- [x] **Records manager** (small to medium, institution). Search, filters, export, and revocation with a reason.

### Second

- [x] **Bulk record upload** (medium, institution). Many files or a CSV. Records are added one at a time today.

### Third

- [x] **Separate home pages** (medium, both). Issuing for institutions, checking for businesses. Move "Register
      New Organization" off the main view.

### Then

- [ ] **Domain ownership proof** (small to medium, both). A DNS record check, to speed up manual reviews.
- [x] **Ready-made QR codes for certificates** (medium to large, institution). Issuers can register signing keys,
      but the portal has no tool to create the codes.
- [ ] **Bulk document checks** (medium to large, business). For HR and customer onboarding.
- [ ] **Shared case queue** (large, business). Assign, comment on, and approve or reject checked documents.
      Depends on team invites.

## Missing pages

Added on 2026-12-24 from the routes, tabs and public pages in the code. "Must" and "Should" are approved to build.

Build order: section addresses + Terms/Privacy + Support, then organization home/settings/team, then issued
documents, then developer pages, then public issuer and certificate pages.

### Shared

- [x] **Must: a web address for each section.** Dashboard tabs cannot be linked to, and a refresh resets them.
- [x] **Must: Terms and Privacy pages.** Drafts need a lawyer's review (including Nigeria's NDPA).

### Developer portal

- [x] **Must: Pricing and limits.** Compare developer plans without signing in.
- [x] **Must: Support.** Contact route that takes a request ID.
- [x] **Should: Request details.** Error, timing and linked check for one request.
- [x] **Should: Verifications.** Browse API check results, not just request logs.
- [x] **Should: Webhook details.** Settings, payloads and delivery history for one endpoint.
- [x] **Should: Alerts.** Choose quota and webhook-failure warnings.
- [ ] Later: Apps/projects. Group keys by product.

### Organization portal (business)

- [x] **Must: Organization home.** Status, recent activity, next steps.
- [x] **Must: Team.** Invite, remove and set roles.
- [x] **Must: Organization settings.** Edit details and reply to a reviewer.
- [x] **Should: Shared checks.** The whole team's results.
- [x] **Should: Activity log.** Who did what in the organization.
- [x] **Should: Bulk jobs.** Upload, progress, past batches, export.
- [ ] Later: Case queue. Assign and approve checks.

### Institution portal

- [x] **Must: Issued documents.** Full list with search, filters and export.
- [x] **Must: Document details.** One record, its history, and revocation with a reason.
- [x] **Must: Bulk import.** CSV or many files, with an error report.
- [x] **Should: Public issuer page.** Confirms an institution is verified.
- [x] **Should: Public certificate check.** By reference or QR code, showing minimal personal data.
- [x] **Should: QR code creator.** Signed codes for certificates.
