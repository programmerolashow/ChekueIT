# Accounts, access and onboarding

## Five separate things (never collapsed into one field)

| Concept | Where | Who changes it |
|---|---|---|
| Account type: personal, developer, business, institution | `app_users.account_type` | The user, through onboarding (`POST /api/data/me/onboarding`) |
| Platform role: SUPER_ADMIN, ADMIN, SECURITY_ADMIN, SUPPORT_ADMIN, BILLING_ADMIN | `admin_roles` | Super admins only (`/api/admin/admins`), bootstrap script |
| Organisation role: owner (organisation admin), analyst, viewer | `organization_members.member_role` | Organisation owner |
| Verification status: pending, info_requested, verified, rejected, suspended | `organizations.verification_status` | Admins with `organisations.approve` (institutions also need `institutions.manage`) |
| Entitlements (features, and later plans/quotas) | computed in `src/server/entitlements.ts` | Derived from the rows above. Never written by the client. |

`app_users.role` (`user` / `business` / `admin`) is kept for older code. Onboarding sets it to `business` for business and institution accounts.

## Features and navigation

`featuresFor()` returns `verify`, `history`, plus:
- `developer`: developer tools are on (`app_users.developer_enabled`) and API access is not suspended, or the user is a platform ADMIN/SUPER_ADMIN.
- `organization`: a business account, a member of an organisation, or a platform ADMIN/SUPER_ADMIN.
- `admin`: any admin role.

The Worker enforces these with `requireFeature()` on `/api/data/api-keys*`, `/developer/*` and `/organizations*`. API keys of an account without developer tools answer `API_ACCESS_SUSPENDED`. The UI (`nav.ts canSee`) only hides what the server would refuse anyway.

Developer tools turn on with a developer onboarding, the Settings switch (audited), or an admin (`POST /api/admin/users/:id/developer`, reason required). Turning them off keeps keys and webhooks, but they stop working.

## Onboarding

- `POST /api/data/me/sync` returns `profile.onboarding = { required, completedAtIso, suggestedType, prefill }`. `required` is false for ADMIN and SUPER_ADMIN; the server decides this from `admin_roles`.
- Until onboarding is complete, every other `/api/data/*` route answers `403 onboarding_required`, except `/me/sync`, `/me/onboarding` and `/audit-logs`. The overlay can't be dismissed, the app behind it is `inert`, and a refresh shows it again until the server has saved the account.
- `POST /api/data/me/onboarding` validates with `src/server/onboarding.ts`, using the option lists in `src/shared/onboarding.ts`. It writes everything, including `onboarding_completed_at`, in one transaction. It never reads a role, verification status or plan from the request.
- Business and institution submissions create an organisation (`pending`), an owner membership, a representative row and, for institutions, an `institution_profiles` row. An organisation the user already owns is completed in place. A verified organisation's legal name, display name, official domain, website and registration number are locked. Members join by invite, matched to their verified email address. A member's checks come from the owner's organisation plan first, then from their own plan (`teamPlanFor` in `src/server/usage.ts`); API quotas are not shared.
- Suggested type for existing users comes only from trusted records: an owned organisation, or existing developer use. Never from the email address.
- Users change their type later from Settings → "Change account type", which runs the same endpoint.

## Welcome emails (Resend)

After onboarding, the Worker sends one welcome email per account type (`welcome:<user>:<type>`). It runs in the background, after the response, so it can never block setup.
- Personal: plain language, no API wording. Developer: Developers page, docs, sandbox vs live. Business and institution: pending review, what's available now, what verification unlocks.
- Configuration: `RESEND_API_KEY` (Worker secret: `npx wrangler secret put RESEND_API_KEY`, plus `.env` locally) and Administration → Settings → **Email sender** (a domain verified in Resend).
- Every attempt is recorded in `email_log` and shown in the admin user detail as Sent / Failed / Not sent, with the reason. Without a key or sender, the email is logged as "Not sent"; nothing pretends it was delivered. Failed and not-sent emails are retried the next time the same account type is saved; there's no automatic retry job yet.

## Not built yet

- Certificate and accreditation uploads: no object storage is configured. Admins can use "Request info".
- Profile picture and preferred language: not collected (no storage, and the UI is English-only).

## Tests

`npm run test:entitlements` and `npm run test:onboarding` (pure, no database). Run migrations on the `staging-admin` Neon branch before main.
