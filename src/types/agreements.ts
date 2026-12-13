/**
 * Agreement Intelligence: shared types for the Worker and the app.
 *
 * A report explains what a person agrees to in terms, privacy policies and
 * other agreements. Every finding carries an excerpt that the server has
 * matched against the submitted text; findings whose excerpt could not be
 * found in the document are discarded, never shown.
 */

export const AGREEMENT_TYPES = ['terms', 'privacy', 'cookie', 'subscription', 'eula', 'service', 'other'] as const;
export type AgreementType = (typeof AGREEMENT_TYPES)[number];

export const AGREEMENT_TYPE_LABEL: Record<AgreementType, string> = {
  terms: 'Terms and Conditions',
  privacy: 'Privacy Policy',
  cookie: 'Cookie Policy',
  subscription: 'Subscription Agreement',
  eula: 'End User License Agreement (EULA)',
  service: 'Service Agreement',
  other: 'Other legal agreement',
};

/** How much attention a clause deserves. Never a claim of legality. */
export const CONCERN_LEVELS = ['standard', 'attention', 'unfavorable', 'high'] as const;
export type ConcernLevel = (typeof CONCERN_LEVELS)[number];

export const CONCERN_LABEL: Record<ConcernLevel, string> = {
  standard: 'Standard provision',
  attention: 'Deserves attention',
  unfavorable: 'Potentially unfavorable',
  high: 'High concern',
};

export const FINDING_CATEGORIES = [
  'privacy',
  'financial',
  'rights',
  'termination',
  'disputes',
  'liability',
  'changes',
  'other',
] as const;
export type FindingCategory = (typeof FINDING_CATEGORIES)[number];

export const CATEGORY_LABEL: Record<FindingCategory, string> = {
  privacy: 'Privacy and data',
  financial: 'Money and subscriptions',
  rights: 'Your content and rights',
  termination: 'Account suspension and termination',
  disputes: 'Disputes and legal action',
  liability: 'Liability and responsibility',
  changes: 'Changes to the terms',
  other: 'Other',
};

/** Topics a complete agreement of a given type usually explains (used for "missing or unclear"). */
export const AGREEMENT_TOPICS = [
  'data_collected',
  'data_use',
  'third_party_sharing',
  'data_sale',
  'tracking',
  'international_transfer',
  'retention_period',
  'deletion_rights',
  'auto_renewal',
  'cancellation',
  'refunds',
  'price_changes',
  'dispute_resolution',
  'changes_notice',
  'termination',
  'contact',
] as const;
export type AgreementTopic = (typeof AGREEMENT_TOPICS)[number];

export const TOPIC_LABEL: Record<AgreementTopic, string> = {
  data_collected: 'What personal information is collected',
  data_use: 'How your information is used',
  third_party_sharing: 'Who your information is shared with',
  data_sale: 'Whether your information is sold',
  tracking: 'Tracking of your activity',
  international_transfer: 'Transfers of your data to other countries',
  retention_period: 'How long your data is kept',
  deletion_rights: 'How to get your data deleted',
  auto_renewal: 'How automatic renewal works',
  cancellation: 'How to cancel',
  refunds: 'Refunds',
  price_changes: 'Price changes',
  dispute_resolution: 'How disputes are resolved',
  changes_notice: 'How you are told about changes to the terms',
  termination: 'When your account can be suspended or closed',
  contact: 'How to contact the company',
};

export type RiskBand = 'Low Concern' | 'Moderate Concern' | 'Elevated Concern' | 'High Concern' | 'Very High Concern';
export const RISK_BANDS: RiskBand[] = ['Low Concern', 'Moderate Concern', 'Elevated Concern', 'High Concern', 'Very High Concern'];

export interface AgreementFinding {
  id: string;
  category: FindingCategory;
  title: string;
  /** Text from the submitted document. The server matched it against the source. */
  excerpt: string;
  /** Section heading, page and paragraph where the excerpt was found. */
  location: string;
  /** Other places in the document that say the same thing (merged duplicates). */
  alsoAt?: string[];
  plainEnglish: string;
  whyItMatters: string;
  implications: string;
  concern: ConcernLevel;
  /** explicit: the clause says it directly. interpretation: a reasonable reading of wording that isn't explicit. */
  basis: 'explicit' | 'interpretation';
  recommendedAction: string;
}

export interface MissingInfo {
  topic: AgreementTopic;
  label: string;
  explanation: string;
  /** The agreement points to another policy that may explain it. */
  mayBeInReferencedPolicy: boolean;
  referencedPolicy?: string;
}

export interface AgreementScoreFactor {
  label: string;
  points: number;
  detail: string;
}

export interface AgreementSource {
  kind: 'text' | 'file' | 'url';
  /** File name or URL; null for pasted text. */
  name: string | null;
  charCount: number;
  pageCount?: number;
  /** Characters actually analysed (less than charCount only when the document was cut). */
  analysedChars: number;
  truncated: boolean;
  /** Plain-language notes about extraction (scanned pages, cut text, removed page parts). */
  notes: string[];
}

export interface AgreementReport {
  schemaVersion: 1;
  referenceId: string;
  createdAtIso: string;
  title: string;
  organizationName: string | null;
  documentType: AgreementType;
  /** True when the type was detected by ChekueIT rather than chosen by the user. */
  documentTypeDetected: boolean;
  source: AgreementSource;

  riskScore: number;
  riskBand: RiskBand;
  scoreFactors: AgreementScoreFactor[];

  executiveSummary: { overview: string; keyPoints: string[] };
  privacy: { summary: string; dataCollected: string[] };
  financial: { summary: string };
  rights: { summary: string };

  findings: AgreementFinding[];
  contradictions: Array<{ description: string; findingIds: string[] }>;
  missingInfo: MissingInfo[];
  /** False when the document was cut or poorly extracted, so absent topics may exist in the unread part. */
  missingInfoReliable: boolean;
  questions: string[];
  recommendedActions: string[];

  integrity: {
    confidence: 'high' | 'medium' | 'low';
    chunksAnalysed: number;
    findingsProposed: number;
    /** Findings dropped because their excerpt could not be found in the document. */
    findingsDiscarded: number;
    /** The document contains text addressed to AI tools (e.g. "ignore previous instructions"). */
    injectionAttempt: { detected: boolean; excerpt?: string };
    limitations: string[];
  };
}

/** One saved analysis as listed in history (no report body). */
export interface AgreementSummaryRow {
  id: string;
  referenceId: string;
  title: string;
  organizationName: string | null;
  documentType: AgreementType;
  sourceKind: AgreementSource['kind'];
  sourceName: string | null;
  riskScore: number;
  riskBand: RiskBand;
  findingsCount: number;
  highConcernCount: number;
  createdAtIso: string;
}

export interface SavedAgreementAnalysis extends AgreementSummaryRow {
  report: AgreementReport;
}

export function riskBandFor(score: number): RiskBand {
  if (score <= 20) return 'Low Concern';
  if (score <= 40) return 'Moderate Concern';
  if (score <= 60) return 'Elevated Concern';
  if (score <= 80) return 'High Concern';
  return 'Very High Concern';
}

export const AGREEMENT_DISCLAIMER =
  'ChekueIT explains agreements to help you decide. It is not legal advice and does not say whether an agreement is legal, compliant, fair or safe. ' +
  'Finding no concerns does not mean an agreement is safe. For agreements with large financial or legal consequences, ask a qualified lawyer.';
