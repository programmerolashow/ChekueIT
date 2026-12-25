/**
 * POST /api/webhooks/veryfi. Public: authenticated by Veryfi's signature, not
 * by a session. Mounted next to the Paystack webhook in index.ts.
 */
import { Hono } from 'hono';
import { recordDocumentEvent, rememberSubscriptionSecret, validSignature, veryfiClientSecret } from '../server/docintel/veryfiWebhook.ts';

export const veryfiWebhooks = new Hono();

// Opening the address in a browser shows that it exists.
veryfiWebhooks.get('/veryfi', (c) => c.json({ ok: true }));

veryfiWebhooks.post('/veryfi', async (c) => {
  const raw = await c.req.text();
  if (raw.length > 100_000) return c.json({ error: 'Too large.' }, 413);
  let body: { event?: unknown; data?: unknown } | null;
  try {
    body = JSON.parse(raw);
  } catch {
    return c.json({ error: 'Invalid JSON.' }, 400);
  }
  const event = typeof body?.event === 'string' ? body.event.slice(0, 60) : '';
  const data = body?.data && typeof body.data === 'object' && !Array.isArray(body.data) ? (body.data as Record<string, unknown>) : null;
  if (!event || !data) return c.json({ error: 'Not a Veryfi event.' }, 400);

  const clientSecret = veryfiClientSecret();
  if (!clientSecret) {
    console.error('[veryfi] webhook received but VERYFI_CLIENT_SECRET_KEY is not set.');
    return c.json({ error: 'Not configured.' }, 503);
  }

  if (event === 'subscription') {
    const secret = typeof data.secret === 'string' ? data.secret.trim() : '';
    if (!secret || secret.length > 500) return c.json({ error: 'Missing secret.' }, 400);
    try {
      await rememberSubscriptionSecret(secret, clientSecret);
    } catch {
      console.error('[veryfi] the subscription secret could not be stored.');
      return c.json({ error: 'Try again.' }, 500);
    }
    console.log('[veryfi] subscription request received; secret stored.');
    return c.json({ ok: true });
  }

  if (!validSignature(raw, data, c.req.header('x-veryfi-signature'), clientSecret)) {
    console.warn(`[veryfi] rejected: invalid signature (${event.replace(/[^\w.]/g, '')}).`);
    return c.json({ error: 'Invalid signature.' }, 401);
  }
  // A signed event we do not know: accept it, so Veryfi does not keep retrying.
  if (event !== 'document.created' && event !== 'document.failed') return c.json({ ok: true, ignored: true });

  const id = String(data.id ?? '');
  if (!/^\d{1,20}$/.test(id)) return c.json({ error: 'Missing document id.' }, 400);
  try {
    // ChekueIT reads results in the same request that submits a document, so an
    // event only needs recording: it starts no processing.
    const first = await recordDocumentEvent(event, id, event === 'document.failed' ? 'failed' : 'processed');
    if (first && event === 'document.failed') console.error(`[veryfi] could not process document ${id}.`);
    return c.json(first ? { ok: true } : { ok: true, duplicate: true });
  } catch {
    console.error('[veryfi] event could not be recorded; Veryfi will retry.');
    return c.json({ error: 'Try again.' }, 500);
  }
});
