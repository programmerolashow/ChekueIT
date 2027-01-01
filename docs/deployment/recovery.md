# When something breaks

## How we find out

| What | How | Who hears |
|---|---|---|
| A service fails two checks in a row, or recovers | The app checks itself every 15 minutes (`src/server/opsAlerts.ts`) | Super Admin, Admin and Security Admin: bell and email |
| 10 or more failed requests or scheduled jobs in 15 minutes | Same | Same |
| A payment event or an automatic renewal without a result | Same | Super Admin, Admin and Billing Admin: bell and email |
| A payment with the wrong amount, a dispute, a refund that failed | At once (`src/server/billing`, `billingRoutes.ts`) | Super Admin and Billing Admin: bell and email |
| The site or the database does not answer at all | GitHub checks from outside about every 30 minutes (`.github/workflows/uptime.yml`, runs from `main`) | GitHub emails the person who last changed the schedule |

Public status page: https://chekueit.digital/status. Tell people about an outage there: Administration, Status page (Super Admin, Admin and Security Admin). Error details: Cloudflare, Workers, `chekueit`, Logs.

## Undo a bad release

`npx wrangler rollback` (or Cloudflare, Workers, `chekueit`, Deployments). This changes code only, never data.

## Get data back

Neon keeps a history of the database, so any moment inside the **restore window** can be recovered. On 31 December 2026
the window was still **6 hours** and there were no scheduled snapshots: anything noticed later than that is lost.

1. Stop the damage: Administration, Settings, Maintenance mode. Note the time just before it happened, in UTC.
2. Neon console, project ChekueIT, Branches, **Create branch**: parent `main`, "Past data", that time. The live
   database is not touched.
3. Check the copy in the SQL editor: counts of `app_users`, `verifications`, `payments`, and the rows you lost.
4. A few rows lost: copy them from the new branch back into `main`.
   Everything damaged: Neon, `main`, **Restore**, to the same time. Every change after that moment is lost, so take
   note of payments made since (Paystack and Flutterwave dashboards) and add them again.
5. Turn maintenance mode off, run a check, sign in and out.
6. Delete the copy: it holds customers' data.

Files people attach to community reports are in the Cloudflare R2 bucket `chekueit-evidence`, not in Neon. They have no backup.

## A provider is down

| Provider | What happens by itself | What to do |
|---|---|---|
| Threat lists (URLhaus, OpenPhish, VirusTotal, Safe Browsing) | Shown as "not checked". With too few answers a link is "unverified", never safe | Nothing. A list that stays down can be switched off in Administration, Integrations |
| Gemini | Other models and the second key are tried. Links are judged by the rules alone, document checks ask people to try again | Check the quota and billing in Google AI Studio |
| Veryfi | The document report says the second reading did not run | Nothing |
| Paystack, Flutterwave, Paddle | Open payments stay pending and are asked about again for 24 hours. Events are sent again by the company | Do not activate a plan by hand before the payment shows in the company's dashboard |
| Resend | Emails are not sent, bell messages still are | Check the domain and quota in Resend |

## Replace a key

Make the new key at the provider, run `npx wrangler secret put NAME`, check Administration, Integrations, and only then delete the old key.
Two keys need more care:

- `REPORT_SIGNING_SECRET` signs reports and also encrypts webhook secrets and saved cards. After a change, older reports can
  no longer be shared, customers must add their card again and developers need new webhook secrets. Change it only if it leaked.
- `DATABASE_URL`: reset the role's password in Neon and set the new value at once. The site is down in between.

## Restore tests

| Date | What was done | Result |
|---|---|---|
| 29 Dec 2026 | Branch from `main` as it was 30 minutes earlier (`restore-test-2026-12-29`, deletes itself on 30 Dec) | Ready in seconds. 32 accounts, 50 reports, 70 tables and 39 migrations, all equal to live; fingerprints of accounts and reports identical |

Repeat every three months and before a large migration.
