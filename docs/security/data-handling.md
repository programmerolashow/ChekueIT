# What we hold, where it goes and how long it stays

The promise to customers is the privacy page (`/privacy`). This page is the working version for staff and for organisations that assess us.
ChekueIT holds no security or privacy certificate, and this page does not claim one.

## What is stored

| Data | Where | Kept |
|---|---|---|
| Account, organisation and team details | Neon Postgres, Frankfurt | While the account is open |
| Reports, agreement analyses, security checks | Neon | As long as the plan shows them, at least 90 days, or the period the person chose. Deleted hourly after a notice (`src/server/retention.ts`) |
| Uploaded files | Not stored. A queued API file waits in the database until its job starts | Minutes |
| Organisation logos | Cloudflare R2, private bucket. Public only after staff approve it and while the organisation is verified | Until replaced, refused or removed |
| Screenshots in community reports | Cloudflare R2, private bucket | Until the report or account is deleted |
| Registered documents | Neon: reference, recipient name, dates, file fingerprint. Never the file | While the organisation exists |
| QR codes an organisation made | Neon: reference and fingerprint. Never the names inside a signed code | While the organisation exists |
| API requests | Neon: endpoint, result, time, IP address. Never bodies, files or keys | 13 months, then deleted hourly (`deleteOldRequestLogs`). Sooner with the account. Longer only under a legal hold, which the Super admin sets with a reason |
| Connected GitHub or GitLab accounts | Neon: account number, username, name, picture and profile links, public email address, and the history of connecting. Never an access token | Until disconnected. The history stays while the account is open |
| Payments and invoices | Neon, with the billing details the customer entered. Full card numbers never reach us. The database refuses changes to issued invoices and to the amounts of received payments | As long as tax law requires |
| Administrator actions | Neon, append-only | No limit |

## Who else receives something

| Provider | Receives | When |
|---|---|---|
| Cloudflare | All traffic, report screenshots | Always |
| Neon | The database, sign-in | Always |
| Google Gemini | The file or text being analysed; results of a security check without network names | A document, agreement or chat is analysed |
| Google Safe Browsing, VirusTotal, URLhaus | The link | A link is checked |
| OpenPhish | Nothing: we download its list | |
| Veryfi | The receipt, invoice or bill. We ask it to delete its copy after answering | Only while it is switched on |
| Paystack, Flutterwave, Paddle | Email address, amount, and the card the person types on their page | A payment |
| Resend | Email address and the message | An email |
| GitHub, GitLab | That the person connects their account to ChekueIT. Nothing else from us | A developer chooses to connect it |

## Secrets

Provider keys are Cloudflare secrets, never in the repository. Webhook secrets and reusable card references are encrypted with AES-256-GCM.
API keys, session tokens and passwords are stored as hashes only.

## Requests from a person

- **A copy of their data:** Settings, by themselves. A test fails when a new table that names a person is not in the copy.
- **Deletion:** Settings, by themselves. Everything personal goes at once. Payments, organisation records and administrator actions stay, without the person's name.
- **Anything else:** the support form, from the address on the account. Do not answer from another address, and never send personal data to an address that is not on the account.
