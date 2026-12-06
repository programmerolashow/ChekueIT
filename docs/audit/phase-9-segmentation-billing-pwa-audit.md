# Audit: audience segmentation, billing, PWA and widgets (2026-12-06)

Read-only audit made before any code change, as the brief's Phase 1 asks.
Data counts come from the main Neon branch on 2026-12-06.

## 1. Architecture (unchanged, keep it)

- One Cloudflare Worker (Hono) serves `/api/*`. Vite + React 19 SPA is served from static assets with a hash router (`#/page`).
- Neon Postgres + Neon Auth (Better Auth, Google). The browser never touches the DB.
- The public developer portal (`/developers`, docs, API reference, status page) lives in `src/portal`.
- Live data: 2 users, 0 business accounts, 1 user with 1 active API key, 0 webhooks, 0 organisations, 7 verifications, 0 billable API requests.

## 2. Roles and account types: what exists

| Layer | Where | Values |
|---|---|---|
| Account type | `app_users.role` | `user`, `business`, `admin` (`admin` is derived from `admin_roles`) |
| Platform admin | `admin_roles` + `src/server/rbac.ts` | SUPER_ADMIN, ADMIN, SECURITY_ADMIN, SUPPORT_ADMIN, BILLING_ADMIN, with 20 permissions enforced on `/api/admin/*` |
| Organisation role | `organization_members.member_role` | `owner`, `analyst`, `viewer` |
| API plan | `api_plans` / `api_accounts` | `free` plan only. **No row means access is enabled.** |

The admin RBAC is solid and already matches the brief's admin roles, so it stays as it is.
The gap is in the non-admin layer.

## 3. Segmentation gaps (the core problem)

1. **Every signed-in user is a developer.** `/api/data/api-keys*` and `/api/data/developer/*` only check `requireUser`. `api_accounts` defaults to "enabled". Any personal user can create live API keys and webhooks.
2. **Navigation shows developer and business items to everyone.** `nav.ts` `canSee()` hides only `adminOnly` items. "Developers" (API keys, webhooks, playground) and "Organization" (hash registry, bulk queue) appear in the sidebar, the bottom bar's "More" sheet and the command palette for every account.
3. **Anyone can choose their own account type.** `PATCH /api/data/me` accepts `role: 'business'`. This is harmless today because `business` unlocks nothing on the server, but it becomes a hole once business entitlements exist.
4. **There is no entitlement layer.** Admin permissions exist. Nothing describes what a *customer* may do (features, quotas, plan status).
5. **The in-app checks are unmetered.** `/api/analyze/url` and `/api/analyze/document` use `optionalAuth`: guests are allowed and limited only by the per-IP rate limiter (35/min). No per-account quota or usage ledger exists for in-app checks. QR checks run through `/analyze/url` after the browser decodes them. Only the v1 public API is metered, through `api_requests.billable` against `api_plans` quotas.

## 4. Billing: what exists

- No payment provider integration, no subscriptions, invoices, payments or webhooks from a provider.
- The admin Overview shows "Billing is not set up". The BILLING_ADMIN role and the `billing.read`/`billing.manage` permissions exist but guard nothing yet.
- `api_plans` has quotas but no prices.
- Provider fit for a Nigerian business billing in ₦:
  - **Paystack** is the best primary option. It supports NGN, Plans, Subscriptions and saved card authorisations (`charge_authorization`) for renewals. Webhooks are signed with HMAC-SHA512 using the secret key. Refunds go through its API.
  - **Flutterwave** is a viable second option (payment plans, `verif-hash` webhooks). Add it later behind the same interface.
  - **Stripe** does not directly onboard Nigeria-registered businesses. Skip it unless the company has a supported entity. *Verify this against current terms before deciding.*
- What blocks it: billing cannot be tested end to end without the owner's Paystack **test** secret key, and prices are a business decision.

## 5. PWA: what exists

- None. There is no manifest, service worker, PNG icons (only `favicon.svg`) or install UI.
- Mobile layout: overflow was fixed in 070628a / ad6d8f2. QR scanning already uses the camera (`useQrCamera`). File upload works from phone storage.

## 6. Home-screen widget: what is actually possible

| Option | Android widget | iOS widget | Cost |
|---|---|---|---|
| PWA manifest `shortcuts` | Long-press menu on the app icon (not a widget) | No | Small, in this repo |
| PWA `share_target` | "Share to ChekueIT" for links and files (Chromium on Android) | No | Small |
| Trusted Web Activity (Bubblewrap) + native `AppWidgetProvider` | **Yes**, a real widget whose buttons open `https://…/#/url` and the other screens through verified App Links | No | Medium: an Android project, Play Console account |
| Expo / React Native app + widget modules | Yes | Yes (WidgetKit extension) | Large: second app, Apple Developer account, store review |

A PWA cannot create a native widget on either OS. The honest plan:
1. PWA shortcuts and share target now.
2. An Android widget through a TWA wrapper.
3. An iOS widget only with the native Expo app (roadmap Phase 8).

Widget deep links carry only a route such as `#/qr`. They never carry tokens. The session stays in the app's own storage.

## 7. Proposed order (one verifiable slice each, commit and push after each)

1. **Entitlements + segmentation.** Add a `capabilities` model (personal / developer / business / institution) with a server `requireEntitlement()` middleware and a `/me` response carrying entitlements. Gate developer and organisation routes and navigation (sidebar, bottom bar, palette, dashboard shortcuts, direct URLs). Self-service "Enable developer tools" in Settings, recorded in the audit log. Stop self-assigning `business`. Grandfather the 1 existing key holder.
2. **Plans + usage ledger (no money yet).** DB-configured plans with features and quotas, monthly usage per account/org, quota enforcement on `/analyze/*` and v1, a clear limit-reached message, and an admin plan editor.
3. **Paystack billing.** Provider interface, server-side initialise/verify, signed and idempotent webhooks, subscription state machine, renewals via cron, invoices and receipts, the user Billing page, and admin billing views built only from real records.
4. **PWA.** Manifest, icons, a service worker that caches only the app shell (never `/api/*`), offline page, update prompt, install button or iOS instructions, shortcuts, share target.
5. **Android widget via TWA.** Separate `android/` project. Needs a Play Console account.
6. **Expo app + iOS WidgetKit.** Separate deliverable (roadmap Phase 8).
