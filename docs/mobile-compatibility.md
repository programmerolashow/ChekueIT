# ChekueIT on phones: what works where

ChekueIT is an installable web app (PWA). Browser Guard is a desktop Chrome extension.
This table says plainly what each phone setup supports. "Not supported" means the
platform does not allow it; it is not something ChekueIT can switch on.

| Feature | Chrome (Android) | Samsung Internet (Android) | Edge (Android) | Safari (iPhone/iPad, iOS 16.4+) | Firefox (Android) |
|---|---|---|---|---|---|
| Use ChekueIT in the browser | Yes | Yes | Yes | Yes | Yes |
| Install to home screen | Yes ("Install app") | Yes | Yes | Yes (Share → Add to Home Screen) | Yes ("Add to Home screen"; opens as a shortcut) |
| Share a link or text **to** ChekueIT from other apps (share target) | Yes, once installed | Yes, once installed | Yes, once installed | **No** (iOS does not support web share targets) | **No** |
| App shell opens offline (checks still need internet) | Yes | Yes | Yes | Yes | Yes |
| Camera QR scanning | Yes | Yes | Yes | Yes | Yes |
| Home-screen shortcuts (long-press icon: Check a link, Scan a QR code, Report a scam) | Yes | Yes | Yes | No | No |
| Browser Guard extension | **No** (Chrome for Android has no extensions) | No | No | No | Not tested; Firefox needs its own add-on build |
| Sentry, the ChekueIT Assistant | Yes | Yes | Yes | Yes | Yes |
| Sentry on WhatsApp | Coming soon (not built) | | | | |

## How the share target works
1. Install ChekueIT ("Install app" in Chrome's menu).
2. In WhatsApp, SMS, email or any app, long-press a message or link → **Share** → **ChekueIT**.
3. A link opens **Check a link**, filled in. Text without a link opens **Sentry** with the text in the message box.
   Nothing is checked until you press the button.

If you are signed out, ChekueIT keeps what you shared for that browser tab and uses it after you sign in.

## What the offline cache stores
Only the app shell: the page, its scripts and styles, icons and an offline page.
**Never** `/api/*`: no check results, accounts or reports are stored by the service worker.
Every check runs live on ChekueIT's servers.

## Desktop
Chrome, Edge and other Chromium browsers can install ChekueIT and load Browser Guard
(see the README). Safari and Firefox on desktop can use ChekueIT in the browser.
