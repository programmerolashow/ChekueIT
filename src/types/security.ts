import type { Destination } from '../shared/destination.ts';
import type { IssuerEvaluation } from './issuer.ts';
export type RiskClassification =
  | 'Low Risk'
  | 'Moderate Risk'
  | 'Elevated Risk'
  | 'High Risk'
  | 'Critical Risk';

export type VerificationStatus =
  | 'VERIFIED'
  | 'SAFE INDICATORS'
  | 'SUSPICIOUS'
  | 'HIGH RISK'
  | 'UNVERIFIED'
  | 'ANALYSIS FAILED';

export type UserRole = 'user' | 'business' | 'admin';

export type VerificationType = 'document' | 'qr' | 'url';

export interface ScoreFactor {
  factor: string;
  category: string;
  impact: number;
  severity: 'info' | 'low' | 'medium' | 'high' | 'critical';
  evidence: string;
}

export interface RedirectHop {
  step: number;
  url: string;
  statusCode: number;
  host: string;
  resolvedIp?: string;
}

export interface TlsInspection {
  checked: boolean;
  valid: boolean;
  issuer?: string;
  subject?: string;
  validFrom?: string;
  validTo?: string;
  daysRemaining?: number;
  protocol?: string;
  error?: string;
}

export interface ThreatProviderResult {
  provider: string;
  configured: boolean;
  /** `unknown`: provider answered but holds no record (e.g. VirusTotal 404). Not evidence of safety. */
  status: 'clean' | 'malicious' | 'suspicious' | 'unknown' | 'unavailable' | 'unconfigured';
  details: string;
  cached?: boolean;
  checkedAt: string;
}

export interface ContextMismatchResult {
  intendedPurpose: string;
  expectedDomain?: string;
  destinationDomain: string;
  matchAssessment: 'aligned' | 'unverified_mismatch' | 'deceptive_mismatch' | 'not_applicable';
  explanation: string;
  credentialHarvestingRisk: boolean;
}

export interface UrlForensicSignals {
  isShortener: boolean;
  hasPunycode: boolean;
  hasUnicodeHomoglyph: boolean;
  hasIpLiteral: boolean;
  hasCredentialAtSymbol: boolean;
  subdomainCount: number;
  suspiciousTld: boolean;
  suspiciousParams: string[];
  usesHttps: boolean;
  pageTitle?: string;
  hasPasswordField?: boolean;
  sensitiveInputSignals: string[];
  externalFormActions: string[];
  domainAgeDays?: number | null;
  registrar?: string;
  /** Brand imitation found by src/server/identity/lookalike.ts (evidence, not proof). */
  lookalike?: {
    brand: string;
    officialDomains: string[];
    kind: 'homoglyph' | 'typosquat' | 'combosquat' | 'brand_in_subdomain' | 'wrong_suffix';
    host: string;
    evidence: string;
    strength: 'high' | 'medium';
  } | null;
  /** An organisation whose own web address appears in the path of this unrelated website. */
  brandInPath?: string | null;
}

export interface UrlAnalysisReport {
  referenceId: string;
  timestamp: string;
  inputUrl: string;
  finalUrl: string;
  destinationDomain: string;
  payloadType: 'url' | 'payment_uri' | 'text' | 'wifi' | 'vcard' | 'other';
  riskScore: number;
  riskClassification: RiskClassification;
  verificationStatus: VerificationStatus;
  /** Plain-language QR verdict (src/server/qrPayload.ts). "No known threats" never means "safe". */
  qrVerdict?: 'no_known_threats' | 'suspicious_destination' | 'known_malicious' | 'redirect_needs_inspection' | 'unsupported_payload' | 'unable_to_verify';
  /** Parsed non-link payload (Wi-Fi, NQR merchant code, contact, payment URI ...). */
  payloadDetails?: { kind: string; label: string; fields: Array<{ label: string; value: string }>; notes: string[] };
  summary: string;
  ssrfBlocked: boolean;
  ssrfReason?: string;
  redirectChain: RedirectHop[];
  /** The link sent us back to an address it had already used. */
  redirectLoop?: boolean;
  tls: TlsInspection;
  forensics: UrlForensicSignals;
  threatIntel: ThreatProviderResult[];
  /** How many providers returned a usable verdict (clean/suspicious/malicious). */
  intelCoverage?: { answered: number; total: number };
  contextMismatch?: ContextMismatchResult;
  scoreFactors: ScoreFactor[];
  recommendedActions: string[];
  aiReasoning?: string;
  /** Where it leads and the safe way there (src/shared/destination.ts). Missing on older reports. */
  destination?: Destination;
  /** HMAC issued by the ChekueIT server; required to publish a share link. */
  serverSignature?: string;
}

export interface ExtractedDocumentField {
  label: string;
  value: string;
  confidence: 'high' | 'medium' | 'low';
}

export interface DocumentInconsistency {
  title: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  description: string;
}

export interface AuthoritativeMatchInfo {
  matched: boolean;
  recordId?: string;
  organizationName?: string;
  /** Names can be written in several ways, so issuers are compared by this. */
  orgId?: string;
  /** The registry could not be read, so nothing is known either way. */
  lookupFailed?: boolean;
  /** True when the issuing organisation has been verified by a ChekueIT admin. */
  issuerVerified?: boolean;
  /** Records for this hash held by organisations that are NOT verified (never trusted). */
  unverifiedIssuerClaims?: number;
  status?: 'active' | 'revoked';
  referenceNumber?: string;
  issuedDate?: string;
}

/** A second reading by an outside provider. One evidence source, never the verdict. */
export interface DocumentIntelligenceReport {
  provider: string;
  /** unavailable: not set up. failed: no usable answer. */
  status: 'completed' | 'failed' | 'unavailable';
  fields: Array<{ key: string; label: string; value: string }>;
  /** not_included: the provider's account has no fraud analysis, so nothing was checked. */
  fraudAnalysis: 'included' | 'not_included' | 'not_run';
  signals: Array<{ kind: 'tampering' | 'context'; title: string; detail: string; severity: 'low' | 'medium' | 'high'; impact: number }>;
  /** Whether ChekueIT's own reading shows the same value. */
  comparison: Array<{ label: string; value: string; agrees: boolean }>;
  limitations: string[];
  checkedAt: string;
}

export interface DocumentAnalysisReport {
  referenceId: string;
  timestamp: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  sha256Hash: string;
  /**
   * exact_file: the fingerprinted file itself was analysed.
   * client_rendered_pdf: PDF pages were rendered in the submitter's browser, so
   * only a registry record of the file can make the document verified.
   */
  inputBinding?: 'exact_file' | 'client_rendered_pdf';
  pageCount: number;
  detectedCategory: string;
  claimedCategory?: string;
  expectedIssuer?: string;
  riskScore: number;
  riskClassification: RiskClassification;
  verificationStatus: VerificationStatus;
  summary: string;
  ocrText: string;
  extractedFields: ExtractedDocumentField[];
  inconsistencies: DocumentInconsistency[];
  editingIndicators: string[];
  embeddedUrls: string[];
  embeddedQrPayloads: string[];
  qrAnalyses: UrlAnalysisReport[];
  authoritativeMatch: AuthoritativeMatchInfo;
  duplicateIndicator: {
    detected: boolean;
    details: string;
  };
  scoreFactors: ScoreFactor[];
  recommendedActions: string[];
  aiForensicNotes: string;
  /** What this check could not establish. Absent on reports made before 2027. */
  limitations?: string[];
  /** Issuer Verification Network evidence, when a claimed issuer or issuer code was found. */
  issuerVerification?: IssuerEvaluation;
  /** Present only when an outside provider was asked. */
  documentIntelligence?: DocumentIntelligenceReport;
  /** HMAC issued by the ChekueIT server; required to publish a share link. */
  serverSignature?: string;
}

export interface UnifiedVerificationRecord {
  id: string;
  referenceId: string;
  ownerUid: string;
  orgId?: string;
  type: VerificationType;
  subjectTitle: string;
  riskScore: number;
  riskClassification: RiskClassification;
  verificationStatus: VerificationStatus;
  summary: string;
  reportPayload: UrlAnalysisReport | DocumentAnalysisReport;
  createdAtIso: string;
  /** Only set on records loaded from a public share link. */
  sharedIntegrity?: 'server_signed' | 'legacy_unverified';
  /** What became known after the shared report was made. Only on share links. */
  sharedUpdate?: 'issuer_revoked' | 'confirmed_scam' | null;
}

export interface ProviderHealthInfo {
  id: string;
  name: string;
  category: 'threat_intel' | 'domain_intel' | 'ai_engine' | 'payments' | 'email' | 'platform';
  configured: boolean;
  mode: string;
  description: string;
  cacheEntries: number;
  /** Populated by live probes (GET /api/providers?probe=1). */
  health?: 'operational' | 'degraded' | 'down' | 'not_configured';
  detail?: string;
  latencyMs?: number;
  httpStatus?: number;
  checkedAt?: string;
}

export type BulkItemStatus = 'pending' | 'processing' | 'completed' | 'failed';

export interface BulkVerificationItem {
  id: string;
  title: string;
  kind: 'document' | 'url';
  status: BulkItemStatus;
  error?: string;
  record?: UnifiedVerificationRecord;
}

export interface BulkVerificationJob {
  id: string;
  label: string;
  kind: 'document' | 'url';
  startedAtIso: string;
  status: 'running' | 'completed' | 'completed_with_errors';
  items: BulkVerificationItem[];
}

