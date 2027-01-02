# Developer identity: GitHub and GitLab

Every Developer account needs a verified developer identity: a GitHub or GitLab account that the person proves is theirs by signing in to it. One of the two is enough.

Neon Auth (Google) stays the only way to sign in to ChekueIT. Connecting GitHub or GitLab never signs anyone in, creates an account or merges accounts, also not when the email addresses match.

## Who needs it

The database function `developer_identity_ok(user_id)` is the one rule. It is true for:

- an account with status `verified`
- a business or institution account (an administrator approved it)
- a platform SUPER_ADMIN or ADMIN whose own account is not of the type Developer

For an account of the type Developer there is no exception, staff included (since migration `0055`).

| Account | Without GitHub or GitLab |
|---|---|
| Developer | A screen that cannot be closed covers the app, with GitHub, GitLab and Sign out. Staff can still go to Administration |
| Personal with developer tools on | The app works. Developers shows only the Identity section |
| Personal, business, institution | Nothing changes |

On the server, `requireDeveloper` in `src/worker/dataRoutes.ts` guards every developer route, reading included: session, finished onboarding, developer access and verified identity, all from the database on each request. It answers `403 developer_identity_required`. Requests with an existing API key answer `403 DEVELOPER_NOT_VERIFIED`. Keys, webhooks, usage, plan and settings are kept and work again after verification. The public documentation at `/developers` stays open to everyone.

## The flow

1. The person chooses Developer in onboarding (or later in Settings), sees the screen for existing developers, or opens Developers → Identity.
2. `POST /api/data/developer/identity/connect` makes a random state and a PKCE verifier, sets a cookie and returns the address of the provider.
3. The person signs in at GitHub or GitLab and agrees.
4. The provider sends the browser to `/api/developer/oauth/<provider>/callback`.
5. The Worker uses up the state, exchanges the code, reads the public profile once, revokes the token and saves the identity.
6. The browser goes to `/#/integrations/identity/<result>`, and the app continues where the person was: the onboarding questions, or the page they had opened. After a cancelled or failed attempt they see why, with the buttons again.

`POST /api/data/me/onboarding` refuses the type Developer until the identity is verified, so the questions cannot be sent first. Where to go back to is kept in the browser tab (`src/lib/identityReturn.ts`). It only chooses the screen; access always comes from the server.

| Status | Meaning |
|---|---|
| `not_started` | Never tried. No row in the database |
| `pending` | The provider's page is open. After 10 minutes it is shown as `failed` |
| `verified` | At least one account is connected |
| `failed` | The last attempt did not finish |
| `disconnected` | The person disconnected their last account |
| `requires_reverification` | An administrator asked for it again |

Starting a new attempt never takes `verified` away.

Developers who are not verified, including those who signed up before this existed, see `src/components/onboarding/DeveloperIdentityOverlay.tsx` when they open ChekueIT. It also comes back as soon as the last account is disconnected or an administrator asks for verification again. While neither provider is set up it still blocks, and says that connecting is not available.

"Get started" on the Developers page puts this step first. It is ticked only when an account is really connected, also for administrators and organisations that may use the API without one.

## Code and routes

| Part | Where |
|---|---|
| Rules and provider calls | `src/server/developerIdentity.ts` |
| Routes | `src/worker/developerIdentityRoutes.ts` |
| Page | `src/components/developer/IdentityTab.tsx` |
| Buttons in onboarding and on the blocking screen | `src/components/developer/ConnectStep.tsx` |
| Tables and rule | `migrations/0054_developer_identity.sql`, `migrations/0055_developer_identity_mandatory.sql` |

| Route | Who | Does |
|---|---|---|
| `GET /api/data/developer/identity` | Signed in | Status and connected accounts |
| `POST /api/data/developer/identity/connect` | Signed in | `{ "provider": "github" }` → address to open |
| `POST /api/data/developer/identity/disconnect` | Signed in | `{ "provider": "github", "confirm": true }` |
| `GET /api/developer/oauth/:provider/callback` | The provider's redirect | Finishes the attempt |
| `POST /api/admin/users/:id/developer-identity` | Administrators who may suspend users | Asks for verification again, with a reason |

## Set up GitHub

1. On GitHub: Settings → Developer settings → OAuth Apps → New OAuth App. Use an account or organisation that the company controls.
2. Homepage URL: `https://chekueit.digital`
3. Authorization callback URL: `https://chekueit.digital/api/developer/oauth/github/callback`
4. Leave Device Flow off. Register, then generate a client secret.

No scope is requested, so GitHub gives the public profile only.

## Set up GitLab

1. On gitlab.com: avatar → Edit profile → Access → Applications → Add new application.
2. Redirect URI: `https://chekueit.digital/api/developer/oauth/gitlab/callback`
3. Keep Confidential on. Choose only the scope `read_user`.
4. Save, then copy the application ID and secret.

## Settings

All of these belong to the server. Never give them a `VITE_` name: those end up in the browser.

| Name | Needed | Value |
|---|---|---|
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | For GitHub | From the GitHub app |
| `GITLAB_CLIENT_ID`, `GITLAB_CLIENT_SECRET` | For GitLab | From the GitLab application |
| `GITHUB_CALLBACK_URL`, `GITLAB_CALLBACK_URL` | No | Only when the address differs from the one above |
| `GITLAB_BASE_URL` | No | Your own GitLab, `https` only. Default `https://gitlab.com` |

`REPORT_SIGNING_SECRET`, which already exists, encrypts the PKCE verifier. A provider without both values is shown as not available yet.

For a local server, register separate apps with `http://localhost:3000/api/developer/oauth/<provider>/callback`. Do not add a local address to the live apps.

## Going live, in this order

1. Register both apps.
2. Save the four secrets:

   ```bash
   npx wrangler secret put GITHUB_CLIENT_ID
   npx wrangler secret put GITHUB_CLIENT_SECRET
   npx wrangler secret put GITLAB_CLIENT_ID
   npx wrangler secret put GITLAB_CLIENT_SECRET
   ```

3. Run migrations `0054` and `0055` on the live database, before the code is deployed.
4. Deploy. If the code is live without the secrets, developers cannot verify and cannot pass the blocking screen.
5. Connect and disconnect one real GitHub and one real GitLab account.

## Security

- Authorization code flow with PKCE (S256). The state is random, stored as a hash, lasts 10 minutes, works once, and belongs to one user, one provider and one browser (an HttpOnly, SameSite=Lax cookie).
- An account is recognised by the provider's own number and host. One provider account belongs to one ChekueIT account; the database enforces it.
- The access token is never stored, logged or sent to the browser, and is revoked after the one read. That is why there is no token encryption key.
- Logs hold status codes and the provider's short error name only.
- At most 10 attempts an hour for one person, besides the normal request limits.
- Signing out of ChekueIT during an attempt ends it.
- After the callback, the browser is only sent to fixed addresses in the app.
- Every start, connection, failure and disconnection is in `developer_verification_events`. Administrator actions are in the administrator log too.
- Identity and history are part of the data copy and are deleted with the account.

Verification is a check at one moment. ChekueIT keeps no access, so it does not notice when the GitHub or GitLab account is closed later. An administrator can ask for verification again.

## Tests

`npm run test:developer-identity` uses stand-ins for GitHub and GitLab and the database in `.env`. `npm run build && npm run test:developer-chrome` walks through sign-up, the blocking screen, changing the account type and disconnecting in a real Chrome. They need no real credentials, so they do not prove that the live apps are registered correctly: step 5 above does.
