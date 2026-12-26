/**
 * Account email through Resend (https://resend.com/docs/api-reference/emails/send-email).
 *
 * - RESEND_API_KEY is a Worker secret; the sender (`email_from`) is a DB
 *   setting so an admin can change it without a deploy.
 * - Every attempt is recorded in `email_log`. The same dedupe key is never
 *   sent twice; failed or skipped attempts can be retried.
 * - Missing key or sender: the attempt is logged as 'skipped' with the reason.
 *   Nothing claims an email went out when it didn't.
 */
import crypto from 'node:crypto';
import { db } from './db.ts';
import type { EmailParts } from './emailTemplates.ts';
import { languageForEmail, localizeEmail } from './language.ts';
import { getSettings } from './settings.ts';

export interface OutgoingEmail {
  dedupeKey: string;
  kind: string;
  userId: string | null;
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  /** Given by the templates: lets the mail go out in the reader's language. */
  parts?: EmailParts;
}

export type SendResult = { status: 'sent'; providerId: string } | { status: 'skipped' | 'failed' | 'duplicate'; reason: string };

const RESEND_URL = 'https://api.resend.com/emails';

function resendKey(): string | undefined {
  const k = process.env.RESEND_API_KEY?.trim();
  return k ? k : undefined;
}

/** True when both the API key and a sender are configured. */
export async function emailConfigured(): Promise<{ ok: boolean; reason?: string }> {
  if (!resendKey()) return { ok: false, reason: 'RESEND_API_KEY is not set.' };
  const { email_from } = await getSettings();
  if (!email_from) return { ok: false, reason: 'No sender address: set "Email sender" in Administration → Settings.' };
  return { ok: true };
}

export async function sendEmail(input: OutgoingEmail): Promise<SendResult> {
  const sql = db();
  let msg = input;
  if (input.parts) {
    try {
      const { subject, html, text } = localizeEmail(input.parts, await languageForEmail(input.userId, input.to));
      msg = { ...input, subject, html, text };
    } catch (e) {
      console.error('[email] sending in English:', e instanceof Error ? e.message : e);
    }
  }
  // Claim the dedupe key: a new row, or a retry of a failed/skipped one.
  const claimed = await sql`
    INSERT INTO email_log (id, dedupe_key, user_id, kind, to_email, subject, status)
    VALUES (${`eml_${crypto.randomBytes(8).toString('hex')}`}, ${msg.dedupeKey}, ${msg.userId}, ${msg.kind}, ${msg.to}, ${msg.subject.slice(0, 200)}, 'sending')
    ON CONFLICT (dedupe_key) DO UPDATE
      SET status = 'sending', attempts = email_log.attempts + 1, to_email = EXCLUDED.to_email,
          subject = EXCLUDED.subject, error = NULL, updated_at = now()
      WHERE email_log.status IN ('failed', 'skipped')
    RETURNING id`;
  if (!claimed.length) return { status: 'duplicate', reason: 'Already sent or in progress.' };
  const id = String(claimed[0].id);

  const finish = async (status: 'sent' | 'failed' | 'skipped', providerId: string | null, error: string | null) => {
    await sql`UPDATE email_log SET status = ${status}, provider_id = ${providerId}, error = ${error?.slice(0, 500) ?? null}, updated_at = now() WHERE id = ${id}`;
  };

  const configured = await emailConfigured();
  if (!configured.ok) {
    await finish('skipped', null, configured.reason ?? 'Email is not configured.');
    return { status: 'skipped', reason: configured.reason ?? 'Email is not configured.' };
  }
  const { email_from, support_email } = await getSettings();

  try {
    const res = await fetch(RESEND_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey()}`,
        'Content-Type': 'application/json',
        // Resend de-duplicates retries of the same request for 24 h.
        'Idempotency-Key': msg.dedupeKey.slice(0, 256),
      },
      body: JSON.stringify({
        from: email_from,
        to: [msg.to],
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
        reply_to: msg.replyTo ?? (support_email || undefined),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
    if (!res.ok || !body.id) {
      // Resend error bodies carry a name and message, never our key.
      const reason = `Resend ${res.status}: ${body.name ?? 'error'}${body.message ? ` - ${body.message}` : ''}`;
      await finish('failed', null, reason);
      return { status: 'failed', reason };
    }
    await finish('sent', body.id, null);
    return { status: 'sent', providerId: body.id };
  } catch (err) {
    const reason = err instanceof Error ? `Network error: ${err.message}` : 'Network error.';
    await finish('failed', null, reason);
    return { status: 'failed', reason };
  }
}
