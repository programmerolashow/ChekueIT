# Next up

Suggested work that has not started. Tick an item when it ships.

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
- [ ] **API quota alerts at 80% and 100%** (small). Warn developers before a live integration stops. First
      check what the existing usage notifications cover.

### Second: give people more reason to pay

- [ ] **Message/SMS scam check API** (medium). Listed as "Planned" in the portal. Likely buyers: fintechs,
      telcos and chat apps.
- [ ] **Identity/impersonation and agreement check APIs** (medium). Both checks run in the app but have no
      public endpoint. Mostly wrapping existing code.

### Then

- [ ] **Better request debugging** (small to medium). The log shows only the 50 most recent requests. Add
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

- [ ] **Team members cannot use the portal.** Owner, analyst and viewer roles exist, but nobody can be invited,
      and `GET /organizations` returns only organizations the caller owns.
- [ ] **Viewers could register official documents.** `POST /organizations/:orgId/records` checks membership, not
      role. Must be fixed before invites ship.
- [ ] **Older records become unreachable.** The page shows only the caller's own latest 100 records, with no
      search or paging, so an older one cannot be found and revoked.
- [ ] **Revoking a record is too easy.** One click, no confirmation or reason, and a failure shows no error.

### First: make it usable for a real school or company

- [ ] **Team invites and roles** (medium, both). Include member removal and an organization activity log.
      _Needs a decision:_ plans belong to a person, not an organization. Should members share the owner's
      monthly checks (recommended) or use their own?
- [ ] **Records manager** (small to medium, institution). Search, filters, export, and revocation with a reason.

### Second

- [ ] **Bulk record upload** (medium, institution). Many files or a CSV. Records are added one at a time today.

### Third

- [ ] **Separate home pages** (medium, both). Issuing for institutions, checking for businesses. Move "Register
      New Organization" off the main view.

### Then

- [ ] **Domain ownership proof** (small to medium, both). A DNS record check, to speed up manual reviews.
- [ ] **Ready-made QR codes for certificates** (medium to large, institution). Issuers can register signing keys,
      but the portal has no tool to create the codes.
- [ ] **Bulk document checks** (medium to large, business). For HR and customer onboarding.
- [ ] **Shared case queue** (large, business). Assign, comment on, and approve or reject checked documents.
      Depends on team invites.
