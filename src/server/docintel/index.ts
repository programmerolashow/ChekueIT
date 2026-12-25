/**
 * Document intelligence: a second, independent reading of receipts, invoices
 * and bills, used as one evidence source next to Gemini and ChekueIT's checks.
 * To change provider, implement DocumentIntelligenceProvider and swap it here.
 */
import type { DocumentIntelligenceReport, ExtractedDocumentField, ScoreFactor } from '../../types/security.ts';
import type { DocumentIntelligenceInput, DocumentIntelligenceProvider, ProviderField } from './types.ts';
import { veryfi } from './veryfi.ts';

const provider: DocumentIntelligenceProvider = veryfi;

const FINANCIAL = /\b(receipts?|invoices?|bills?|payments?|transactions?|transfers?|statements?|pos|debit|credit|remittance|purchase order|financial)\b/i;
/** Only money documents go to the provider. Certificates, IDs and letters never do. */
export const isFinancialDocument = (category: string | undefined) => FINANCIAL.test((category ?? '').replace(/[_-]+/g, ' '));

const LABEL: Record<ProviderField['key'], string> = {
  document_type: 'Document type', provider: 'Bank or business', amount: 'Amount', currency: 'Currency', date: 'Date', reference: 'Reference',
  sender: 'Sender', recipient: 'Recipient', account: 'Account number', description: 'Description',
};

const amounts = (s: string) => [...s.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => Number(m[0].replace(/,/g, ''))).filter((n) => Number.isFinite(n));
const compact = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Does the text ChekueIT read itself contain the provider's value? A difference is a reading problem, not fraud. */
function compare(fields: ProviderField[], ocrText: string, own: ExtractedDocumentField[]): DocumentIntelligenceReport['comparison'] {
  const text = `${ocrText}\n${own.map((f) => f.value).join('\n')}`;
  if (!compact(text)) return [];
  const out: DocumentIntelligenceReport['comparison'] = [];
  for (const f of fields) {
    let agrees: boolean;
    if (f.key === 'amount') agrees = amounts(text).includes(amounts(f.value)[0]);
    else if (f.key === 'reference' || f.key === 'account') agrees = compact(text).includes(compact(f.value));
    else continue;
    out.push({ label: LABEL[f.key], value: f.value, agrees });
  }
  return out;
}

export async function runDocumentIntelligence(input: DocumentIntelligenceInput, use: DocumentIntelligenceProvider = provider): Promise<DocumentIntelligenceReport> {
  const base = { provider: use.name, fields: [], fraudAnalysis: 'not_run' as const, signals: [], comparison: [], limitations: [] as string[], checkedAt: new Date().toISOString() };
  if (!use.configured()) return { ...base, status: 'unavailable', limitations: [`${use.name} is not set up, so it did not check this document.`] };
  try {
    const r = await use.analyze(input);
    const limitations = [
      r.fraudAnalysis === 'included'
        ? `${use.name}'s manipulation analysis can miss edits and can flag genuine files.`
        : `${use.name} read the text only. Its manipulation analysis did not run on this document.`,
      ...(r.fields.length ? [] : [`${use.name} could not read any details from this document.`]),
      ...(r.deleted ? [] : [`${use.name}'s copy of the file could not be deleted automatically.`]),
    ];
    return { ...base, status: 'completed', fields: r.fields.map((f) => ({ label: LABEL[f.key], key: f.key, value: f.value })), fraudAnalysis: r.fraudAnalysis, signals: r.signals, limitations };
  } catch (err) {
    // The reason only: never the document or its contents.
    console.error(`[docintel] ${use.id} failed:`, err instanceof Error ? err.message.slice(0, 80) : 'unknown');
    return { ...base, status: 'failed', limitations: [`${use.name} did not finish, so its checks are not part of this result.`] };
  }
}

/** Adds the comparison and returns what counts towards the score. */
export function applyDocumentIntelligence(r: DocumentIntelligenceReport, ocrText: string, own: ExtractedDocumentField[]): ScoreFactor[] {
  r.comparison = compare(r.fields as ProviderField[], ocrText, own);
  return r.signals
    .filter((s) => s.kind === 'tampering' && s.impact > 0)
    .map((s) => ({ factor: s.title, category: 'Document Intelligence', impact: s.impact, severity: s.severity, evidence: s.detail }));
}
