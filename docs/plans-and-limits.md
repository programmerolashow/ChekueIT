# Plans and limits

All limits live in `api_plans` and are edited in Administration, Plans. The server enforces them. The numbers below
are the ones set by migration `0034_plan_structure.sql`. Prices are before 7.5% VAT; a year costs 10% less.

Nothing is sold as unlimited. The largest plan is called Scale.

## Personal

| | Free | Plus | Scale |
| --- | --- | --- | --- |
| Price a month | ₦0 | ₦2,000 | ₦5,000 |
| Checks a month / hour / minute | 10 / 2 / 1 | 50 / 10 / 2 | 200 / 30 / 5 |
| Sentry messages a month | 10 | 100 | 500 |
| History shown | 30 days | 1 year | All |

No API keys, webhooks or team.

**Browser Guard** (the Chrome extension) is part of every paid plan and of no free plan (`api_plans.browser_guard`, migration
`0042`). Every administrator role has it without a plan. Checks and Sentry messages in the extension use the same allowance as
the website. Its automatic website checks have their own daily limit (`guard_daily_site_checks`, 300).

## Organisation (business and institution)

| | Free | Plus | Pro | Scale |
| --- | --- | --- | --- | --- |
| Price a month | ₦0 | ₦10,000 | ₦25,000 | ₦50,000 |
| Shared checks a month | 50 (5 a minute, 30 an hour) | 1,500 | 6,000 | 20,000 |
| Shared Sentry messages a month | 10 | 250 | 1,000 | 3,000 |
| Team members, pending invites included | 2 | 5 | 15 | 50 |
| Activity log shown | 7 days | 90 days | 1 year | 2 years |
| Live / sandbox API requests a month | 0 / 500 | 5,000 / 10,000 | 25,000 / 50,000 | 100,000 / 150,000 |
| API requests a minute for each key | 10 | 60 | 120 | 300 |
| API keys / webhooks | 1 sandbox key / 0 | 3 / 2 | 10 / 5 | 25 / 10 |

## Developer

| | Free | Plus | Pro | Scale |
| --- | --- | --- | --- | --- |
| Price a month | ₦0 | ₦5,070 | ₦12,150 | ₦25,000 |
| Live / sandbox API requests a month | 250 / 1,000 | 10,000 / 10,000 | 50,000 / 50,000 | 150,000 / 150,000 |
| API requests a minute for each key | 10 | 60 | 120 | 300 |
| API keys / webhooks | 1 / 0 | 3 / 2 | 10 / 5 | 25 / 10 |
| Checks in the app a month / hour / minute | 10 / 2 / 1 | 250 / 15 / 3 | 1,000 / 30 / 5 | 3,000 / 60 / 10 |
| Sentry messages a month | 10 | 100 | 250 | 500 |

## How counting works

- **Month:** a paid plan counts from the day the subscription started. A free plan counts per calendar month in Lagos.
  `usage_window()` in the database decides. Nothing carries over.
- **Checks:** one per check, given back when the check fails on our side.
- **Sentry:** one per message sent, given back when the AI could not answer. New chats share the same count.
- **Teams:** the organisation's allowance is used first, then the member's own.
- **API:** every accepted request counts, reads included. Refused requests (key, validation, rate limit)
  and checks that end as failed do not. When
  the quota is used up, new verifications stop and reads keep working. API requests and checks in the app are separate.
- **Notices** at 50%, 80% and 100%, once each per month.
- **Kept as long as the plan shows it:** saved reports older than that are deleted, never before 90 days and always
  after a week's notice in the app. When a paid plan ends, everything stays for 90 more days. A shorter or longer period
  chosen in Settings goes first. `report_keep_days()` in the database decides.
- **Every shown report opens:** history and saved agreements load 100 at a time, with a button for older ones.
- **Hidden, not deleted:** team activity older than the plan shows comes back on a larger plan.
- **Renewal:** a notice goes out three days before. A failed payment is tried again daily for three days.

## Prices in other currencies

- **Baseline:** the naira prices above. Nigeria always reads them straight from `api_plans`.
- **Rule:** naira price x exchange rate x adjustment, rounded (`src/server/billing/pricing.ts`, whole numbers only). The year keeps the
  naira plan's saving: the rounded month x 10.8, rounded down.
- **Country to currency:** `src/shared/currencies.ts`, all 249 countries. North Korea has no rate, so it sees naira.
- **Rates:** once a day from ExchangeRate-API's open endpoint, which asks for the link shown next to prices. A failure is recorded, tried
  again after three hours, and leaves the last prices in use. Billing administrators are told after 72 hours.
- **Versions:** people see the last published version. The schedule publishes a new one when the naira prices change or a rate moves 5%
  or more (both are settings). A move of 25% or more waits for an administrator.
- **Administration, Billing, Regional prices:** adjustment, lowest price, rounding, fixed price for a currency or one country, which
  currencies are shown, who can charge them. Needs `billing.manage` and a reason; everything is in the audit trail.
- **Shown is not charged:** a currency is charged only when it is switched on for a payment company in `provider_currencies`. Only naira is on; Paddle can take 31 others ([paddle.md](paddle.md)).
  Everyone else sees their own currency as a guide, with the naira amount they will pay.
- **Existing subscribers:** `subscriptions.currency` and `price_minor` are what was agreed. Renewals charge that, whatever happens to prices,
  rates or the person's country. To change currency, the plan has to end first.
- **Amounts:** columns ending in `_kobo` hold the smallest unit of the row's currency. Currencies are never added together.
- **VAT:** 7.5% is added to every Paystack and Flutterwave payment. Paddle adds the buyer's own sales tax instead. Whether that is right outside Nigeria, and foreign sales tax, needs a tax adviser.

Tests: `npm run test:usage`, `npm run test:plans`, `npm run test:billing`, `npm run test:pricing`.
