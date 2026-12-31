/**
 * Issuer Verification Network: shared types for profiles (what an approved
 * organisation teaches ChekueIT about its documents) and the evidence the
 * engine produces when a document claims to come from that organisation.
 */

export type RuleSeverity = 'info' | 'warning' | 'critical';

export interface IssuerField {
  /** Stable machine key, e.g. "amount". */
  key: string;
  /** Label as printed on the document, e.g. "Amount". */
  label: string;
  /** Other labels the issuer uses for the same field. */
  aliases: string[];
  required: boolean;
  /** Claim name inside the issuer's signed QR token that must equal this field. */
  signedClaim?: string;
}

export interface IssuerVariant {
  name: string;
  /** Text that only appears on this layout version (e.g. "Receipt v2"). */
  marker: string;
}

export type IssuerRule =
  | { id: string; kind: 'field_pattern'; field: string; pattern: string; severity: RuleSeverity; description: string }
  | { id: string; kind: 'value_in_list'; field: string; values: string[]; severity: RuleSeverity; description: string }
  | { id: string; kind: 'text_present'; text: string; severity: RuleSeverity; description: string }
  | { id: string; kind: 'signed_qr_required'; severity: RuleSeverity; description: string };

export type IssuerRuleKind = IssuerRule['kind'];

export interface IssuerDefinition {
  /** Names the issuer appears under on its documents. */
  aliases: string[];
  /** Official domains (used for identity and URL checks). */
  domains: string[];
  fields: IssuerField[];
  variants: IssuerVariant[];
  rules: IssuerRule[];
}

export type IssuerProfileStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'suspended';

export interface IssuerProfileRow {
  id: string;
  orgId: string;
  organizationName?: string;
  name: string;
  documentCategory: string;
  definition: IssuerDefinition;
  status: IssuerProfileStatus;
  approvedDefinition: IssuerDefinition | null;
  approvedDocumentCategory: string | null;
  /** The approved copy is in use, also while a newer draft is edited or reviewed. */
  isLive: boolean;
  approvedVersion: number;
  approvedAtIso: string | null;
  reviewReason: string | null;
  submittedAtIso: string | null;
  updatedAtIso: string;
  /** True when the draft differs from what is approved and live. */
  hasUnapprovedChanges: boolean;
}

export interface IssuerSigningKeyRow {
  id: string;
  kid: string;
  alg: 'EdDSA' | 'ES256';
  fingerprint: string;
  label: string | null;
  /** Retired: signs nothing new, printed codes stay valid. Revoked: every code fails. */
  status: 'active' | 'retired' | 'revoked';
  revokeReason: string | null;
  createdAtIso: string;
  publicJwk: Record<string, string>;
}

/** Evidence classes, strongest first. */
export const ISSUER_RESULTS = [
  'issuer_confirmed',
  'signature_valid',
  'pattern_matched',
  'inconclusive',
  'suspicious_indicators',
  'tampering_detected',
  'issuer_verification_failed',
] as const;
export type IssuerResult = (typeof ISSUER_RESULTS)[number];

export const ISSUER_RESULT_LABEL: Record<IssuerResult, string> = {
  issuer_confirmed: 'Issuer confirmed',
  signature_valid: 'Digital signature valid',
  pattern_matched: 'Issuer pattern matched',
  inconclusive: 'Inconclusive',
  suspicious_indicators: 'Suspicious indicators detected',
  tampering_detected: 'Tampering detected',
  issuer_verification_failed: 'Issuer verification failed',
};

/** Which kind of evidence a check provides. Visual/structural is never proof. */
export type EvidenceLayer = 'structural' | 'cryptographic' | 'authoritative';

export interface IssuerCheck {
  id: string;
  label: string;
  layer: EvidenceLayer;
  outcome: 'pass' | 'fail' | 'not_checked';
  severity: RuleSeverity;
  detail: string;
}

export type SignatureStatus = 'valid' | 'invalid' | 'unknown_key' | 'revoked_key' | 'revoked_document' | 'malformed' | 'absent';

export interface IssuerEvaluation {
  result: IssuerResult;
  headline: string;
  explanation: string;
  matchedBy: 'signed_qr' | 'expected_issuer' | 'document_text' | 'test' | 'none';
  claimedIssuer?: string;
  profileId?: string;
  profileName?: string;
  profileVersion?: number;
  orgId?: string;
  organizationName?: string;
  documentCategory?: string;
  variant?: string;
  signature: {
    status: SignatureStatus;
    kid?: string;
    alg?: string;
    /** Claims the issuer signed. Shown so the reader can compare with the document. */
    claims?: Record<string, string>;
  };
  checks: IssuerCheck[];
  /** Plain statements of what this evaluation actually established. */
  verified: string[];
  /** Plain statements of what it did not establish. */
  notVerified: string[];
}

/** Prefix of an issuer-signed QR payload: CHKV1:<compact JWS>. */
export const SIGNED_QR_PREFIX = 'CHKV1:';
