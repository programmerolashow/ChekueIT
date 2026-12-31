/** Checks the person asked for. They use the same allowance and history as the website. */
import { hideSecrets } from '../../../src/server/qrPayload.ts';
import type { DocumentAnalysisReport, UrlAnalysisReport } from '../../../src/types/security.ts';
import { api, loadAccount } from './api.ts';

export interface IssuerResult {
  status: 'valid' | 'invalid' | 'revoked_key' | 'unknown_key';
  organizationName: string | null;
  claims: Record<string, unknown> | null;
}
export type Outcome =
  | { kind: 'url'; subject: string; report: UrlAnalysisReport; saved: boolean }
  | { kind: 'qr'; subject: string; report: UrlAnalysisReport; saved: boolean }
  | { kind: 'document'; subject: string; report: DocumentAnalysisReport; saved: boolean }
  | { kind: 'issuer'; result: IssuerResult };

/** Adds the result to the account's history. The check still stands when that fails. */
async function save(type: 'url' | 'qr' | 'document', subjectTitle: string, report: unknown): Promise<boolean> {
  const ok = await api('/history', { method: 'POST', body: { type, subjectTitle: subjectTitle.slice(0, 240), report } }).then(() => true, () => false);
  void loadAccount().catch(() => undefined);
  return ok;
}

export async function checkLink(url: string): Promise<Outcome> {
  const { report } = await api<{ report: UrlAnalysisReport }>('/check', { method: 'POST', body: { url: url.trim() }, timeoutMs: 90_000 });
  const subject = report.destinationDomain || url;
  return { kind: 'url', subject, report, saved: await save('url', subject, report) };
}

/** Wi-Fi passwords and sign-in secrets inside a code stay in this browser. */
export const withoutSecrets = (payload: string) =>
  /^\s*wifi:/i.test(payload) ? payload.replace(/([:;]P:)((?:\\.|[^;\\])*)/gi, (_m, p: string, v: string) => p + '*'.repeat(Math.min(v.length, 12))) : hideSecrets(payload);

export async function checkQr(payload: string): Promise<Outcome> {
  if (payload.trim().startsWith('CHKV1:')) {
    return { kind: 'issuer', result: (await api<{ result: IssuerResult }>('/issuer-code', { method: 'POST', body: { payload } })).result };
  }
  const { report } = await api<{ report: UrlAnalysisReport }>('/check', { method: 'POST', body: { url: withoutSecrets(payload), source: 'qr' }, timeoutMs: 90_000 });
  const subject = report.payloadDetails ? `QR code: ${report.payloadDetails.label}` : `QR code: ${report.destinationDomain}`;
  return { kind: 'qr', subject, report, saved: await save('qr', subject, report) };
}

export async function checkDocument(file: File): Promise<Outcome> {
  const { processDocumentFile } = await import('../../../src/lib/clientMedia');
  const d = await processDocumentFile(file);
  const { report } = await api<{ report: DocumentAnalysisReport }>('/document', {
    method: 'POST',
    timeoutMs: 180_000,
    body: {
      fileName: d.fileName, mimeType: d.mimeType, fileSizeBytes: d.fileSizeBytes, rawBase64: d.rawBase64, pageImagesBase64: d.pageImagesBase64,
      extractedPdfText: d.extractedPdfText, pageCount: d.pageCount, embeddedQrPayloads: d.embeddedQrPayloads.map(withoutSecrets),
    },
  });
  return { kind: 'document', subject: file.name, report, saved: await save('document', file.name, report) };
}

export async function qrCodesIn(file: File): Promise<string[]> {
  const { extractQrFromImageFile } = await import('../../../src/lib/clientMedia');
  return (await extractQrFromImageFile(file)).payloads;
}

/** Reads QR codes from what is visible in the current tab. The picture stays in this browser. */
export async function qrCodesOnScreen(windowId: number): Promise<string[]> {
  let shot: string;
  try {
    shot = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
  } catch {
    throw new Error('Your browser lets Browser Guard see this page only after you click its icon in the toolbar. Click it on this page and choose "Scan QR codes".');
  }
  const bytes = Uint8Array.from(atob(shot.split(',')[1]!), (c) => c.charCodeAt(0));
  return qrCodesIn(new File([bytes], 'screen.png', { type: 'image/png' }));
}
