/** Client for the Issuer Verification Network (organisation portal + admin review). */
import { getAuthToken } from './auth';
import { adminApi } from './adminApi';
import type { ProcessedDocumentClientResult } from './clientMedia';
import type { IssuerDefinition, IssuerProfileRow, IssuerResult, IssuerSigningKeyRow } from '../types/issuer';
import type { DocumentAnalysisReport } from '../types/security';

export class IssuerApiError extends Error {
  constructor(message: string, public field?: string) {
    super(message);
  }
}

async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = await getAuthToken();
  if (!token) throw new IssuerApiError('Your session has expired. Please sign in again.');
  const res = await fetch(path, {
    method: init.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; field?: string };
  if (!res.ok) throw new IssuerApiError(data.error || `Request failed (HTTP ${res.status}).`, data.field);
  return data;
}

export interface IssuerPortalData {
  organization: { id: string; name: string; verificationStatus: string; role: 'owner' | 'analyst' | 'viewer' | 'admin' };
  profiles: IssuerProfileRow[];
  keys: IssuerSigningKeyRow[];
  activity: {
    last30Days: Partial<Record<IssuerResult, number>>;
    daily: Array<{ day: string; count: number }>;
    recent: Array<{ id: string; result: IssuerResult; channel: 'app' | 'api' | 'test' | 'qr' | 'public'; profileName: string | null; createdAtIso: string }>;
  };
}

const base = (orgId: string) => `/api/data/issuer/orgs/${encodeURIComponent(orgId)}`;

export const issuerApi = {
  load: (orgId: string) => call<IssuerPortalData>(base(orgId)),
  createProfile: (orgId: string, p: { name: string; documentCategory: string; definition: IssuerDefinition }) =>
    call<{ profile: IssuerProfileRow }>(`${base(orgId)}/profiles`, { method: 'POST', body: p }),
  updateProfile: (orgId: string, id: string, p: { name: string; documentCategory: string; definition: IssuerDefinition }) =>
    call<{ profile: IssuerProfileRow }>(`${base(orgId)}/profiles/${id}`, { method: 'PUT', body: p }),
  submitProfile: (orgId: string, id: string) => call<{ profile: IssuerProfileRow }>(`${base(orgId)}/profiles/${id}/submit`, { method: 'POST' }),
  deleteProfile: (orgId: string, id: string) => call<{ ok: true }>(`${base(orgId)}/profiles/${id}`, { method: 'DELETE' }),
  registerKey: (orgId: string, k: { publicJwk: unknown; label?: string; kid?: string }) =>
    call<{ key: IssuerSigningKeyRow }>(`${base(orgId)}/keys`, { method: 'POST', body: k }),
  setKeyStatus: (orgId: string, id: string, status: IssuerSigningKeyRow['status'], reason?: string) =>
    call<{ key: IssuerSigningKeyRow }>(`${base(orgId)}/keys/${id}`, { method: 'PATCH', body: { status, reason } }),
  /** Runs the document pipeline with the DRAFT rules. Nothing is saved to history. */
  testProfile: (orgId: string, profileId: string, doc: ProcessedDocumentClientResult) =>
    call<{ report: DocumentAnalysisReport }>('/api/analyze/document', {
      method: 'POST',
      body: {
        fileName: doc.fileName,
        mimeType: doc.mimeType,
        fileSizeBytes: doc.fileSizeBytes,
        rawBase64: doc.rawBase64,
        pageImagesBase64: doc.pageImagesBase64,
        extractedPdfText: doc.extractedPdfText,
        pageCount: doc.pageCount,
        embeddedQrPayloads: doc.embeddedQrPayloads,
        issuerTestProfileId: profileId,
        issuerTestOrgId: orgId,
      },
    }),
};

export type AdminIssuerProfile = IssuerProfileRow & { organizationStatus: string; activeKeys: number; uses: number };

export const adminIssuerApi = {
  list: (status?: string) => adminApi<{ profiles: AdminIssuerProfile[] }>(`/issuer-profiles${status ? `?status=${status}` : ''}`),
  review: (id: string, decision: 'approve' | 'reject' | 'suspend' | 'reinstate', reason: string, updatedAtIso: string, staffNote = '') =>
    adminApi<{ profile: IssuerProfileRow }>(`/issuer-profiles/${id}/review`, { method: 'POST', body: { decision, reason, updatedAtIso, staffNote } }),
};

/**
 * Creates an Ed25519 key pair IN THE BROWSER. The private key is returned to
 * the caller for download and is never sent to ChekueIT.
 */
export async function generateIssuerKeyPair(): Promise<{ publicJwk: JsonWebKey; privateJwk: JsonWebKey }> {
  const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const [publicJwk, privateJwk] = await Promise.all([
    crypto.subtle.exportKey('jwk', pair.publicKey),
    crypto.subtle.exportKey('jwk', pair.privateKey),
  ]);
  return { publicJwk: { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x }, privateJwk };
}
