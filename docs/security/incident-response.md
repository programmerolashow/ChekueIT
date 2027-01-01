# When there is a security incident

An incident is anything that may have let somebody see, change or lose data they should not, or take money or access.
For an outage without that, use [recovery.md](../deployment/recovery.md).

## Who leads

The Super admin leads. If they cannot be reached within an hour, an Admin does. One person decides; the others help.

## How bad is it

| Level | Examples | Start |
|---|---|---|
| 1 | A leaked secret, customer data seen by others, an administrator account taken over, wrong money movements | At once, day or night |
| 2 | One customer's account or key taken over, a check that says "safe" about something dangerous | The same day |
| 3 | An attempt that failed, a weakness nobody used | This week |

## What to do

1. **Write down** when and how you noticed, and every step from here with its time (UTC). Keep this outside the affected system.
2. **Stop it.** Choose the smallest step that works:

   | What happened | Stop it with |
   |---|---|
   | An account is abused | Administration, Accounts: suspend |
   | An organisation or issuer is abused | Administration, Organisations: suspend. Its documents stop being confirmed |
   | A customer's API key leaked | The customer revokes it in the dashboard; or suspend API access |
   | An administrator is compromised | Remove the role, then end their Google session and password |
   | One of our secrets leaked | Replace it: [recovery.md, "Replace a key"](../deployment/recovery.md) |
   | A release opened a hole | `npx wrangler rollback` |
   | It is not clear, and data is at risk | Administration, Settings: maintenance mode |

3. **Keep the evidence.** Do not delete rows, logs or accounts. Save the Cloudflare logs at once, they are kept only for days. In Neon, make a branch of the moment before, within the restore window.
4. **Find out** what was reached, whose data, from when to when. Look at the administrator audit log, the activity log, API requests and sign-ins.
5. **Repair** the cause and add a test that fails without the repair.
6. **Tell people** (below).
7. **Within a week**, write one page: what happened, what it touched, why, what changed. No blame.

## Who has to be told

- **The people affected:** as soon as we know what to tell them. Say what happened, which data, what we did and what they should do. Plain words, no guesses.
- **Data protection authorities:** many laws set a short limit, often 72 hours from when we knew. In Nigeria that is the Nigeria Data Protection Commission. Ask a lawyer the same day: this page is not legal advice.
- **Payment companies:** at once when payments or their keys are involved.
- **Everybody:** the public status page, when the service is affected.

## Someone reports a weakness to us

Answer within two working days, thank them, do not threaten them. Check it on the development copy. Treat it as level 1 to 3 as above, and tell them when it is repaired.

## Practise

Twice a year, take one row of the table in step 2 and walk through it. Write the date and what was missing here.

| Date | What | Missing |
|---|---|---|
| | Not practised yet | |
