# Developer identity: GitHub and GitLab

Creating and using API keys and webhooks needs a verified developer identity: a GitHub or GitLab account that the person proves is theirs by signing in to it. One of the two is enough.

Neon Auth (Google) stays the only way to sign in to ChekueIT. Connecting GitHub or GitLab never signs anyone in, creates an account or merges accounts, also not when the email addresses match.

## Who needs it

The database function `developer_identity_ok(user_id)` is the one rule. It is true for:

- an account with status `verified`
- a business or institution account (an administrator approved it)
- a platform SUPER_ADMIN or ADMIN

Everyone else who uses developer tools needs it, including a personal account that turned them on. Checking links, messages and documents in the app, and Browser Guard, do not.

Without it, creating or changing keys and webhooks is refused, and requests with an existing key answer `403 DEVELOPER_NOT_VERIFIED`. Keys and webhooks are kept and work again after verification.

## The flow

1. The person chooses Developer in onboarding, or opens Developers → Identity. "Do this later" leads to the dashboard, without keys.
2. `POST /api/data/developer/identity/connect` makes a random state and a PKCE verifier, sets a cookie and returns the address of the provider.
3. The person signs in at GitHub or GitLab and agrees.
4. The provider sends the browser to `/api/developer/oauth/<provider>/callback`.
5. The Worker uses up the state, exchanges the code, reads the public profile once, revokes the token and saves the identity.
6. The browser goes to `/#/integrations/identity/<result>`.

| Status | Meaning |
|---|---|
| `not_started` | Never tried. No row in the database |
| `pending` | The provider's page is open. After 10 minutes it is shown as `failed` |
| `verified` | At least one account is connected |
| `failed` | The last attempt did not finish |
| `disconnected` | The person disconnected their last account |
| `requires_reverification` | An administrator asked for it again |

Starting a new attempt never takes `verified` away.

Developers who are not verified, including those who signed up before this existed, are asked when they open ChekueIT (`src/components/onboarding/DeveloperIdentityOverlay.tsx`). "Do this later" hides the question until they open it again. It is not shown to accounts that do not need it, or while neither provider is set up.

"Get started" on the Developers page puts this step first. It is ticked only when an account is really connected, also for administrators and organisations that may use the API without one.

## Code and routes

| Part | Where |
|---|---|
| Rules and provider calls | `src/server/developerIdentity.ts` |
| Routes | `src/worker/developerIdentityRoutes.ts` |
| Page | `src/components/developer/IdentityTab.tsx` |
| Tables and rule | `migrations/0054_developer_identity.sql` |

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

3. Run migration `0054` on the live database, before the code is deployed.
4. Deploy. If the code is live without the secrets, developers cannot verify and their keys are refused.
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

`npm run test:developer-identity` uses stand-ins for GitHub and GitLab and the database in `.env`. It needs no real credentials, so it does not prove that the live apps are registered correctly: step 5 above does.
