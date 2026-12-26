# Document intelligence (Veryfi)

A second, independent reading of receipts, invoices and bills. It is one source
of evidence next to Gemini, issuer records and ChekueIT's own checks. It never
makes a document "verified", and a good-looking receipt never proves that money
arrived.

## How a check runs

1. The server validates the real file bytes, type and size, as before.
2. If the switch is on and the document is a receipt, invoice, bill, statement
   or other payment document, it is sent to Veryfi (`POST /api/v8/partner/documents`).
   Certificates, IDs, letters and everything else are never sent.
3. Veryfi's answer is read, and its copy of the file is deleted at once
   (`DELETE /api/v8/partner/documents/{id}`).
4. ChekueIT compares the amount, reference and account number with its own
   reading. A difference is shown, but it does not raise the risk: it is
   usually a reading mistake.
5. Signs of editing add to the risk, at most 45 points, so Veryfi alone can make
   a result suspicious but never high risk.

If Veryfi is slow, down or not set up, the check continues without it and the
report says so.

## What counts

| Veryfi reports | ChekueIT |
| --- | --- |
| digital or handwriting tampering, changed PDF, edited image, AI generated | raises the risk |
| words and figures disagree, details disagree, QR mismatch, layout mismatch | raises the risk a little |
| screenshot, photo of a screen, made by software, handwriting | shown, no effect: normal for app receipts |
| duplicate, velocity, device or account history | ignored: every ChekueIT user shares one Veryfi account |
| no fraud section in the answer | "Not checked" |

Veryfi's fraud analysis (`meta.fraud`) is part of its Growth plan. The Free and
Starter plans only read the text (veryfi.com/pricing, read on 2026-12-25).
On 2026-12-25 the project's own account did return it, in a live test with one
made-up receipt: read in 3.5 seconds, all printed values right, copy deleted.

## Set up

| Name | Needed for |
| --- | --- |
| `VERYFI_CLIENT_ID` | reading documents |
| `VERYFI_API_KEY` | reading documents (a Bearer key) |
| `VERYFI_USERNAME` | only with an older standard key |
| `VERYFI_CLIENT_SECRET_KEY` | checking webhook signatures |
| `VERYFI_ENVIRONMENT_URL` | optional, must be on veryfi.com |

Then turn on Administration → Settings → **Second reading by Veryfi**. It is off
by default because every document costs money and leaves ChekueIT. API test keys
never use it.

## Webhook

`POST /api/webhooks/veryfi`. When the URL is saved in Veryfi, Veryfi posts a
code and then asks for it. ChekueIT stores it encrypted for 24 hours:

```
npm run veryfi:secret -- --env .env.main-backup              # show it
npm run veryfi:secret -- --env .env.main-backup --clear   # delete it once Veryfi has accepted it
```

Later events must carry a valid `x-veryfi-signature` and are recorded once in
`billing_events` (provider `veryfi`): only the event name and document id.
Documents are read in the same request that sends them, so an event starts no
work of its own.

## Changing provider

Implement `DocumentIntelligenceProvider` (`src/server/docintel/types.ts`) and
swap it in `src/server/docintel/index.ts`. Nothing else knows about Veryfi.

## Not proven yet

Accuracy has not been measured. That needs a set of genuine and edited receipts
from Nigerian banks and apps.

Tests: `npm run test:docintel`, `npm run test:veryfi-webhook`.
