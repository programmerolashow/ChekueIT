# ChekueIT: rules for coding agents

These are the standing rules for any AI coding agent working on ChekueIT. Follow them on every task. "The owner" is the project owner, Illias Olanrewaju. If a task conflicts with a rule here, stop and ask before building.

**Setup:** save this file in the root of your copy of the repo under the name your agent reads automatically (`CLAUDE.md` for Claude Code, `AGENTS.md` for Codex and most others). Do not commit it unless the owner agrees.

Read `README.md` first, then the file in `docs/` for the area you are changing.

---

## 1. Ask the owner first

Never do these without the owner's clear yes for that specific action:

- Merge into `main`, or push to it. Merging to `main` puts the site live.
- Deploy (`npm run deploy`).
- Run a migration on the main (live) database, or change live data.
- Switch on a payment provider, a currency, or any paid service.
- Change prices, plan limits or legal pages.
- Publish the browser extension to any store.
- Delete user data, reports, branches or files you did not create.

## 2. How to work

- Work on one small, checkable piece at a time. Do not change unrelated code.
- Look before you build: read the existing code and tables, then write.
- Everything must really work. No fake data, simulated results, buttons that do nothing, or pretend integrations.
- Do not break existing features.
- Never claim something is supported, tested or live unless you checked it. If a test failed or a step was skipped, say so.
- If the code or the database contradicts the task, stop and report it.

## 3. Git

- Work on the existing working branch, currently `sulash`. Do not create a branch per task.
- Pull the latest changes before you start and before you push. Never force-push: other people use this branch.
- Commit and push each finished task before starting the next. Do not put several features in one commit.
- Before each commit, run `npm run lint`, `npm run build` and the tests for the area you changed. Check visible changes in a browser.
- The owner merges `sulash` into `main` by pull request. The live site updates about a minute later.
- Never commit secrets, `.env` files, or the local notes `NEXT_UP.md`, `GLOBAL_EXPANSION_BRIEF.md`, `BROWSER_GUARD_REPORT.md`, `FIGMA_TODO.md` and `.local-notes/`. Never use `git add -f` on them or copy their contents into tracked files.
- Keep `README.md` and `docs/` up to date when features change.

## 4. Technology

- React 19, Vite and Tailwind CSS 4 in front; Hono on Cloudflare Workers behind.
- Neon Postgres for data, Neon Auth for sign-in, Cloudflare R2 for private files.
- **Do not use Firebase or Firestore.** They were removed.
- Use npm. Local development is `npm run dev` at `http://localhost:3000`.
- The browser never talks to the database. All data goes through the Worker's `/api/*` routes.
- Permissions, plan limits and feature access are always decided on the server, never only in the interface.
- Settings, plans, prices and limits live in the database and are edited in Super Admin. Do not hard-code them. Only secrets are environment variables.
- The official address is `https://chekueit.digital`. Keep the old workers.dev address working: installed extensions and old links use it.

## 5. Database

- Every schema change is a new numbered SQL file in `migrations/`, applied with `npm run db:migrate`.
- Files that have been applied are frozen. Never edit one; add a new file.
- `db:migrate` runs on whichever database `DATABASE_URL` points to. Check it before running.
- Test on a separate Neon branch first, never first on the main database.
- **Order for release:** with the owner's yes, migrate the main database first, then deploy. Doing it the other way round has already caused errors on the live site.
- Several tests write to the database in `.env`. Point it at a development branch, never at main.

## 6. Security

- Never put passwords, keys or tokens in code, commits, logs, documents or replies.
- Tests must never reach a real payment account. Payment tests import `scripts/lib/no-live-payments.mts` right after `dotenv/config`. `npm run dev` does **not** have this protection, so use test keys locally.
- Evidence files stay in the private bucket and are served only through authorised routes.
- Cloudflare Bot Fight Mode is off on purpose, because it blocks the uptime check. Do not turn it on.

## 7. Accounts, roles and access

- **Nobody becomes a business or institution instantly**, at sign-up or by changing account type. They send a request, an admin approves it, and only then does the account change.
- Developer tools are the exception: people switch them on themselves in Settings. They are never on by default.
- The Super Admin panel opens only for the Google account that holds `SUPER_ADMIN`, plus a second admin email and password. Only a hash of that password is stored.
- Other admins create their own admin email and password on their first visit. Super Admin sign-in is set only by the owner, using the script.
- Do not add IP restrictions to the admin panel. The owner had them removed.
- **Never create a developer admin role.** The Super Admin acts as the developer, and `complaints.develop` stays Super Admin only.
- Admins, as well as Support Admins, can read, answer and escalate complaints.
- There is no guest mode in the web app. Do not bring it back.
- Members of an organisation share its plan's checks. The team allowance is used first, then the person's own plan. API quotas are not shared.

## 8. Checks and results

- The server works out scores and verdicts from evidence. AI explains; it never decides.
- A provider that is missing or failing never counts as "clean". Finding nothing means "no known threats", not "safe".
- Looking similar is not proof. Never call something fraud on similarity alone.
- A document from an unknown issuer is inconclusive, never fake.
- Evidence order never changes: issuer registry record, then valid signature, then pattern match.
- Every result says what could not be checked.
- Community reports feed checks only after a moderator confirms them.

## 9. Plans and payments

- One subscription per account. Yearly is monthly x 12, less 10%.
- Nigerian VAT (7.5%) is added at checkout; naira prices do not include it.
- Cancelling keeps access until the paid period ends. A failed renewal gets 3 days' grace, then the Free plan. Never delete the person's data because of it.
- Paystack, Flutterwave and Paddle must all stay available as choices in every country, once each is switched on. Paddle cannot charge naira.
- US dollars for Paddle are switched off until Paddle enables live checkout. Do not switch them on.
- Numbers and rules are in `docs/plans-and-limits.md` and `docs/paddle.md`.

## 10. Languages

- The product has 14 languages. **Every page is translated**, including Administration, developer docs and legal pages.
- Any new or changed English text needs all 13 translations before the task is finished:
  1. `npm run i18n:extract`
  2. `node scripts/i18n.mjs todo <folder> <areas>`, then translate
  3. `node scripts/i18n.mjs import <language> <folder> <file>`
  4. `npm run test:i18n`
- The percentages count only text the collector finds, so also open new pages in another language and look.
- Do not call the translations finished: they still need review by native speakers.
- **Arabic never mirrors the layout.** The sidebar stays left, content centre, Sentry right, and the same on phones. Only the text reads right to left. Never put `dir="rtl"` on the page or on anything holding more than text. After layout work, compare English and Arabic screenshots.
- Details: `docs/languages.md`.

## 11. Design and naming

- Use Solar icons (`@solar-icons/react`). Do not add new Lucide icons.
- Match the components and styles already in the app. No redesigns unless asked.
- Every page must work on desktop and phones.
- The in-app assistant is called **Sentry** and opens as a panel on the right. It is our own feature, not the Sentry.io error service.
- Write the name as "ChekueIT". It is pronounced "check it"; for voice-overs, send "Check-it" to the voice tool and keep "ChekueIT" on screen.

## 12. Browser Guard (the extension)

- Every account gets the basics: link checks, basic warnings and limited Sentry.
- Paid plans, and **every** admin role without a plan, get full protection.
- This is decided on the server in `guardAccess()` (`src/server/browserGuard.ts`). It does not give admins extra access to other paid features.
- Page text and typed values never leave the device. Optional features stay off until the person allows them.
- Details: `docs/browser-guard.md`.

## 13. Finishing a task

A task is finished when:

1. Lint, build and the relevant tests pass.
2. Visible changes were checked in a browser, on desktop and phone sizes.
3. New text is translated in all 13 languages.
4. `README.md` or `docs/` is updated if behaviour changed.
5. The work is committed and pushed to the working branch.
6. The Trello card is added or moved to Done. A card belongs in Done once built, even if it is not live yet.
7. The Eraser diagrams are updated if a service, API group, data store, scheduled job or main user flow changed. Never delete the original "Prototype User Workflow" diagram.

If you have no access to Trello or Eraser, list the updates needed in your report instead.

End with a short report: what changed, what was tested and the result, what was not done, and anything the owner must do, such as a migration, a secret or a deploy.
