# International readiness audit

Global 1 of the worldwide expansion. Read from the code at `6cd37b5` on 28 December 2026, with the engines run on foreign
examples. Nothing in the product changed during the audit. Payment facts come from provider pages read the same day.

## Verdict

ChekueIT is usable abroad today for link, QR and agreement checks, and it already stores a country and a language for each
account. It is not ready to sell abroad. Three things block that:

1. **Payments are naira only**, in the database, the provider code and every price label.
2. **Some checks give wrong answers for foreign input**, not only weaker ones (see "Faults found").
3. **Sentry and the brand list are built around Nigeria.** A fake HSBC, Chase or Safaricom site is not recognised as an imitation.

## Faults found

Each was reproduced by running the engine.

| # | Input | What happens | Why it matters | Fixed in |
|---|---|---|---|---|
| 1 | Sentry: "check hsbc.co.uk" | Checks `hsbc.co` | Wrong website is judged | Global 5 |
| 2 | Sentry: `paypal.com.verify-user.fr` | Checks `paypal.com` | A scam link gets the real PayPal's result | Global 5 |
| 3 | Sentry: `sparkasse.de`, `amazon.in/deal` | No link seen | Nothing is checked. An unverified `.de` address in a reply is not removed either | Global 5 |
| 4 | Phone `07123456789` (UK) or `9012345678` (India) | Saved as Nigerian `+234…` | Wrong number on accounts and in scam reports | Global 2 |
| 5 | Phone `0712 345678` (Kenya), `024 412 3456` (Ghana), `(415) 555-2671` (US) | Refused at sign-up; guessed as a bank account in scam reports | Local formats do not work | Global 2 |
| 6 | Public scam reports holding an IBAN, a US SSN, an Aadhaar number, or a local UK or US phone number | Not masked in the suggested public summary | **Personal data can be published** if the moderator misses it | Global 2 |
| 7 | `unionbank.com`, `fidelitybank.com`, `immigration-services.com`, `airtel.in` | Flagged as imitating Nigerian organisations | Genuine foreign sites look suspicious | Global 4 |
| 8 | Document check | The AI is told "Today's date is … in Nigeria" | Wrong day near midnight, and a Nigerian bias | Global 4 |
| 9 | Names under `gob.mx`, `gouv.fr`, `nic.in`, `nhs.uk`, `github.io` | Treated as one shared site | Unrelated sites are merged | Global 4 |

## Nigerian assumptions

| Area | Assumption | Where |
|---|---|---|
| Prices | Kobo columns, `currency = 'NGN'` enforced, ₦100 minimum charge, 7.5% VAT for everyone | `migrations/0012_billing.sql`, `src/server/billing/service.ts` |
| Provider | Only `paystack` is allowed; `NGN` is fixed in both charge calls | same migration, `src/server/billing/paystack.ts` |
| Price labels | Five separate `₦` formatters | billing page, pricing page, landing page, administration, emails |
| Time | Free months, invoice years, email dates and revenue months use `Africa/Lagos` | `usage_window()`, billing, emails, `adminRoutes.ts` |
| Formats | English dates and numbers use `en-NG` | about 30 places |
| Sign-up | Nigeria preselected; phone hints and examples Nigerian; country names in English only | `OnboardingOverlay.tsx`, `fields.tsx`, `PhoneOverlay.tsx` |
| Address | A state list exists for Nigeria only; other countries must type a state or region even if they have none | `src/server/onboarding.ts` |
| Business registration | Named types only for CAC (RC, BN, IT); others choose "Other" | `src/shared/onboarding.ts` |
| Brands | 35 of 46 listed organisations are Nigerian or listed for Nigeria; 11 are worldwide | `src/server/identity/lookalike.ts` |
| QR | Merchant codes are called "NQR"; 8 currencies are named | `src/server/qrPayload.ts` |
| Scam wording | English patterns; BVN, NIN, OPay, PalmPay, Kuda | `src/server/identity/checker.ts` |
| Sentry | "security assistant for people in Nigeria"; "Use ₦"; USSD advice | `src/server/assistant/sentry.ts` |
| Text | Landing example uses GTBank and ₦; the app manifest is `en-NG`; terms say "Prices are in Naira" | `Landing.tsx`, `PhoneDemo.tsx`, `LegalPages.tsx` |

## What already works abroad

- Country (ISO code) is stored for people, organisations and applications. The selector covers every country.
- 14 languages, saved on the account, used by the app, Sentry, notifications and emails. Arabic never mirrors the page.
- Google Safe Browsing, VirusTotal, URLhaus, OpenPhish, RDAP and certificate history are not limited to Nigeria.
- Look-alike letters and punycode are handled (`paypa1.com` and a Cyrillic `pаypal.com` are caught).
- Merchant QR codes use the worldwide EMVCo format, so foreign ones are read. UPI (India), Wi-Fi, contact cards and Bitcoin too.
- The agreement checker names no country's law.
- Times are stored with a timezone. Payments are confirmed with the provider on the server, webhooks are signed and handled once.

## What is missing

| Area | Missing |
|---|---|
| Country | Changing it in Settings; names in the chosen language; billing country kept apart from home country |
| Timezone | No account setting |
| Currency | No preference, regional prices, or administration of either |
| Payments | A way to have more than one provider; chargebacks (Paystack dispute events are ignored); a check that the payment belongs to the right customer |
| Languages | Spanish, Portuguese, German and Hindi. Administration, developer pages (except Arabic), legal pages, AI summaries and PDFs are English |
| QR | SEPA (EU), Swiss QR-bill, sign-in codes (`otpauth`, FIDO), app-store links, MECARD, location, WeChat, Swish, most crypto |
| Identity | "Unsupported document or country" as a result |
| Website | Canonical address, sharing image, structured data, translated page details, robots.txt and sitemap |
| Administration | Users, languages, checks and scams by country; revenue by currency |

Revenue totals add every payment together. That is right with naira alone and becomes **wrong as soon as a second currency exists**,
so totals must be split by currency in the same release.

## Payment providers

| Provider | Can a Nigerian business use it? | Currencies | Foreign sales tax | Fees shown |
|---|---|---|---|---|
| **Paystack** (in use) | Yes | NGN and USD. USD payout needs a Zenith Bank dollar account and Paystack's approval | You handle it | International cards: 3.9% + ₦100 in NGN, 3.9% in USD |
| **Polar** | **Yes, Nigeria is on its payout list** | Not confirmed | Polar handles it | Not confirmed |
| **Paddle** | Likely, not confirmed: it accepts software businesses except in listed countries, and Nigeria is not listed. The payout page could not be read | USD, GBP, EUR, CAD, AUD and INR confirmed. GHS, KES, ZAR, AED and SAR not confirmed | Paddle handles it | 5% + $0.50 |
| **FastSpring** | Not stated for payouts | Not confirmed | FastSpring handles it | By quote |
| **Flutterwave** | Yes | "More than thirty", settled in local currency by default | You handle it, as far as the pages show | 2% local, 4.8% international |
| **Dodo Payments** | **No** for new Nigerian businesses | | | |
| **Lemon Squeezy** | **No**: closed to new sign-ups, shuts down 31 March 2027 | | | |

**Recommendation**

1. Keep Paystack for naira and add dollars through it first. It is the smallest step and uses the integration we have.
2. For pounds, euros and the rest, use a provider that sells on our behalf and handles foreign tax. Ask **Paddle** first (more
   currencies confirmed), with **Polar** second (Nigerian payout confirmed).
3. Flutterwave was added on 28 December 2026 as a second way to pay in naira, by the owner's decision. It does not settle foreign tax: that stays with us.

4. Paddle was built on 30 December 2026 for currencies other than naira ([paddle.md](paddle.md)). It waits for its keys and a sandbox run.

Still to confirm in writing: Paddle's payout to Nigeria, and whether Paystack can charge a saved card in dollars for renewals.
Paystack's developer pages could not be read.

## Privacy

Not legal advice. The terms and privacy pages are still marked as drafts awaiting a lawyer.

| Topic | Today | Gap |
|---|---|---|
| Delete account, export data | By asking through the support form | No self-service, and no recorded deadline |
| Retention | Chosen in Settings, enforced hourly | Account, billing and security records have no stated period |
| Processors | Named in the privacy page | Data processing agreements not on record |
| Transfers abroad | "May process data outside Nigeria" | Written from Nigeria only; no legal basis for UK or EU users |
| Complaints | Names Nigeria's commission only | UK, EU and other regulators |
| Children | Nothing | No minimum age |
| Cookies | Sign-in and preferences only | Fonts load from Google, which receives each visitor's IP address |
| Incidents | Nothing written | A response plan with notice periods |

**For the lawyer:** NDPA, EU GDPR and UK GDPR (including whether a local representative is needed), CCPA/CPRA thresholds, minimum age,
foreign sales tax, and whether Nigerian VAT applies to customers abroad.

## Plan

| Phase | Work | Database | Needs from the owner |
|---|---|---|---|
| **Global 2** Foundation | One shared country and currency list, local phone rules, timezone and currency settings, country in Settings, formats in one place, hide foreign ID and account numbers in public reports | Add columns only | Nothing |
| **Global 3** Billing | Regional price table, currency on each payment and invoice, several providers, chargebacks, revenue by currency | New price table; the naira-only rule widened. Old rows stay NGN | Regional prices, a dollar account, a provider account, tax advice |
| **Global 4** Checks | Brands abroad, fewer false alarms, more QR types, "unsupported" result, no Nigerian date | None expected | Nothing |
| **Global 5** Sentry | Read any web address, neutral instructions, country only when it matters, scams by region | None | Nothing |
| **Global 6** Experience | Landing, page details, Spanish, self-service delete and export, reports by country | Maybe an index | Lawyer's review |
| **Global 7** Testing | The ten scenarios and the final report | None | Provider test accounts |

Global 4 and 5 can go before Global 3, because billing waits for the owner's prices and accounts.

**Update, 28 December 2026:** regional prices are built, worked out from the naira prices (`docs/plans-and-limits.md`, Prices in other currencies).
Payments, subscriptions and invoices carry a currency, and revenue is split by currency. Tried in the sandboxes that day: Paystack took naira
only for our account; Flutterwave opened a payment page in 23 currencies, which is not approval. So only naira is charged. Left in Global 3:
approval of a second currency by a payment company, chargebacks, tax advice, and billing dates that still use Lagos time.

**Rules for every phase:** migrations only add; existing plans, prices and invoices keep their meaning; a currency appears only when it has
a price and a working checkout; a country never blocks a feature.

## Sources

- Paystack: <https://support.paystack.com/en/articles/2130690>
- Paddle: <https://www.paddle.com/help/start/intro-to-paddle/which-countries-are-supported-by-paddle>, <https://developer.paddle.com/concepts/sell/supported-currencies>, <https://www.paddle.com/pricing>
- Polar: <https://polar.sh/docs/merchant-of-record/supported-countries>
- FastSpring: <https://fastspring.com/pricing/>
- Flutterwave: <https://flutterwave.com/ng/pricing>
- Dodo Payments: <https://docs.dodopayments.com/miscellaneous/accepted-countries-and-territories.md>
- Lemon Squeezy: <https://docs.lemonsqueezy.com/help/getting-started/supported-countries>
