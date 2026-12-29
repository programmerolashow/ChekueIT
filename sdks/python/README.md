# ChekueIT SDKs

Lightweight clients for the ChekueIT API v1. **Not yet published** to npm or PyPI: vendor the source
until packages are released. Both clients are dependency-free and include webhook signature helpers.

Use API keys on your server only. Use `chk_test_` keys outside production.

## JavaScript / TypeScript (`sdks/js`)

Node 18+, Deno, Bun, Cloudflare Workers.

```ts
import { ChekueIT, constructWebhookEvent } from './sdks/js/src/index.ts';

const chk = new ChekueIT({ apiKey: process.env.CHEKUEIT_API_KEY!, baseUrl: 'https://chekueit.digital/api/v1' });

const v = await chk.verifyUrl('https://example.com', { intendedPurpose: 'Bank login' });
console.log(v.result?.verdict, v.result?.limitations);

// Documents: async + webhook, or poll
const job = await chk.verifyDocument(fileBytes, { fileName: 'statement.pdf', async: true, idempotencyKey: crypto.randomUUID() });
const done = await chk.waitForVerification(job.id);

// Webhook handler (raw body!)
const event = await constructWebhookEvent(rawBody, req.headers['chekueit-signature'], process.env.CHEKUEIT_WEBHOOK_SECRET!);
```

Build type declarations with `npm run build` inside `sdks/js` (requires TypeScript).

## Python (`sdks/python`)

Python 3.9+, standard library only.

```python
from chekueit import ChekueIT, construct_webhook_event

chk = ChekueIT(api_key=os.environ["CHEKUEIT_API_KEY"], base_url="https://chekueit.digital/api/v1")
v = chk.verify_url("https://example.com", intended_purpose="Bank login")
print(v["result"]["verdict"], v["result"]["limitations"])

job = chk.verify_document("statement.pdf", async_=True)
done = chk.wait_for_verification(job["id"])

event = construct_webhook_event(request.body, request.headers.get("ChekueIT-Signature"), os.environ["CHEKUEIT_WEBHOOK_SECRET"])
```

## Errors

Both raise `ChekueITError` with `code`, `message`, `status`, `request_id` and `details`.
See `/developers/docs/errors` for every code.
