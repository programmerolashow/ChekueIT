# Accounts, access and onboarding

## Five separate things (never collapsed into one field)

| Concept | Where | Who changes it |
|---|---|---|
| Account type: personal, developer, business, institution | `app_users.account_type` | Personal and developer: the user, through onboarding (`POST /api/data/me/onboarding`). Business and institution: only an administrator, by approving an application |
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

Developer tools turn on with a developer onboarding, the Settings switch (audited), or an admin (`POST /api/admin/users/:id/developer`, reason required). Turning them off keeps keys and webhooks, but they stop working. To stop only the API for one account, an administrator who may suspend users uses "Suspend API access" on the user (`POST /api/admin/users/:id/api-access`, reason required, audited, the user is told); the user cannot switch it back on.

Every Developer account must also connect a GitHub or GitLab account. Until then the app stays behind a screen that cannot be closed, and the Worker refuses every developer route. Approved organisations, and platform ADMIN/SUPER_ADMIN with another account type, do not need it. See `docs/developer-identity.md`.

## Onboarding

- `POST /api/data/me/sync` returns `profile.onboarding = { required, completedAtIso, suggestedType, prefill }`. `required` is false for ADMIN and SUPER_ADMIN; the server decides this from `admin_roles`.
- Until onboarding is complete, every other `/api/data/*` route answers `403 onboarding_required`, except `/me/sync`, `/me/onboarding`, `/audit-logs` and the three `/developer/identity` routes. The overlay can't be dismissed, the app behind it is `inert`, and a refresh shows it again until the server has saved the account.
- `POST /api/data/me/onboarding` validates with `src/server/onboarding.ts`, using the option lists in `src/shared/onboarding.ts`. It writes everything, including `onboarding_completed_at`, in one transaction. It never reads a role, verification status or plan from the request.
- Developer has one step more, between the account type and the questions: connect GitHub or GitLab. The endpoint refuses the type Developer (`403 developer_identity_required`) until that is done.
- Business and institution submissions are refused (`403 approval_required`) unless the account already holds that type (`heldOrgTypes` in `src/server/orgApplications.ts`): it owns such an organisation and is a business account, or the organisation is verified. Those edits complete the existing organisation in place. At sign-up, someone who picks Business or Institution gets a personal account and goes straight to the application. A verified organisation's legal name, display name, official domain, website and registration number are locked. Members join by invite, matched to their verified email address. A member's checks come from the owner's organisation plan first, then from their own plan (`teamPlanFor` in `src/server/usage.ts`); API quotas are not shared.
- Suggested type for existing users comes only from trusted records: an owned organisation, or existing developer use. Never from the email address.
- Users change their type later from Settings → "Change account type", which runs the same endpoint.

## Applying for an organisation account

Nobody becomes a business or institution by themselves. Applicants use Settings → "Apply for Organization Account" (`#/settings/organization`); administrators use Administration → "Organization Upgrade Requests".

- Tables (`0029`): `organization_applications`, `..._documents`, `..._events` (status history), `..._notes` (internal, never returned outside `/api/admin`). One open application per person, enforced by a unique index.
- Statuses: `draft` → `pending_review` → `under_review` → `approved` or `rejected`; `more_info_required` goes back to the applicant, who edits and submits again; `withdrawn` ends it.
- Applicant routes: `GET /api/data/organization-application`, `PUT /draft`, `POST /submit`, `POST /withdraw`, `POST|GET|DELETE /documents`. At most 5 submissions a day and 6 files of 5 MB. A registration number is optional when a document is attached.
- Reviewer routes: `/api/admin/organization-requests` (list, detail, `/documents/:id`, `/notes`, `/decision`). All need `organisations.review` (Super admin and Admin). Approval also needs `organisations.approve`, and `institutions.manage` for institutions. Nobody reviews their own application. Decisions, notes and file downloads are in the admin audit trail.
- Files are in the private R2 bucket under `applications/`, checked by content, and always download instead of opening in the page.
- Approval is one transaction: it creates the organisation (or reuses one of the same name the applicant owns), makes them its owner and changes the account type. Sign-in, history and personal tools stay, so one account has both the personal pages and the organisation workspace. Verification stays separate unless the reviewer ticks "Also mark the organisation as verified".
- A decision names the `version` the reviewer read; if the application changed, it is refused.
- The applicant gets a notification and an email when it is received, under review, needs information, approved or rejected.
- Setting `org_application_wait_days` (0–90, default 0): how long to wait after a rejection.
- `POST /api/data/organizations` (add another organisation) is only for approved business accounts, not for invited team members.

## Welcome emails (Resend)

After onboarding, the Worker sends one welcome email per account type (`welcome:<user>:<type>`). It runs in the background, after the response, so it can never block setup.
- Personal: plain language, no API wording. Developer: Developers page, docs, sandbox vs live. Business and institution: pending review, what's available now, what verification unlocks.
- Configuration: `RESEND_API_KEY` (Worker secret: `npx wrangler secret put RESEND_API_KEY`, plus `.env` locally) and Administration → Settings → **Email sender** (a domain verified in Resend).
- Every attempt is recorded in `email_log` and shown in the admin user detail as Sent / Failed / Not sent, with the reason. Without a key or sender, the email is logged as "Not sent"; nothing pretends it was delivered. Failed and not-sent emails are retried the next time the same account type is saved; there's no automatic retry job yet.

## Not built yet

- Files of rejected or withdrawn applications are not deleted automatically.
- Profile picture and preferred language: not collected (no storage, and the UI is English-only).

## Tests

`npm run test:entitlements` and `npm run test:onboarding` (pure, no database). Run migrations on the `staging-admin` Neon branch before main.
