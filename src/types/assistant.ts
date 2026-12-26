/** Sentry, the ChekueIT Assistant (server: src/server/assistant/sentry.ts). */

export type SentryTool = 'check_link' | 'check_identity' | 'check_message' | 'my_security';

/** A check Sentry actually ran, rendered as a card. Built from the service's own report. */
export interface SentryToolResult {
  tool: SentryTool;
  /** What was checked, as shown to the user. */
  input: string;
  ok: boolean;
  error?: string;
  verdict?: string;
  tone?: 'low' | 'moderate' | 'elevated' | 'high' | 'critical' | 'neutral';
  score?: number;
  summary?: string;
  findings?: string[];
  nextSteps?: string[];
  referenceId?: string;
  /** Where a checked link ends, or why that is unknown. */
  leadsTo?: string;
  redirects?: string[];
  official?: { organisation: string; url: string; page: { url: string; label: string } | null; note: string | null; evidence: string[] } | null;
  /** True when the check looked for an official website and could not verify one. */
  noOfficialFound?: boolean;
  /** Page where the user can run the full check. */
  page?: 'url' | 'identity' | 'qr' | 'documents' | 'community' | 'security';
}

export interface SentryMessage {
  id?: string;
  role: 'user' | 'assistant';
  content: string;
  toolResults: SentryToolResult[];
  followups?: string[];
  createdAtIso?: string;
}

export interface SentryConversationSummary {
  id: string;
  title: string;
  channel: 'web' | 'whatsapp';
  updatedAtIso: string;
}
