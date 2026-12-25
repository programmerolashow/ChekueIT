/**
 * What ChekueIT needs from any document intelligence provider. Provider names,
 * endpoints and field names stay inside that provider's own file (veryfi.ts).
 */
export interface DocumentIntelligenceInput {
  bytes: Uint8Array;
  mimeType: string;
}

export interface ProviderField {
  key: 'document_type' | 'provider' | 'amount' | 'currency' | 'date' | 'reference' | 'sender' | 'recipient' | 'account' | 'description';
  value: string;
}

/**
 * tampering: evidence the file or its text was altered. Raises the risk.
 * context: worth knowing, but normal for genuine receipts. Never raises it.
 */
export interface ProviderSignal {
  kind: 'tampering' | 'context';
  title: string;
  detail: string;
  severity: 'low' | 'medium' | 'high';
  impact: number;
}

export interface ProviderResult {
  fields: ProviderField[];
  /** included: the provider returned a fraud analysis. not_included: it did not, so nothing was checked. */
  fraudAnalysis: 'included' | 'not_included';
  signals: ProviderSignal[];
  /** The provider's copy of the file was deleted after reading. */
  deleted: boolean;
}

export interface DocumentIntelligenceProvider {
  id: string;
  name: string;
  configured(): boolean;
  analyze(input: DocumentIntelligenceInput): Promise<ProviderResult>;
}
