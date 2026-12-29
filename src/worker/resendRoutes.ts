/**
 * POST /api/webhooks/resend. What happened to an email after Resend accepted
 * it, so a bounced receipt does not stay marked as sent. Public: proven by the
 * Svix signature Resend adds (https://docs.svix.com/receiving/verifying-payloads/how-manual),
 * keyed with RESEND_WEBHOOK_SECRET from the webhook's page in Resend.
 */
import crypto from 'node:crypto';
import { Hono } from 'hono';
import { db } from '../server/db.ts';

const TOLERANCE_S = 5 * 60;

/** Exported for the tests. */
export function validResendSignature(raw: string, h: { id?: string; timestamp?: string; signature?: string }, secret: string, nowMs = Date.now()): boolean {
  if (!h.id || !h.timestamp || !h.signature || !/^\d{1,12}$/.test(h.timestamp)) return false;
  if (Math.abs(nowMs / 1000 - Number(h.timestamp)) > TOLERANCE_S) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  if (!key.length) return false;
  const want = crypto.createHmac('sha256', key).update(`${h.id}.${h.timestamp}.${raw}`, 'utf8').digest();
  // Several signatures, separated by spaces, while a secret is being replaced.
  return h.signature.split(' ').some((part) => {
    const [version, value] = part.split(',');
    const given = version === 'v1' && value ? Buffer.from(value, 'base64') : null;
    return Boolean(given && given.length === want.length && crypto.timingSafeEqual(given, want));
  });
}

type Data = {
  email_id?: unknown;
  created_at?: unknown;
  bounce?: { message?: unknown; type?: unknown };
  failed?: { reason?: unknown };
  suppressed?: { message?: unknown };
};

/** What to write in the email log, or null when the event changes nothing there. */
function problem(type: string, d: Data): { failed: boolean; text: string } | null {
  const says = (label: string, v: unknown) => (typeof v === 'string' && v ? `${label}: ${v}` : label).slice(0, 500);
  // A temporary bounce is retried by Resend.
  if (type === 'email.bounced') return d.bounce?.type === 'Temporary' ? null : { failed: true, text: says('Bounced', d.bounce?.message) };
  if (type === 'email.failed') return { failed: true, text: says('Not delivered', d.failed?.reason) };
  if (type === 'email.suppressed') return { failed: true, text: says('Blocked by Resend', d.suppressed?.message) };
  if (type === 'email.complained') return { failed: false, text: 'Marked as spam by the reader' };
  return null;
}

export const resendWebhooks = new Hono();

resendWebhooks.post('/resend', async (c) => {
  const secret = process.env.RESEND_WEBHOOK_SECRET?.trim();
  if (!secret) {
    console.error('[resend] webhook received but RESEND_WEBHOOK_SECRET is not set.');
    return c.json({ error: 'Not configured.' }, 503);
  }
  const raw = await c.req.text();
  if (raw.length > 200_000) return c.json({ error: 'Too large.' }, 413);
  const headers = { id: c.req.header('svix-id'), timestamp: c.req.header('svix-timestamp'), signature: c.req.header('svix-signature') };
  if (!validResendSignature(raw, headers, secret)) return c.json({ error: 'Invalid signature.' }, 401);

  let evt: { type?: unknown; data?: Data | null } | null;
  try {
    evt = JSON.parse(raw);
  } catch {
    return c.json({ error: 'Invalid JSON.' }, 400);
  }
  const data = evt?.data ?? {};
  const id = typeof data.email_id === 'string' ? data.email_id : '';
  const p = problem(String(evt?.type ?? ''), data);
  if (!p || !id) return c.json({ ok: true, ignored: true });
  try {
    // Repeats write the same thing again, so they need no bookkeeping.
    const rows = await db()`
      UPDATE email_log SET status = CASE WHEN ${p.failed} THEN 'failed' ELSE status END, error = ${p.text}, updated_at = now()
      WHERE provider_id = ${id} RETURNING id`;
    if (rows.length) return c.json({ ok: true });
    // The event can beat our own note of the email's id: let Resend try again.
    const age = Date.now() - Date.parse(String(data.created_at));
    if (age < 60_000) return c.json({ error: 'Try again.' }, 503);
    return c.json({ ok: true, ignored: true }); // sent by something else on this Resend account
  } catch {
    console.error('[resend] event could not be recorded; Resend will retry.');
    return c.json({ error: 'Try again.' }, 500);
  }
});
