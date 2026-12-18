/**
 * Shared types for ChekueIT intelligence reports stored in `intel_analyses`
 * (conversations now; recruitment, identity and media next).
 */

export const INTEL_KINDS = ['conversation', 'recruitment', 'identity', 'media'] as const;
export type IntelKind = (typeof INTEL_KINDS)[number];

/** Where a piece of evidence comes from. Community allegations are never promoted to facts. */
export type EvidenceSource = 'ai' | 'pattern' | 'url_intel' | 'search' | 'community' | 'breach_provider' | 'metadata';

export interface IntelSummaryRow {
  id: string;
  kind: IntelKind;
  referenceId: string;
  title: string;
  riskScore: number;
  classification: string;
  findingsCount: number;
  createdAtIso: string;
}

/* ------------------------------------------------------------ Conversations */

export const SCAM_TECHNIQUES = [
  'social_engineering',
  'pressure_tactics',
  'romance',
  'investment_crypto',
  'advance_fee',
  'fake_giveaway',
  'impersonation',
  'payment_request',
  'sensitive_info_request',
  'suspicious_link',
  'threats_urgency',
  'unrealistic_reward',
  'platform_move',
  'account_takeover',
] as const;
export type ScamTechnique = (typeof SCAM_TECHNIQUES)[number];

export const TECHNIQUE_LABEL: Record<ScamTechnique, string> = {
  social_engineering: 'Social engineering',
  pressure_tactics: 'Emotional pressure',
  romance: 'Romance scam pattern',
  investment_crypto: 'Investment or crypto scheme',
  advance_fee: 'Advance-fee request',
  fake_giveaway: 'Fake giveaway or promotion',
  impersonation: 'Impersonation',
  payment_request: 'Payment request',
  sensitive_info_request: 'Request for OTP, PIN or password',
  suspicious_link: 'Suspicious link or attachment',
  threats_urgency: 'False urgency or threats',
  unrealistic_reward: 'Unrealistic reward',
  platform_move: 'Moving to another app',
  account_takeover: 'Account takeover attempt',
};

export const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const SEVERITY_LABEL: Record<Severity, string> = { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' };

export interface ChatMessage {
  /** 1-based position in the conversation. */
  n: number;
  sender: string;
  time: string | null;
  text: string;
}

export interface ConversationIndicator {
  id: string;
  technique: ScamTechnique;
  severity: Severity;
  title: string;
  /** Message number the excerpt was found in (server-verified). */
  messageN: number;
  sender: string;
  excerpt: string;
  explanation: string;
  consequence: string;
  source: Extract<EvidenceSource, 'ai'>;
}

/** Deterministic matches (OTP/PIN requests, account numbers, wallets...): a second opinion, not AI. */
export interface PatternSignal {
  kind: 'otp_pin_password' | 'bank_account' | 'crypto_wallet' | 'gift_card' | 'urgency' | 'link';
  label: string;
  messageN: number;
  match: string;
  source: Extract<EvidenceSource, 'pattern'>;
}

export type TimelineKind =
  | 'first_warning'
  | 'escalation'
  | 'sensitive_request'
  | 'payment_request'
  | 'link_shared'
  | 'platform_move'
  | 'pattern_change'
  | 'threat';

export const TIMELINE_LABEL: Record<TimelineKind, string> = {
  first_warning: 'First warning sign',
  escalation: 'Pressure increases',
  sensitive_request: 'Sensitive information requested',
  payment_request: 'Money requested',
  link_shared: 'Link shared',
  platform_move: 'Asked to move to another app',
  pattern_change: 'Change in how they write',
  threat: 'Threat or ultimatum',
};

export interface TimelineEvent {
  messageN: number;
  kind: TimelineKind;
  description: string;
}

export interface LinkCheck {
  url: string;
  messageN: number;
  /** From the ChekueIT URL engine; null when the check could not run. */
  riskScore: number | null;
  riskClassification: string | null;
  verificationStatus: string | null;
  summary: string;
  source: Extract<EvidenceSource, 'url_intel'>;
}

export type ConversationClassification = 'Low Risk' | 'Some Warning Signs' | 'Suspicious' | 'High Risk' | 'Critical Risk';

export interface ConversationReport {
  schemaVersion: 1;
  kind: 'conversation';
  referenceId: string;
  createdAtIso: string;
  title: string;
  input: {
    method: 'text' | 'screenshots' | 'export';
    platform: string | null;
    messageCount: number;
    participants: string[];
    /** Messages were read from screenshots by AI (may contain reading errors). */
    transcribed: boolean;
    truncated: boolean;
    notes: string[];
  };
  riskScore: number;
  classification: ConversationClassification;
  scoreFactors: Array<{ label: string; points: number; detail: string }>;
  summary: string;
  likelyScheme: string | null;
  indicators: ConversationIndicator[];
  patternSignals: PatternSignal[];
  timeline: TimelineEvent[];
  links: LinkCheck[];
  nextSteps: string[];
  /** The conversation the indicators refer to (needed to show context). */
  messages: ChatMessage[];
  integrity: {
    confidence: 'high' | 'medium' | 'low';
    indicatorsProposed: number;
    indicatorsDiscarded: number;
    injectionAttempt: boolean;
    limitations: string[];
  };
}

export function conversationClassFor(score: number): ConversationClassification {
  if (score <= 20) return 'Low Risk';
  if (score <= 40) return 'Some Warning Signs';
  if (score <= 60) return 'Suspicious';
  if (score <= 80) return 'High Risk';
  return 'Critical Risk';
}

export const CONVERSATION_DISCLAIMER =
  'ChekueIT looks for scam patterns in the conversation. It does not prove that anyone is a scammer, and a low score does not prove a conversation is safe. ' +
  'Never share OTPs, PINs or passwords, and confirm any request for money through a channel you already trust.';
