import type { DocumentAnalysisReport, UrlAnalysisReport } from '../types/security';
import { getAuthToken } from './auth';
import type { ProcessedDocumentClientResult } from './clientMedia';

/**
 * Single client for the analysis endpoints. Previously each scan surface
 * (three pages, the dashboard widget and the bulk queue) carried its own copy
 * of this fetch logic.
 */

export interface DocumentContext {
  claimedCategory?: string;
  expectedIssuer?: string;
  expectedDomain?: string;
}

export interface UrlContext {
  intendedPurpose?: string;
  expectedDomain?: string;
  /** 'qr' when the link came from a scanned QR code (usage records only). */
  source?: 'qr' | 'link';
}

export const AUTO_CATEGORY = 'Auto-detect';

export const DOCUMENT_CATEGORIES = [
  AUTO_CATEGORY,
  'Academic Transcript',
  'University Certificate / Diploma',
  'Admission Letter',
  'Student Identification Card',
  'Government-Issued ID',
  'Employment Letter',
  'Business Registration Document',
  'Invoice / Financial Receipt',
  'Bank Transfer Confirmation',
  'Bank Statement',
  'Utility Bill',
  'Other Digital Credential',
];

export const QR_PURPOSE_PRESETS = [
  'University Admission Verification',
  'Student Portal Access',
  'Certificate Verification',
  'Payment Confirmation',
  'Event Registration',
  'Official Institutional Website',
];

function clean(value: string | undefined, max: number): string | undefined {
  const v = value?.trim();
  return v ? v.slice(0, max) : undefined;
}

/** The plan's checks-per-minute limit was hit; a slot frees up after retryAfterMs. */
class MinuteLimitError extends Error {
  constructor(message: string, readonly retryAfterMs: number) {
    super(message);
  }
}

/** The monthly or hourly allowance is used up: every further check would be refused too. */
export class UsageLimitError extends Error {}

/** For batches: waits out the per-minute limit and tries again, so later items don't fail. */
export async function waitingOutMinuteLimit<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (err) {
      if (!(err instanceof MinuteLimitError) || attempt >= 2) throw err;
      await new Promise((r) => setTimeout(r, err.retryAfterMs));
    }
  }
}

async function postJson<T>(path: string, body: unknown, authToken: string | null): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  // Neon Auth JWTs last 15 minutes: when signed in, always send a fresh one.
  const token = authToken ? ((await getAuthToken()) ?? authToken) : null;
  if (token) headers.Authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body) });
  } catch {
    throw new Error('Network error. Check your connection and try again.');
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; scope?: string; retryAfterSeconds?: number };
  if (!res.ok) {
    if (res.status === 429 && data.scope === 'plan_minute') {
      // A duration, not a time, so a wrong device clock doesn't matter.
      throw new MinuteLimitError(data.error || 'Too many checks in a minute.', (data.retryAfterSeconds ?? 60) * 1000 + 500);
    }
    if (res.status === 429 && (data.scope === 'plan_monthly' || data.scope === 'plan_hour')) throw new UsageLimitError(data.error || 'You have used all your checks for now.');
    if (res.status === 429) throw new Error(data.error || 'Too many checks in a minute. Wait a moment and try again.');
    if (res.status === 413) throw new Error('This file is too large to analyse. The limit is 10 MB.');
    throw new Error(data.error || `Analysis failed (HTTP ${res.status}).`);
  }
  return data;
}

export async function requestUrlAnalysis(
  url: string,
  context: UrlContext,
  authToken: string | null
): Promise<UrlAnalysisReport> {
  const data = await postJson<{ report?: UrlAnalysisReport }>(
    '/api/analyze/url',
    {
      url: url.trim(),
      intendedPurpose: clean(context.intendedPurpose, 300),
      expectedDomain: clean(context.expectedDomain, 200),
      source: context.source,
    },
    authToken
  );
  if (!data.report) throw new Error('The check finished without a result. Please try again.');
  return data.report;
}

export async function requestDocumentAnalysis(
  doc: ProcessedDocumentClientResult,
  context: DocumentContext,
  authToken: string | null
): Promise<DocumentAnalysisReport> {
  const data = await postJson<{ report?: DocumentAnalysisReport }>(
    '/api/analyze/document',
    {
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      fileSizeBytes: doc.fileSizeBytes,
      rawBase64: doc.rawBase64,
      pageImagesBase64: doc.pageImagesBase64,
      extractedPdfText: doc.extractedPdfText,
      pageCount: doc.pageCount,
      embeddedQrPayloads: doc.embeddedQrPayloads,
      claimedCategory: context.claimedCategory === AUTO_CATEGORY ? undefined : clean(context.claimedCategory, 100),
      expectedIssuer: clean(context.expectedIssuer, 140),
      expectedDomain: clean(context.expectedDomain, 200),
    },
    authToken
  );
  if (!data.report) throw new Error('The check finished without a result. Please try again.');
  return data.report;
}

/** Best-effort guess of what a QR payload is, for display before analysis. */
export function describePayload(payload: string): { kind: string; display: string } {
  const p = payload.trim();
  if (/^https?:\/\//i.test(p)) {
    try {
      return { kind: 'Link', display: new URL(p).host };
    } catch {
      return { kind: 'Link', display: p.slice(0, 80) };
    }
  }
  if (/^WIFI:/i.test(p)) return { kind: 'Wi-Fi network', display: /S:([^;]+)/i.exec(p)?.[1] ?? 'Wi-Fi' };
  if (/^BEGIN:VCARD/i.test(p)) return { kind: 'Contact card', display: /FN:([^\n\r]+)/i.exec(p)?.[1] ?? 'vCard' };
  if (/^otpauth(-migration)?:/i.test(p) || /^FIDO:\//i.test(p)) return { kind: 'Sign-in code', display: 'Sign-in code' };
  if (/^(BCD\r?\n|SPC\r?\n)/.test(p)) return { kind: 'Payment request', display: 'Bank transfer code' };
  if (/^MECARD:/i.test(p)) return { kind: 'Contact card', display: /N:([^;]+)/i.exec(p)?.[1] ?? 'Contact card' };
  if (/^(upi|bitcoin|ethereum|lightning|paypal|solana|litecoin|tron|payto|swish|wxp|dogecoin|monero):/i.test(p)) return { kind: 'Payment request', display: p.split(':')[0].toUpperCase() };
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(p)) return { kind: 'Link', display: p.split('/')[0] };
  // EMVCo / NQR merchant codes start with tag 00, length 02, value 01.
  if (/^000201\d{4}/.test(p)) return { kind: 'Payment request', display: 'Merchant payment code' };
  return { kind: 'Text', display: p.slice(0, 80) };
}
