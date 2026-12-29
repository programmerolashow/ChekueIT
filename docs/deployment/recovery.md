# When something breaks

## How we find out

| What | How | Who hears |
|---|---|---|
| A service fails two checks in a row, or recovers | The app checks itself every 15 minutes (`src/server/opsAlerts.ts`) | Super Admin, Admin and Security Admin: bell and email |
| 10 or more failed requests in 15 minutes | Same | Same |
| The site or the database does not answer at all | GitHub checks from outside about every 30 minutes (`.github/workflows/uptime.yml`, runs from `main`) | GitHub emails the person who last changed the schedule |

Public status page: https://chekueit.digital/status. Error details: Cloudflare, Workers, `chekueit`, Logs.

## Undo a bad release

`npx wrangler rollback` (or Cloudflare, Workers, `chekueit`, Deployments). This changes code only, never data.

## Get data back

Neon keeps a history of the database, so any moment inside the **restore window** can be recovered. On 29 December 2026
the window was **6 hours** and there were no scheduled snapshots: anything noticed later than that is lost.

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

## Restore tests

| Date | What was done | Result |
|---|---|---|
| 29 Dec 2026 | Branch from `main` as it was 30 minutes earlier (`restore-test-2026-12-29`, deletes itself on 30 Dec) | Ready in seconds. 32 accounts, 50 reports, 70 tables and 39 migrations, all equal to live; fingerprints of accounts and reports identical |

Repeat every three months and before a large migration.
