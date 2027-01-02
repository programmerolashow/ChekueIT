# Who may do what

Every rule is checked on the server on every request. Hiding a button is never the protection.

## People

| Who | Signs in with | Sees |
|---|---|---|
| A customer | Google, through Neon Auth | Only their own checks, files, keys, plan and payments |
| A developer | The same account, with developer tools turned on | The same, plus their API keys, requests and webhooks |
| A team member of an organisation | The same account, after accepting an invitation | The organisation's documents, link lists and activity; a colleague's checks only when that person shares them |
| An administrator | The same account **and** a separate administrator password | What their role allows |

## Roles in an organisation (`src/server/org.ts`)

| | Owner | Analyst | Viewer |
|---|---|---|---|
| See the workspace | yes | yes | yes |
| Register documents, make QR codes, check lists of links | yes | yes | no |
| Revoke documents, withdraw codes, manage the team, change settings | yes | no | no |

- There is always exactly one owner. Ownership moves only when the new owner accepts.
- A paused member is treated as an outsider. They can still leave, and stop sharing their checks.
- A suspended organisation can view and export, and nothing else.
- Somebody outside the team gets "not found", so an id reveals nothing.
- Administrators have no role inside organisations. They work in Administration only.

## Administrator roles (`src/server/rbac.ts`)

The list in the code decides; this is a summary.

| Role | For |
|---|---|
| Super admin | Everything, including naming administrators and changing settings |
| Admin | Accounts, organisations, applications, complaints, the status page. Reads billing and settings |
| Security admin | Suspending accounts, threat lists, integrations, the content of checks, the audit log, security complaints |
| Support admin | Support requests and complaints. Reads accounts and organisations |
| Billing admin | Plans, payments, refunds, payment complaints |

- The administrator password has at least 12 characters and is stored only as a PBKDF2 hash.
- An administrator session lasts 30 minutes. Five wrong passwords lock it for 15 minutes.
- Every change is written to `admin_audit_logs`. The database refuses to change or delete those rows.
- Customers are told when staff suspend or reactivate their account or plan, change their role or refund a payment.

### Giving and taking away access

1. A Super admin opens Administration and gives the smallest role that does the job.
2. Once every three months, and whenever somebody leaves, the Super admin goes through the list and removes what is not needed.
3. The same round covers the accounts outside the app: Cloudflare, Neon, GitHub, Google Cloud, Paystack, Flutterwave, Paddle, Resend. Turn on two-step sign-in at each.

## Programs

- API keys are stored as SHA-256 hashes and shown once. Each key has its own scopes, environment and optional expiry.
- A Developer account gets no developer pages, and its keys do not work, until a GitHub or GitLab account is connected (`docs/developer-identity.md`). The Worker checks this on every request. An administrator who may suspend users can ask for it again.
- A key sees only the data of its owner or organisation, in its own environment.
- Browser Guard connects with its own key, which the person can end at any time.
- Webhooks from payment companies, Resend and Veryfi are accepted only with a valid signature.
