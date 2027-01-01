# ChekueIT for JavaScript and TypeScript

Client for the ChekueIT API v1. No dependencies. Node 18+, Deno, Bun and Cloudflare Workers.

**Not published to npm yet.** Until then, copy `src/index.ts` into your project.

Use API keys on your server only, and `chk_test_` keys outside production.

```ts
import { ChekueIT, ChekueITError, constructWebhookEvent } from '@chekueit/sdk';

const chk = new ChekueIT({ apiKey: process.env.CHEKUEIT_API_KEY!, baseUrl: 'https://chekueit.digital/api/v1' });

try {
  const v = await chk.verifyUrl('https://example.com', { intendedPurpose: 'Bank login' });
  console.log(v.result?.verdict, v.result?.limitations);
} catch (e) {
  if (e instanceof ChekueITError) console.error(e.code, e.requestId);
}

// Documents take longer: start the check, then wait for it or listen for the webhook.
const job = await chk.verifyDocument(fileBytes, { fileName: 'statement.pdf', async: true, idempotencyKey: crypto.randomUUID() });
const done = await chk.waitForVerification(job.id);

// In your webhook handler, pass the raw body, exactly as received.
const event = await constructWebhookEvent(rawBody, req.headers['chekueit-signature'], process.env.CHEKUEIT_WEBHOOK_SECRET!);
```

A result is a risk assessment, not a guarantee. Only `verified` means that an issuer confirmed the document.

Documentation: https://chekueit.digital/developers
