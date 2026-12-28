/**
 * Veryfi: document intelligence provider (receipts, invoices, bills).
 * Docs: https://docs.veryfi.com/api/receipts-invoices/process-a-document/
 *
 * Secrets: VERYFI_CLIENT_ID and VERYFI_API_KEY (a Bearer key), or a standard
 * key together with VERYFI_USERNAME. VERYFI_CLIENT_SECRET_KEY signs webhooks only.
 * Fraud analysis (meta.fraud) exists only on accounts whose plan includes it;
 * when it is absent, ChekueIT says so and reports no manipulation result.
 */
import crypto from 'node:crypto';
import type { DocumentIntelligenceProvider, ProviderField, ProviderResult, ProviderSignal } from './types.ts';

const env = (name: string) => process.env[name]?.trim() || undefined;

/** Credentials are only ever sent to veryfi.com over HTTPS. */
export function veryfiBase(): string {
  const raw = env('VERYFI_ENVIRONMENT_URL');
  try {
    const u = new URL(raw ?? 'https://api.veryfi.com/');
    if (u.protocol === 'https:' && (u.hostname === 'veryfi.com' || u.hostname.endsWith('.veryfi.com'))) return `${u.origin}/api/v8/partner/documents`;
  } catch {
    /* fall through */
  }
  return 'https://api.veryfi.com/api/v8/partner/documents';
}

export function veryfiHeaders(): Record<string, string> {
  const user = env('VERYFI_USERNAME');
  const key = env('VERYFI_API_KEY');
  return { Accept: 'application/json', 'CLIENT-ID': env('VERYFI_CLIENT_ID') ?? '', AUTHORIZATION: user ? `apikey ${user}:${key}` : `Bearer ${key}` };
}

const BUDGET_MS = 25_000;

export class VeryfiError extends Error {}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** Fields arrive as plain values or as { value, score, ... }. */
const val = (v: unknown): string => {
  const x = v && typeof v === 'object' && !Array.isArray(v) ? (v as Json).value : v;
  return typeof x === 'string' || typeof x === 'number' ? String(x).replace(/\s+/g, ' ').trim().slice(0, 200) : '';
};

type Rule = Omit<ProviderSignal, 'detail'>;
const tampering = (title: string, severity: ProviderSignal['severity'], impact: number): Rule => ({ kind: 'tampering', title, severity, impact });
const context = (title: string): Rule => ({ kind: 'context', title, severity: 'low', impact: 0 });
/**
 * Veryfi's documented fraud types. Bank-app receipts are generated files and
 * are usually shared as screenshots, so those types are context, not evidence.
 */
const TYPES: Record<string, Rule> = {
  'digital tampering': tampering('Signs of digital editing', 'high', 30),
  'handwriting tampering': tampering('Handwriting over printed text', 'high', 25),
  'fraudulent pdf': tampering('PDF structure shows changes after it was created', 'high', 28),
  'fraudulent image': tampering('Image file shows signs of editing', 'high', 28),
  'ai generated': tampering('May have been made with AI', 'high', 30),
  'total in words mismatch': tampering('Amount in words does not match the figure', 'medium', 18),
  'data inconsistency': tampering('Details in the document do not agree', 'medium', 14),
  'invalid qr data': tampering('QR code does not match the document', 'medium', 14),
  'vendor layout mismatch': tampering("Layout differs from the sender's usual documents", 'low', 8),
  'suspicious content': tampering('Unusual content', 'low', 8),
  screenshot: context('Screenshot'),
  'digital background': context('Screenshot'),
  'lcd photo': context('Photo of a screen'),
  'generated document': context('Made by software, as app receipts are'),
  'handwritten characters': context('Contains handwriting'),
  'not a document': context('May not be a receipt or invoice'),
};
/** Every ChekueIT user shares one Veryfi account, so "seen before" types say nothing about this person's file. */
const ACCOUNT_LEVEL = new Set(['duplicate', 'similar documents', 'high velocity', 'critical velocity', 'multiple profiles or devices', 'fraud history', 'emulated device', 'blocked device']);

/** One provider is one source: on its own it can make a result suspicious, never high risk. */
const MAX_IMPACT = 45;

export function readVeryfiDocument(raw: unknown): Omit<ProviderResult, 'deleted'> {
  const d = obj(raw);
  const meta = obj(d.meta);
  const fields: ProviderField[] = [];
  const add = (key: ProviderField['key'], ...values: unknown[]) => {
    const value = values.map(val).find(Boolean);
    if (value) fields.push({ key, value });
  };
  add('document_type', d.document_type);
  // raw_name is what is printed; name is Veryfi's own shortened version.
  add('provider', obj(d.vendor).raw_name, obj(d.vendor).name);
  add('amount', d.total);
  add('currency', d.currency_code);
  add('date', d.date);
  add('reference', d.document_reference_number, d.invoice_number);
  add('recipient', obj(d.bill_to).name);
  add('account', d.account_number);

  const fraud = meta.fraud;
  if (!fraud || typeof fraud !== 'object' || !Array.isArray(obj(fraud).types)) return { fields, fraudAnalysis: 'not_included', signals: [] };
  const f = obj(fraud);
  const edited = list(f.digital_tampering_fields).map(val).filter(Boolean).slice(0, 8);
  const types = new Set(list(f.types).map((t) => val(t).toLowerCase()).filter(Boolean));
  if (edited.length) types.add('digital tampering');
  if (meta.handwriting_tampering_present === true) types.add('handwriting tampering');

  const signals: ProviderSignal[] = [];
  let left = MAX_IMPACT;
  for (const type of types) {
    if (ACCOUNT_LEVEL.has(type)) continue;
    const rule = TYPES[type] ?? context(`Other signal: ${type.slice(0, 60)}`);
    if (signals.some((s) => s.title === rule.title)) continue;
    const impact = Math.min(rule.impact, left);
    left -= impact;
    const where = type === 'digital tampering' && edited.length ? ` Fields: ${edited.join(', ')}.` : '';
    signals.push({ ...rule, impact, detail: rule.kind === 'tampering' ? `Reported by Veryfi's document fraud analysis.${where} This is an automated sign, not proof.` : 'Reported by Veryfi. Common in genuine receipts, so it does not raise the risk.' });
  }
  return { fields, fraudAnalysis: 'included', signals };
}

async function remove(id: string): Promise<boolean> {
  try {
    const res = await fetch(`${veryfiBase()}/${id}`, { method: 'DELETE', headers: veryfiHeaders(), redirect: 'manual', signal: AbortSignal.timeout(6000) });
    res.body?.cancel().catch(() => {});
    if (res.ok) return true;
    console.error(`[veryfi] delete failed: HTTP ${res.status}, document ${id}`);
  } catch {
    console.error(`[veryfi] delete failed: no answer, document ${id}`);
  }
  return false;
}

export const veryfi: DocumentIntelligenceProvider = {
  id: 'veryfi',
  name: 'Veryfi',
  configured: () => Boolean(env('VERYFI_CLIENT_ID') && env('VERYFI_API_KEY')),
  async analyze({ bytes, mimeType }) {
    const signal = AbortSignal.timeout(BUDGET_MS);
    // The same key on a retry, so Veryfi never processes or bills the file twice.
    const idempotencyKey = crypto.randomUUID();
    const ext = mimeType === 'application/pdf' ? 'pdf' : mimeType === 'image/png' ? 'png' : 'jpg';
    let res: Response | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const form = new FormData();
      // Never the user's own file name: it can hold a person's name.
      form.append('file', new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mimeType }), `document.${ext}`);
      try {
        res = await fetch(veryfiBase(), { method: 'POST', headers: { ...veryfiHeaders(), 'Idempotency-Key': idempotencyKey }, body: form, redirect: 'manual', signal });
      } catch {
        res = null;
        if (signal.aborted) throw new VeryfiError('timeout');
      }
      if (res && res.status !== 429 && res.status < 500) break;
      if (attempt === 0) {
        res?.body?.cancel().catch(() => {});
        await new Promise((r) => setTimeout(r, 1200));
      }
    }
    if (!res) throw new VeryfiError('no answer');
    if (!res.ok) {
      res.body?.cancel().catch(() => {});
      throw new VeryfiError(`HTTP ${res.status}`);
    }
    const doc = (await res.json().catch(() => null)) as Json | null;
    const id = val(doc?.id);
    if (!doc || !/^\d{1,20}$/.test(id)) throw new VeryfiError('unexpected response');
    // Read first, then remove Veryfi's copy whatever the reading gave.
    const deleted = await remove(id);
    return { ...readVeryfiDocument(doc), deleted };
  },
};
