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
