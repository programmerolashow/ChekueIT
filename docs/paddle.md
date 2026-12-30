# Paddle: payments in other currencies

Paddle takes payments and renewals in 31 currencies. It cannot charge naira, so Paystack and Flutterwave stay the usual way to pay in Nigeria.
Paddle is the seller: it adds the sales tax of the buyer's country, pays it, and sends the tax invoice. We never add our 7.5% VAT to a
Paddle payment.

**State on 30 December 2026:** the five checks at the end passed in Paddle's sandbox, with real test payments, a renewal and a refund.
The live site has the sandbox keys, and Paddle's signed webhooks reach it. Customers do not see Paddle there until the live keys replace them:
Paystack and Flutterwave take real money, and a test card must not buy a real plan. Paddle's USD is already on in the live database. The automatic test (`npm run test:paddle`) uses a stand-in for Paddle.

## Setting it up

Do this in the sandbox first (<https://sandbox-vendors.paddle.com>), then again in the live account. Each has its own keys.

1. **Keys.** Developer tools, Authentication. Create an API key with permission to read and write transactions, subscriptions, customers and
   adjustments, and a client-side token. Set `PADDLE_API_KEY` and `PADDLE_CLIENT_TOKEN`. An API key expires (90 days unless you choose
   longer, a year at most): note the date.
2. **Default payment link.** Checkout, Checkout settings: `https://chekueit.digital/api/billing/paddle/pay`. Paddle refuses every payment
   until this is set.
3. **Website approval** (live only). Checkout, Website approval: `chekueit.digital`.
4. **Tax category.** Catalogue, Taxable categories: "SaaS" must be enabled.
5. **Webhook.** Developer tools, Notifications, new destination `https://chekueit.digital/api/webhooks/paddle` with these events:
   `transaction.completed`, `subscription.updated`, `subscription.canceled`, `subscription.past_due`, `subscription.paused`,
   `adjustment.created`, `adjustment.updated`. Put its secret in `PADDLE_WEBHOOK_SECRET`.
6. **Database.** Run migration 0043 on the live database before deploying.
7. **Currencies.** Administration, Billing, Regional prices: switch on Paddle for each currency. All are off at first. **Dollars (USD)
   make Paddle a choice for everyone**, Nigeria included.

Live keys are Worker secrets (`wrangler secret put PADDLE_API_KEY`, and so on). While another company has live keys, Paddle on sandbox
keys is not offered to anyone, so test it where Paystack is on test keys too.

## How it works

- **Prices** come from our regional prices and are sent with each payment. Nothing is created in Paddle's catalogue.
- **Choosing:** a new subscriber picks Paystack, Flutterwave or Paddle at checkout. Each charges the usual currency of the country if it can,
  else the local one, naira or dollars. In Nigeria the first two charge naira and Paddle charges dollars. Changing the choice shows the new price
  before anything is paid. A running plan stays with the currency it was bought in.
- **Paying** happens on `/api/billing/paddle/pay`, which opens Paddle's checkout. We never see card details.
- **Renewals** are charged by Paddle. The webhook records them; the billing job asks Paddle when a webhook is missing. We never charge them.
- **Cancel, keep my plan, downgrade, undo** are sent to Paddle first. If Paddle cannot be reached, nothing changes here.
- **Upgrades** are a new payment with the unused time taken off. The old Paddle subscription is cancelled within about an hour.
- **Yearly to monthly at a lower price** is not possible while a Paddle plan runs: the person cancels and chooses again.
- **Declined renewal:** the usual grace period. The person can pay by hand, which starts a new Paddle subscription.
- **Suspended, expired, refunded or deleted accounts:** the billing job cancels the subscription at Paddle. If it cannot, administrators are told.
- **Refunds** are reviewed by Paddle first. The payment shows as refunded once Paddle approves. Chargebacks are recorded, and administrators told.

## Sandbox checks

All passed on 30 December 2026. Repeat them after a change to the Paddle code:

1. Pay with the test card 4242 4242 4242 4242: the plan starts, and the tax and total match Paddle's receipt.
2. After a downgrade, the next renewal is charged on the same date at the new price. If a price ever differs, administrators get a notice.
3. An upgrade: the credit is taken off the first payment and not off the renewal.
4. Cancel, then "Keep my plan", then cancel from the link in Paddle's email.
5. A refund from Administration. The sandbox approves it within ten minutes.

## Worth deciding

Paddle charges about 5% + $0.50 a payment. Personal Plus at ₦2,000 is about $1.50 a month, so over a third of it would go to fees.
A minimum monthly price for a currency can be set in Regional prices.
