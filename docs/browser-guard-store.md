# Browser Guard: building, loading and the browser stores

What the extension does, who gets what, and its API: [browser-guard.md](browser-guard.md).

Browser Guard has not been submitted to or approved by any store. This page holds everything needed to submit it.

## Build and load it

```bash
npm run build:extension                        # extensions/browser-guard/dist, and a zip for Chrome, Edge, Opera and Firefox
npm run build:extension -- --dev               # extensions/browser-guard/dist-dev, for a server on localhost:3000
```

1. Open `chrome://extensions` and turn on Developer mode.
2. Choose Load unpacked and select `extensions/browser-guard/dist`.
3. Pin ChekueIT to the toolbar, click it, then Connect ChekueIT Account.

Any ChekueIT account can connect. Full protection needs a paid plan or an administrator role, and the development build follows the same rule. To test it, give a test account a plan in Administration on the development database.

The server needs migration `0042_browser_guard_premium.sql` before this version is deployed.

## Tests

```bash
npm run test:guard                             # who has access, connecting, website checks (development database)
npm run build                                  # the website, needed by the next two
npm run test:extension-chrome -- guard         # a paid plan in a real Chrome (development database)
npm run test:extension-chrome -- page          # reading pages
npm run test:extension-chrome -- protect       # link warnings, look-alikes and blocking
npm run test:extension-chrome -- assist        # downloads, Sentry with a page, the dashboard
npm run test:extension-chrome -- links         # a free account and link checks. Run it after the other, not beside it
npm run test:extension-firefox                 # Firefox (development database)
npm run test:extension && npm run lint:extension
```

`CHROME_PATH` runs the Chrome test in another Chromium browser, such as Edge.

## New version

1. Raise `version` in `extensions/browser-guard/static/manifest.json`. The store refuses a version it already has.
2. Run the tests above, then `npm run build:extension`. The build refuses to package development addresses.
3. Upload the new zip.

## Submit it

1. Open the Chrome Web Store developer dashboard. A new developer account pays a one-time registration fee and verifies an email address.
2. Choose New item and upload `extensions/browser-guard/chekueit-browser-guard-<version>.zip`.
3. Fill in the listing, privacy and test instructions below.
4. Deploy the website first, so the privacy policy and the connect page describe this version.
5. Submit for review. Turn off automatic publishing if you want to choose the day.
6. After approval, change "not in the Chrome Web Store yet" on the Browser Guard page and "Coming later" on the landing page.

## Listing

**Name:** ChekueIT Browser Guard

**Summary:** the `description` in the manifest.

**Category:** Privacy & Security. **Language:** English.

**Description:**

> Browser Guard brings ChekueIT to Chrome. It warns you about scam websites and helps you check something before you trust it.
>
> With any ChekueIT account, within your plan's limits:
>
> • Type chekueit in the address bar, press Space and paste a link to check it before you open it
> • Right-click a link or selected text, use the toolbar button, or press a keyboard shortcut
> • See warning signs in a link at once, such as a name that imitates a well-known brand
> • Be stopped before websites that ChekueIT moderators confirmed as scams
> • Ask Sentry, ChekueIT's assistant, beside the page
>
> Paid plans add warnings beside links before you open them, page checks for fake forms, misleading links and QR codes, a second look at risky downloads (by name and origin, not a virus scan), a dashboard, automatic website checks, receipts and documents, and more checks each month.
>
> You choose what is sent. Automatic website checks are off until you turn them on. They send only the website's name, never the page or what you type, and never in incognito windows.
>
> A warning is evidence, not proof. No warning does not mean that a website is safe.

**Images:** `extensions/browser-guard/store/`: five screenshots (1280 × 800) and the small promotional tile (440 × 280). The store icon is `dist/icons/icon-128.png`.

**Website:** https://chekueit.digital/ · **Privacy policy:** https://chekueit.digital/privacy

## Privacy tab

**Single purpose:** Helps people recognise scam websites, links, QR codes and documents by checking them with their ChekueIT account.

| Permission | Reason to give |
| --- | --- |
| `storage` | Keeps the connection to the person's account, their settings, recent warnings and the list of confirmed scams. |
| `webNavigation` | Reads the address a tab is opening, including redirects, to compare it with the list of confirmed scams on the device and show a warning. |
| `contextMenus` | Adds "Verify with ChekueIT" and "Analyse with ChekueIT Sentry" to the right-click menu. |
| `scripting` | Reads the open page for warning signs when the person asks, or on every page if they allowed it. Runs only code inside the extension. |
| All websites (optional) | Asked for only when the person turns on "Read pages for warning signs" or "Link warnings". Reading happens on the device, never values that are typed, never mail or chat websites. Turning both off gives the permission back. |
| Address bar keyword and shortcuts | Not permissions. What is typed after "chekueit" is read on the device, and sent only when the person presses Enter. |
| `alarms` | Refreshes the list of confirmed scams and the plan status regularly. |
| `activeTab` | After the person clicks the extension or presses its shortcut, reads the address of that tab and, when they choose Scan QR codes, takes a picture of the visible part to read QR codes on the device. |
| `sidePanel` | Shows results and Sentry beside the page. |
| `downloads` (optional) | Asked for only when the person turns on download checks. Reads the name and origin of a new download on the device, holds or deletes it when the person says so. Never reads files. |
| `notifications` (optional) | Asked for only when the person turns on notifications about websites with warning signs. |
| `https://chekueit.digital/*` | The only server the extension talks to. |

**Remote code:** No. All code is in the package.

**Data use, to tick:**

- Personally identifiable information: the account's name and email address are shown in the extension.
- Authentication information: a key that connects this browser to the account. Never a password.
- Web history: website names, only when automatic checks are on.
- Website content: links, selected text, pictures and files the person chooses to check. Pages read for warning signs stay on the device.

A document the person chooses may contain other kinds of data, such as the financial details on a receipt. Read the dashboard's definitions and tick those kinds as well where they apply.

The three statements (no selling, no unrelated use, no use for credit decisions) are true for this version. Certify them yourself.

## Test instructions for the reviewer

The reviewer needs an account with a paid plan to see everything. Create one for the review, give it a plan in Administration, and enter its sign-in only in the dashboard's test instructions, never in this repository. Then write:

> 1. Click the ChekueIT icon and choose Connect ChekueIT Account.
> 2. Sign in with the account below and choose Connect this browser.
> 3. Choose Turn on automatic website checks, open any website and click the icon again to see the result.
> 4. Choose Verify This Website, or right-click a link and choose Verify with ChekueIT.
> 5. Type chekueit in the address bar, press Space, enter example.com and press Enter.

## Other stores

The listing, permissions table and reviewer instructions above serve every store. Replace "Chrome" in the description with the
store's browser. Submit after the website is deployed.

**Microsoft Edge Add-ons** (partner.microsoft.com, free)

1. Upload `chekueit-browser-guard-<version>-edge.zip`.
2. Privacy: yes, it handles personal information. Link https://chekueit.digital/privacy.
3. Paste the reviewer instructions into "Notes for certification".

**Firefox Add-ons** (addons.mozilla.org, free)

1. Upload `chekueit-browser-guard-<version>-firefox.zip`. Choose Firefox for computers only, not Android.
2. The code is minified, so Mozilla asks for the source: the repository without `.env` files and `node_modules`, Node 24,
   `npm ci`, then `npm run build:extension`.
3. The manifest declares what is sent, and Firefox shows it before installing:
   sign-in information (this browser's key), personal details (name and email of the account), browsing activity (names of
   websites when automatic checks are on, and addresses the person asks about), website content (links, text and files the person chooses).
4. The add-on's id, `browser-guard@chekueit.digital`, must never change after the first upload.

**Opera add-ons** (addons.opera.com, free)

1. Try the package in Opera first: it has not been tested there.
2. Upload `chekueit-browser-guard-<version>-opera.zip`.

**Brave** installs from the Chrome Web Store. Nothing to submit.

## Checklist before submitting anywhere

- [ ] `hackathon` merged into `main` and deployed. `/privacy` and the Browser Guard page show "Links and downloads".
- [ ] A new version number, and all tests above passed.
- [ ] The package loaded by hand once: connect with a real Google account, answer the permission questions, turn each setting on and off.
- [ ] New screenshots if the screens changed. The ones in `store/` were made for 1.0 and do not show link warnings, downloads or the dashboard.
- [ ] Once it is available outside the Chrome Web Store: the website texts that say "Chrome" (search `src/i18n/catalog.json`), in all languages.
- [ ] A reviewer account with a paid plan, entered only in the store's own form.
