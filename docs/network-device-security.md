# Network & device security

Page: `#/security`. Phase 1, and the parts of Phases 2 to 4 that a website can do, were built on 2026-12-26.

ChekueIT is a web app. A browser cannot read the Wi-Fi name, its encryption, nearby networks, other devices, DNS settings, Bluetooth pairings or app permissions, and it cannot change settings. So ChekueIT asks the person what they see, weighs it, and says where every finding came from. It never shows a simulated scan.

## What works now

| Section | Address | What it does |
|---|---|---|
| Security centre | `#/security` | Score from finished checks, and the state of each area |
| Check Wi-Fi | `#/security/wifi` | Protection type, name comparison, copied-hotspot signs, sign-in page requests |
| Public Wi-Fi | `#/security/public-wifi` | Steps before, during and after, and what ChekueIT can and cannot do |
| Device check | `#/security/device/<exposure, dns, privacy or bluetooth>` | Four self-checks with steps for Android, iPhone, Windows and Mac. DNS also lists two services that block known harmful sites |
| History | `#/security/history` | Past checks, full reports, delete |

- **Changes:** a report is compared with the check before it of the same kind and the same network or device. An earlier warning whose question was skipped is not called gone.
- **Reminder:** off unless the person turns it on. One in-app notification a month when a check is about 28 days old. Nothing is watched in between.
- **Sentry:** answers "What should I fix first in my security checks?" from saved checks (`savedSecurityFor`). It gets warning titles, never network names. It still says it cannot see the network. Reading saved checks is free.

## How the risk is worked out

`src/server/security/assess.ts` with the questions in `src/shared/securityChecklists.ts`. Deterministic, no AI.

- Each finding has a weight from 0 to 100. Risk = 1 − the product of (1 − weight).
- 0–24 low, 25–54 moderate, 55–79 high, 80–100 critical. The weights are our judgement, not measured data.
- A missing answer is listed under "What was not checked". It never adds or removes risk.
- **Inconclusive, no score:** risk under 25 while the protection type is unknown, or a public network's name was not confirmed.
- Matching names are never proof. A low result says it is not proof of safety.
- Findings are marked "Your answer", "Compared" (names and addresses) or "Measured" (only that the request reached ChekueIT encrypted, and not over mobile data).

**Security centre score:** the average of (100 − risk) for areas checked in the last 30 days. It needs two areas. Missing, inconclusive and old checks are left out. Browser Guard is shown, not scored.

## Data and privacy

Table `security_assessments` (migrations `0032` and `0033`): one row per check with its report.

- A Wi-Fi password is never asked for. When a QR photo is used, it is read on the device and the password is dropped there.
- Only the domain of a sign-in page is kept, not the full address.
- Each person sees only their own checks. They can delete them, and the account's retention period applies.

The brief also lists trusted networks, trusted devices and preferences. No table was added for them, because nothing uses them yet and network lists are sensitive.

## API

All need a signed-in user. `/api/data/security`: `GET /overview`, `GET /assessments`, `GET /assessments/:id`, `DELETE /assessments/:id`, `POST /wifi`, `POST /device` (`kind`: `device_exposure`, `dns`, `privacy` or `bluetooth`), `PUT /reminders`.
Rate limits: 35 checks a minute per IP address and 50 saved a day per person. Checks are free, because no paid service is called.

## What needs a native app or a provider

| Feature | Android app | iPhone app | Computer app | From the web |
|---|---|---|---|---|
| Read Wi-Fi name and protection | Yes, with location permission | Current network only, with an Apple entitlement | Yes | No |
| List nearby networks (copied hotspots) | Yes, limited scans | No | Yes | No |
| Find devices on the network | Yes, own network | Limited, with permission | Yes | No |
| Read other apps' permissions | Partly; Google Play restricts listing apps | No | Partly | No |
| Paired Bluetooth devices | Yes, with permission | No | Yes | No |
| DNS filtering | Yes, through a local VPN | Yes, with a network extension | Yes | Advice only |
| VPN | Yes, plus servers | Yes, plus servers | Yes, plus servers | No |

This table is from general platform knowledge. Check the current Android, Apple and store rules before planning the app.

The apps would send the same facts to the same assessment service, with "Measured" as the source.

## Status of the phases

| Phase | Built | Not built, and why |
|---|---|---|
| 1 | Wi-Fi check, public Wi-Fi guide, device check, Security centre | |
| 2 | DNS, app privacy and Bluetooth self-checks | Device discovery: a browser cannot scan a network |
| 3 | Reminder to check again | Android app, continuous monitoring, VPN |
| 4 | Sentry advice from saved checks, changes since the last check | |

**Android app.** The build computer has the Android SDK but no Java or Gradle, so an app could not be built or tested. Order when it starts: install both, sign in with the same device-link flow as Browser Guard, read the current Wi-Fi's name and protection, list nearby networks, find devices on the person's own network, then send those facts to `POST /wifi` as "Measured".

**VPN.** Needs servers in several countries, a monthly running cost, abuse handling and a privacy policy of its own. Recommendation: do not build one now. The advice already in the app covers when a VPN helps.

## Tests

`npm run test:security` (engine, no network) and `npm run test:security-api` (end to end, uses the database in `.env`).
