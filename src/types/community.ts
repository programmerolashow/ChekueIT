/** Community Scam Reporting Network (server: src/worker/communityRoutes.ts, adminRoutes.ts). */

export const REPORT_CATEGORY_LABEL: Record<string, string> = {
  suspicious_url: 'Suspicious link',
  fake_website: 'Fake website',
  phone_number: 'Scam phone number',
  scam_message: 'Scam message',
  fake_job: 'Fake job offer',
  email_address: 'Suspicious email address',
  impersonation: 'Impersonating account',
  payment_request: 'Fraudulent payment request',
  qr_code: 'Suspicious QR code',
  fake_business: 'Fake business or organisation',
  fake_document: 'Fake document',
};

export const REPORT_STATUS_LABEL: Record<string, string> = {
  submitted: 'Awaiting review',
  needs_info: 'More information needed',
  approved: 'Approved',
  rejected: 'Not accepted',
  duplicate: 'Duplicate',
  escalated: 'Escalated',
};

export const INDICATOR_STATUS_LABEL: Record<string, string> = {
  unreviewed: 'Unreviewed',
  corroborated: 'Reported by several people',
  confirmed: 'Confirmed scam',
  rejected: 'Not a scam',
};

export const KIND_LABEL: Record<string, string> = {
  url: 'Link',
  domain: 'Website',
  phone: 'Phone number',
  email: 'Email address',
  handle: 'Account',
  payment_account: 'Account number',
  message: 'Message text',
};

export interface MyCommunityReport {
  id: string;
  category: string;
  subjectKind: string | null;
  subject: string | null;
  description: string;
  visibility: 'public' | 'private';
  status: string;
  moderatorNote: string | null;
  evidenceFiles: number;
  indicatorStatus: string | null;
  reporters: number | null;
  createdAtIso: string;
  reviewedAtIso: string | null;
}

export interface CommunityDashboard {
  totals: {
    reports: number;
    awaitingReview: number;
    confirmedIndicators: number;
    corroboratedIndicators: number;
    contributors30d: number;
    reports30d: number;
  };
  byCategory: Array<{ category: string; count: number }>;
  weekly: Array<{ week: string; count: number }>;
  confirmed: Array<{ kind: string; value: string; category: string | null; reporters: number; confirmedAtIso: string | null }>;
  recent: Array<{ category: string; summary: string; atIso: string | null }>;
}

export interface AdminCommunityReport {
  id: string;
  category: string;
  subjectKind: string | null;
  subject: string | null;
  description: string;
  evidenceText: string | null;
  evidenceFiles: number;
  visibility: 'public' | 'private';
  status: string;
  duplicateOf: string | null;
  publicSummary: string | null;
  suggestedSummary: string;
  moderatorNote: string | null;
  createdAtIso: string;
  reviewedAtIso: string | null;
  reporter: { id: string; email: string; total: number; rejected: number; banned: boolean };
  indicator: { id: string; kind: string; value: string; status: string; reports: number; reporters: number } | null;
}
