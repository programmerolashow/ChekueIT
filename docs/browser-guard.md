# Browser Guard: how it works

The Chrome extension in `extensions/browser-guard`. Building it and the store listing: [browser-guard-store.md](browser-guard-store.md).

## Who gets what

The server decides on every request (`src/worker/extensionRoutes.ts`). What the extension shows is only the display.

| | Every account | Full protection |
| --- | --- | --- |
| Link checks: address bar, right-click, toolbar, shortcut | Within the plan's checks | Within the plan's checks |
| Warning signs in a link, on the device | Yes | Yes |
| Confirmed scams stopped, look-alike names marked | Yes | Yes |
| Sentry and saved chats | Within the plan's messages | Within the plan's messages |
| Automatic check of each website's name | No | Yes, once turned on |
| QR codes, receipts and documents | No | Yes |

Full protection comes with a plan where `api_plans.browser_guard` is on (never a free one: the database refuses it), an
organisation's plan, or any administrator role. The limits are the same counters as on the website
(`app_monthly_checks`, `checks_per_minute`, `checks_per_hour`, `sentry_monthly_messages`), so the extension never adds to them.

When a subscription ends, is suspended or its grace period runs out, the next request that needs full protection is refused
(403 `subscription_required`, with the reason) and the extension goes back to the basics. Paying again brings it back without
connecting again. Without an answer from the server for 24 hours, protection stops until the account can be confirmed.

## Connecting

The extension never sees a password. It shows a code, the signed-in person approves it on chekueit.digital (Neon Auth), and only
the browser where that happened can collect its key. The key works for `/api/extension` only. Up to 5 browsers, and one unused
for 90 days has to be connected again.

## API

| Call | Level | Answer |
| --- | --- | --- |
| `POST /link/start`, `/link/poll` | none | The code, then the key once approved |
| `GET /me` | basic | `GuardAccount`: account, access and what is left |
| `DELETE /session` | basic | Disconnects this browser |
| `GET /blocklist` | basic | Hashes of confirmed scams, and the brand list |
| `POST /check {url}` | basic | `UrlAnalysisReport`, signed. With `source: "qr"`: full |
| `GET`, `POST /history` | basic | Latest checks; saves a signed report |
| `POST /sentry/message`, `/sentry/conversations` | basic | Sentry |
| `POST /scan {host}` | full | `SiteScan`: the automatic check of a website's name |
| `POST /document`, `/issuer-code` | full | The website's own document and issuer checks |

All under `/api/extension`, with `Authorization: Bearer chkx_…`. Shapes are in `src/shared/browserGuard.ts` and `src/types/security.ts`.
Reading requests are tried twice. Checks are tried once, because a second try could use up a second check.

## Link checks

1. `src/server/linkSignals.ts` reads the link on the device: imitation of a known name, letters from another alphabet, a hidden
   host before "@", numbers instead of a name, shorteners, onward addresses, private details and more. The same rules are
   scored by the server's link check. Finding nothing is never shown as good news.
2. The full check follows redirects and asks Google Safe Browsing, URLhaus, OpenPhish, VirusTotal, domain registration records
   and the community reports, all on the server.
3. The result opens on `check.html`. The link reaches that page through the extension's memory, not its address, so a website
   cannot start a check. Reloading the page does not use another one. The last 15 stay in memory until Chrome closes.

In the address bar, Chrome gives the extension only what follows the word "chekueit". Ordinary typing and searches never reach it.

## Known limits

- Chrome does not let an extension change what a keyword is called, or react to the address bar without it.
- "Dangerous" pages can still be opened after a second confirmation. Phase 3 changes this for confirmed scams.
- The extension is in English only, and has been tested in Chrome only. Other browsers are Phase 5.
