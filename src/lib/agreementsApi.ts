/** Client for Agreement Intelligence (/api/analyze/agreement, /api/data/agreements). */
import type { AgreementSummaryRow, AgreementType, SavedAgreementAnalysis } from '../types/agreements';
import { getAuthToken } from './auth';

export type AgreementSubmission =
  | { sourceKind: 'text'; text: string; documentType: AgreementType | null }
  | { sourceKind: 'file'; text: string; fileName: string; pageCount?: number; extraction: { notes: string[]; incomplete: boolean }; documentType: AgreementType | null }
  | { sourceKind: 'url'; url: string; documentType: AgreementType | null };

async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = await getAuthToken();
  if (!token) throw new Error('Your session has expired. Please sign in again.');
  const headers: Record<string, string> = { Accept: 'application/json', Authorization: `Bearer ${token}` };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(path, { method: init.method ?? 'GET', headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
  } catch {
    throw new Error('Network error. Check your connection and try again.');
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    if (res.status === 429 && !data.error) throw new Error('Too many requests. Wait a minute and try again.');
    throw new Error(data.error || `Request failed (HTTP ${res.status}).`);
  }
  return data;
}

export async function analyzeAgreementRequest(body: AgreementSubmission): Promise<SavedAgreementAnalysis> {
  const { documentType, ...rest } = body;
  const { analysis } = await call<{ analysis: SavedAgreementAnalysis }>('/api/analyze/agreement', {
    method: 'POST',
    body: { ...rest, ...(documentType ? { documentType } : {}) },
  });
  return analysis;
}

export async function listAgreementAnalyses(): Promise<AgreementSummaryRow[]> {
  const { analyses } = await call<{ analyses: AgreementSummaryRow[] }>('/api/data/agreements');
  return analyses;
}

export async function getAgreementAnalysis(id: string): Promise<SavedAgreementAnalysis> {
  const { analysis } = await call<{ analysis: SavedAgreementAnalysis }>(`/api/data/agreements/${encodeURIComponent(id)}`);
  return analysis;
}

export async function deleteAgreementAnalysis(id: string): Promise<void> {
  await call(`/api/data/agreements/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
