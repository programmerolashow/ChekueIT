# Browser Guard: how it works

The browser extension in `extensions/browser-guard`, for Chrome, Edge, Brave, Opera and Firefox. Building it and the store listing: [browser-guard-store.md](browser-guard-store.md).

## Who gets what

The server decides on every request (`src/worker/extensionRoutes.ts`). What the extension shows is only the display.

| | Every account | Full protection |
| --- | --- | --- |
| Link checks: address bar, right-click, toolbar, shortcut | Within the plan's checks | Within the plan's checks |
| Warning signs in a link, on the device | Yes | Yes |
| Confirmed scams stopped, look-alike names marked | Yes | Yes |
| Sentry and saved chats | Within the plan's messages | Within the plan's messages |
| Automatic check of each website's name | No | Yes, once turned on |
| Reading pages for warning signs, links and QR codes | No | On request, or on every page once allowed |
| Dangerous websites stopped after the automatic check | No | Yes, once turned on |
| Asking first before look-alike websites | No | Yes, once turned on |
| Warnings beside links, before they are opened | No | Yes, once allowed |
| Holding downloads that look risky | No | Yes, once allowed |
| Sentry told what was found on the page | No | When the page is shared |
| Dashboard | Counts and what is on | Days, websites, own checks, spreadsheet |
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
| `GET /page-rules` | full | `PageRules` (phrases, and the websites never read) and `DownloadRules` |
| `GET /summary` | full | `GuardSummary`: the account's checks in the last 30 days, or as far back as the plan's history goes |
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

## Reading pages

1. `src/collect.ts` runs inside the page. It takes the title, the kinds of private fields (from their names and labels, never
   their values), where those forms send, links to other websites, which rule phrases appear, and pictures that may be QR codes.
   The page's text does not leave the page.
2. `src/server/pageSignals.ts` judges that in the extension. Nothing is sent to ChekueIT. Results stay in memory until the tab
   moves on.
3. Signs that mark a page "be careful": it calls itself a known organisation and asks for private details on another address; it
   asks for a wallet recovery phrase, or a card number with a PIN; private details over an unencrypted connection; scam wording
   beside such a request; a link, form or QR code that leads to a confirmed scam.
4. A page sign never blocks a page and is always worded as a suspicion. Links that say one address and open another, or imitate a
   known name, are listed without marking the page.

The rules come from the server, for full protection only, and are kept for up to 6 hours. Without them no page is read. The code
that reads is in the extension, so this limit protects the service, not a secret.

Never read: mail and chat websites, incognito windows, paused websites and Chrome's own pages. Official websites on the brand
list are read only when the person asks.

Reading every page needs Chrome's permission for all websites. It is optional, asked for when the person turns it on, and
given back when they turn it off. Without it the person can allow one website, or click the toolbar icon on a page.

## Stopping and warning

1. When a tab starts to open an address, and again after every redirect, the extension compares it with the list of confirmed
   scams on the device. A match replaces the page with `guard.html`.
2. **Confirmed scams stay blocked.** There is no way to continue, and pausing a website, an earlier "open it anyway" or turning
   off phishing warnings changes nothing. "This is a mistake" opens ChekueIT's support page. When moderators take a decision back,
   browsers follow within about 30 minutes.
3. Websites that the automatic check finds dangerous (a threat list, or strong imitation together with other signs) are stopped
   too, but the person can continue after a second confirmation.
4. With "Ask before look-alike websites" on, a name that imitates a known one pauses first and shows the official website.
5. "Back to safety" goes to the last good page in that tab. If that page led straight back here within a minute, or has turned
   out to be dangerous, it opens an empty tab instead, so it never goes round in circles. Nobody is sent to a website they did not choose.

## Links under the pointer

`src/hover.ts` runs on web pages only with full protection, the "Link warnings" setting and Chrome's permission for all websites.
It is not loaded on mail and chat websites. When the pointer or the keyboard rests on a link to another website, it asks the
extension, which answers from what the device already has: the confirmed scams, the known names, the link's own signs, and
website checks done since Chrome opened. **No hovered link is sent to ChekueIT.** No warning means nothing is known, and nothing is drawn.

## Downloads

`src/downloads.ts` works with full protection, the "Download checks" setting and the browser's own permission for downloads.
`src/server/downloadSignals.ts` judges the file's name and origin on the device. **Files are never opened, read or sent. This is
not a virus scan**, and the question page says so.

- Never kept: anything from a confirmed scam website, or started from one.
- Held until the person decides: a program named like a document (`receipt.pdf.exe`), hidden characters in the name, file types
  people are hardly ever sent for a good reason (`.scr`, `.hta`, `.vbs`, `.lnk`…), anything from a website listed as dangerous,
  programs and archives from a website with warning signs, and programs without encryption or from a bare number address.
- An ordinary program from an ordinary website over https raises nothing.

A small file may already have arrived when it is held. "Delete the file" then removes it from the disk. Chrome's own warnings come as well.

## Sentry and the page

When a person with full protection shares the open page, the extension adds the kinds of signs it found (`page.signs`, such as
`card_pin`) and the name of the imitated organisation. The server accepts only codes and names it knows and turns them into its
own sentences, so a page cannot speak to Sentry. The page's text is never sent.

## Browsers

One code base. `src/browser.ts` holds what differs, and `scripts/build-extension.mjs` writes each browser's manifest.

| Browser | Package | Panel beside the page | Tested |
| --- | --- | --- | --- |
| Chrome 116+ | `…-<version>.zip` | Side panel | All five parts, automatically |
| Edge | `…-edge.zip` | Side panel | The same five parts, automatically |
| Firefox 140+ (computer) | `…-firefox.zip` | Firefox's sidebar | Its own test: installing, the plan, blocking, page reading, link warnings, downloads |
| Brave | Chrome's package | Side panel | **Not tested**: not installed on the build computer |
| Opera | `…-opera.zip` | Opera's sidebar, or a tab when opened from a button | **Not tested** in Opera. The tab version is tested in Chrome |

Firefox differs in three ways: address bar suggestions are plain text, "Back to safety" without a good page opens a blank page
(extensions may not open its new tab page), and a small download has often arrived before it can be held, so it is deleted
instead when the person says so. Phones are not supported.

## Security of the extension

- No internal key or password is in the package. It holds one key per browser, made after approval, that works for
  `/api/extension` only and can be ended from the website.
- Every paid feature is refused by the server without the plan. Page, link and download checks run on the device, so the server
  refuses their rules instead. Someone who changes the extension's own code could still run local checks. That costs
  ChekueIT nothing and gives no access to checks, Sentry or anyone's data.
- Web pages cannot talk to the extension. The one script it runs in pages may ask a single question (a link's warning) and
  cannot read what the extension stores through it.
- The extension's pages load no code or pictures from elsewhere, and only talk to chekueit.digital. The build refuses to package
  a development address.
- Text from websites is only ever drawn as text, and spreadsheet cells that would run as formulas are made plain.

## Known limits

- A page can begin to load before the extension stops it. Chrome's own blocking rules cannot be used, because the list holds only
  fingerprints (hashes) of addresses. The page is replaced within moments, before anyone can type in it.
- Link warnings start on pages opened after they are turned on, and do not cover links inside frames.

- Only the top page is read, not frames inside it, and wording rules know English only.
- QR codes are read from pictures the page is allowed to share. For others the panel offers "QR codes on this page". Codes drawn
  as SVG or as a background are found only that way.
- A scam page that names no known organisation and uses no known wording gets no warning. That is said on screen.

- Chrome does not let an extension change what a keyword is called, or react to the address bar without it.
- The extension is in English only.
- Browser permission questions are answered beforehand in the tests, and signing in with a real Google account is not part of them.
- Threat lists and the AI are stood in for in the tests.
