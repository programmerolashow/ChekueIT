/**
 * Veryfi webhook: the subscription handshake, signature check and duplicates.
 * Docs: https://docs.veryfi.com/api/getting-started/sync-vs-async-processing/
 *
 * Handshake: Veryfi posts { event: "subscription", data: { secret } } and the
 * portal then asks for that secret. The docs do not describe a signature on
 * this request, so anyone could send one. It is therefore only stored,
 * encrypted, for the owner to read with scripts/veryfi-webhook-secret.ts.
 */
import crypto from 'node:crypto';
import { db } from '../db.ts';

/** Signs webhooks. Set as a Worker secret; never sent anywhere. */
export const veryfiClientSecret = (): string | undefined => process.env.VERYFI_CLIENT_SECRET_KEY?.trim() || undefined;

const KEY = 'veryfi.webhook_pending';
const PENDING_MS = 24 * 60 * 60 * 1000; // Veryfi's own limit
const MAX_PENDING = 5;

/** Python's str() of a JSON value: Veryfi signs str(payload["data"]), not JSON. */
export function pythonRepr(v: unknown): string {
  if (v === null || v === undefined) return 'None';
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string') {
    const q = v.includes("'") && !v.includes('"') ? '"' : "'";
    let out = '';
    for (const ch of v) {
      const code = ch.codePointAt(0)!;
      if (ch === '\\' || ch === q) out += `\\${ch}`;
      else if (ch === '\n') out += '\\n';
      else if (ch === '\r') out += '\\r';
      else if (ch === '\t') out += '\\t';
      else if (code < 0x20 || (code >= 0x7f && code < 0xa1) || code === 0xad) out += `\\x${code.toString(16).padStart(2, '0')}`;
      else out += ch;
    }
    return q + out + q;
  }
  if (Array.isArray(v)) return `[${v.map(pythonRepr).join(', ')}]`;
  return `{${Object.entries(v as object).map(([k, x]) => `${pythonRepr(k)}: ${pythonRepr(x)}`).join(', ')}}`;
}

/**
 * x-veryfi-signature = base64(HMAC-SHA256(client secret, message)). The guide's
 * text says the message is the request body; its sample code signs str(data).
 * Both need the client secret, so accepting either is safe.
 */
export function validSignature(raw: string, data: unknown, header: string | undefined, secret: string): boolean {
  if (!header) return false;
  const given = Buffer.from(header.trim(), 'base64');
  return [pythonRepr(data), raw].some((message) => {
    const want = crypto.createHmac('sha256', secret).update(message, 'utf8').digest();
    return given.length === want.length && crypto.timingSafeEqual(given, want);
  });
}

const cipherKey = (clientSecret: string) => crypto.createHash('sha256').update(`chekueit:veryfi-webhook:${clientSecret}`).digest();
export function seal(text: string, clientSecret: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', cipherKey(clientSecret), iv);
  return Buffer.concat([iv, c.update(text, 'utf8'), c.final(), c.getAuthTag()]).toString('base64');
}
export function unseal(sealed: string, clientSecret: string): string {
  const b = Buffer.from(sealed, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', cipherKey(clientSecret), b.subarray(0, 12));
  d.setAuthTag(b.subarray(-16));
  return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8');
}

type Pending = { sealed: string; at: string };
const live = (v: unknown): Pending[] =>
  (Array.isArray(v) ? (v as Pending[]) : []).filter((p) => typeof p?.sealed === 'string' && Date.now() - Date.parse(p.at) < PENDING_MS);

export async function rememberSubscriptionSecret(secret: string, clientSecret: string): Promise<void> {
  const sql = db();
  const [row] = await sql`SELECT value FROM system_settings WHERE key = ${KEY}`;
  const next = [{ sealed: seal(secret, clientSecret), at: new Date().toISOString() }, ...live(row?.value)].slice(0, MAX_PENDING);
  await sql`
    INSERT INTO system_settings (key, value, updated_at) VALUES (${KEY}, ${JSON.stringify(next)}::jsonb, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
}

export async function pendingSubscriptionSecrets(clientSecret: string): Promise<Array<{ secret: string; at: string }>> {
  const [row] = await db()`SELECT value FROM system_settings WHERE key = ${KEY}`;
  return live(row?.value).flatMap((p) => {
    try {
      return [{ secret: unseal(p.sealed, clientSecret), at: p.at }];
    } catch {
      return []; // sealed with a different client secret
    }
  });
}

export async function clearSubscriptionSecrets(): Promise<void> {
  await db()`DELETE FROM system_settings WHERE key = ${KEY}`;
}

/**
 * Records a delivery once. billing_events is the shared table for provider
 * events (one row per provider and event). False when it was already recorded.
 */
export async function recordDocumentEvent(event: string, documentId: string, outcome: string): Promise<boolean> {
  const rows = await db()`
    INSERT INTO billing_events (provider, event_key, event_type, reference, outcome)
    VALUES ('veryfi', ${`${event}:${documentId}`}, ${event}, ${documentId}, ${outcome})
    ON CONFLICT DO NOTHING RETURNING 1`;
  return rows.length > 0;
}
