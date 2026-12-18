/** Sentry, the ChekueIT Assistant (server: src/server/assistant/sentry.ts). */

export type SentryTool = 'check_link' | 'check_identity' | 'check_message';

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
  /** Page where the user can run the full check. */
  page?: 'url' | 'identity' | 'qr' | 'documents' | 'community';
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
