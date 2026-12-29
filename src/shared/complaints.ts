/** Complaints (support tickets): lists and types shared by the browser and the Worker. Match migrations/0040. */
import type { Option } from './onboarding.ts';

type Tone = 'neutral' | 'brand' | 'moderate' | 'elevated' | 'high' | 'low' | 'critical';

export type ComplaintCategory = 'technical' | 'account' | 'payment' | 'verification' | 'sentry' | 'security_privacy' | 'feature_request' | 'general' | 'other';
export const COMPLAINT_CATEGORIES: Option<ComplaintCategory>[] = [
  { value: 'technical', label: 'Technical issue or bug' },
  { value: 'account', label: 'Account or sign-in' },
  { value: 'payment', label: 'Payment or subscription' },
  { value: 'verification', label: 'Wrong or missing check result' },
  { value: 'sentry', label: 'Sentry AI' },
  { value: 'security_privacy', label: 'Security or privacy' },
  { value: 'feature_request', label: 'Feature request' },
  { value: 'general', label: 'General complaint' },
  { value: 'other', label: 'Something else' },
];

export const COMPLAINT_FEATURES: Option[] = [
  { value: 'document_check', label: 'Document check' },
  { value: 'qr_check', label: 'QR code check' },
  { value: 'link_check', label: 'Link check' },
  { value: 'identity_check', label: 'Identity check' },
  { value: 'agreements', label: 'Agreements' },
  { value: 'network', label: 'Network & devices' },
  { value: 'sentry', label: 'Sentry AI' },
  { value: 'community', label: 'Community reports' },
  { value: 'browser_guard', label: 'Browser Guard' },
  { value: 'organization', label: 'Organization' },
  { value: 'developer_api', label: 'Developers and API' },
  { value: 'billing', label: 'Subscription & billing' },
  { value: 'sign_in', label: 'Signing in' },
  { value: 'notifications', label: 'Notifications and emails' },
  { value: 'not_sure', label: 'Not sure' },
];

export type ComplaintPriority = 'low' | 'normal' | 'high' | 'urgent';
export const PRIORITIES: Array<Option<ComplaintPriority> & { tone: Tone }> = [
  { value: 'low', label: 'Low', tone: 'neutral' },
  { value: 'normal', label: 'Normal', tone: 'brand' },
  { value: 'high', label: 'High', tone: 'high' },
  { value: 'urgent', label: 'Urgent', tone: 'critical' },
];
/** What the person sending it can choose. Only staff mark something urgent. */
export const USER_PRIORITIES: Option<ComplaintPriority>[] = [
  { value: 'low', label: 'Small problem' },
  { value: 'normal', label: 'It gets in my way' },
  { value: 'high', label: 'I cannot use ChekueIT' },
];

export type ComplaintStatus = 'submitted' | 'under_review' | 'awaiting_user' | 'escalated' | 'in_development' | 'awaiting_verification' | 'resolved' | 'closed' | 'reopened';
/** `label` is for staff; `customer` and `text` are what the person who complained reads. */
export const COMPLAINT_STATUS: Record<ComplaintStatus, { label: string; tone: Tone; customer: string; text: string }> = {
  submitted: { label: 'Submitted', tone: 'moderate', customer: 'Submitted', text: 'We received your complaint. Our support team will read it.' },
  under_review: { label: 'Under review', tone: 'brand', customer: 'Under review', text: 'Our support team is looking into it.' },
  awaiting_user: { label: 'Awaiting user response', tone: 'elevated', customer: 'Waiting for your reply', text: 'We need something from you. Please reply below.' },
  escalated: { label: 'Escalated to developer', tone: 'brand', customer: 'With our technical team', text: 'We passed this to our technical team. Support will keep you informed here.' },
  in_development: { label: 'In development', tone: 'brand', customer: 'Being worked on', text: 'Our technical team is working on it. Support will keep you informed here.' },
  awaiting_verification: { label: 'Awaiting verification', tone: 'moderate', customer: 'Being tested', text: 'Support is testing the change before confirming it to you.' },
  resolved: { label: 'Resolved', tone: 'low', customer: 'Resolved', text: 'Support marked this as resolved. Tell us if it works for you.' },
  closed: { label: 'Closed', tone: 'neutral', customer: 'Closed', text: 'This complaint is closed.' },
  reopened: { label: 'Reopened', tone: 'elevated', customer: 'Reopened', text: 'You told us the problem is still there. Support will look again.' },
};
export const DONE_STATUSES: readonly ComplaintStatus[] = ['resolved', 'closed'];

export type DevStatus = 'received' | 'investigating' | 'in_progress' | 'fix_implemented' | 'ready_for_testing' | 'returned' | 'cannot_reproduce' | 'blocked';
export const DEV_STATUS: Record<DevStatus, { label: string; tone: Tone }> = {
  received: { label: 'Received', tone: 'moderate' },
  investigating: { label: 'Investigating', tone: 'brand' },
  in_progress: { label: 'In progress', tone: 'brand' },
  fix_implemented: { label: 'Fix implemented', tone: 'low' },
  ready_for_testing: { label: 'Ready for testing', tone: 'low' },
  returned: { label: 'Returned to support', tone: 'neutral' },
  cannot_reproduce: { label: 'Cannot reproduce', tone: 'elevated' },
  blocked: { label: 'Blocked', tone: 'high' },
};
/** What a developer can set directly. 'returned' is its own action, 'received' is where it starts. */
export const DEV_PROGRESS: readonly DevStatus[] = ['investigating', 'in_progress', 'fix_implemented', 'ready_for_testing', 'cannot_reproduce', 'blocked'];

export type Severity = 'low' | 'medium' | 'high' | 'critical';
export const SEVERITIES: Array<Option<Severity> & { tone: Tone }> = [
  { value: 'low', label: 'Low', tone: 'neutral' },
  { value: 'medium', label: 'Medium', tone: 'moderate' },
  { value: 'high', label: 'High', tone: 'high' },
  { value: 'critical', label: 'Critical', tone: 'critical' },
];

export const MAX_FILES = 10;
export const MAX_FILE_MB = 10;
export const FILE_ACCEPT = 'image/png,image/jpeg,image/webp,application/pdf,video/mp4,video/quicktime,video/webm';

export interface ComplaintFile { id: string; name: string; mime: string; size: number; fromStaff: boolean; createdAtIso: string }

// ─── What the customer gets ─────────────────────────────────────────────────

export interface MyComplaintRow {
  id: string; reference: string; subject: string; category: ComplaintCategory; status: ComplaintStatus;
  /** Support wrote since the person last opened it. */
  unread: boolean;
  createdAtIso: string; updatedAtIso: string;
}
export interface MyComplaint extends MyComplaintRow {
  feature: string; description: string; priority: ComplaintPriority;
  messages: Array<{ id: string; fromSupport: boolean; body: string; createdAtIso: string }>;
  files: ComplaintFile[];
  history: Array<{ status: ComplaintStatus; atIso: string }>;
  canReply: boolean;
  canConfirm: boolean;
  canReopen: boolean;
  /** Resolved complaints close by themselves then, unless the person answers. */
  closesAtIso: string | null;
}

// ─── What staff get ─────────────────────────────────────────────────────────

export interface StaffPerson { id: string; name: string; role: string }
export interface StaffComplaintRow {
  id: string; reference: string; subject: string; category: ComplaintCategory; feature: string; priority: ComplaintPriority; status: ComplaintStatus;
  assignee: string | null; customerName: string; needsReply: boolean; devStatus: DevStatus | null; createdAtIso: string; updatedAtIso: string;
}
export interface Escalation {
  id: string; status: DevStatus; summary: string; description: string; steps: string | null; expected: string | null; actual: string | null; feature: string;
  environment: string | null; errorDetails: string | null; severity: Severity; impact: string | null; fixSummary: string | null; deployment: string | null;
  assignee: StaffPerson | null; escalatedBy: string | null; createdAtIso: string; updatedAtIso: string; returnedAtIso: string | null;
}
export interface StaffNote { id: string; kind: 'support' | 'developer'; author: string; role: string; body: string; createdAtIso: string }
export interface StaffEvent { id: string; type: string; actor: string; role: string; details: Record<string, unknown>; atIso: string }
export interface StaffFile extends ComplaintFile { customerCanSee: boolean; sharedWithDevelopers: boolean }
export interface StaffComplaint extends StaffComplaintRow {
  description: string; device: string | null; tags: string[]; reopenCount: number;
  acknowledgedAtIso: string | null; resolvedAtIso: string | null; closedAtIso: string | null;
  assigneeId: string | null;
  customer: { id: string; name: string; email: string; accountType: string | null; country: string | null; suspended: boolean; joinedAtIso: string | null };
  messages: Array<{ id: string; fromSupport: boolean; author: string; body: string; createdAtIso: string }>;
  notes: StaffNote[];
  files: StaffFile[];
  events: StaffEvent[];
  escalations: Escalation[];
  previous: Array<{ id: string; reference: string; subject: string; status: ComplaintStatus; createdAtIso: string }>;
  /** Other people's complaints about the same thing in the last 30 days. */
  similar: { people: number; complaints: Array<{ id: string; reference: string; subject: string; status: ComplaintStatus }> };
}
/** The technical side of an escalated complaint, worked on by the Super admin. */
export interface DevTicketRow {
  id: string; reference: string; summary: string; feature: string; severity: Severity; status: DevStatus; assignee: string | null; createdAtIso: string; updatedAtIso: string;
}
export interface DevTicket extends Escalation {
  complaintId: string; reference: string; category: ComplaintCategory; mine: boolean;
  notes: StaffNote[]; files: ComplaintFile[]; events: StaffEvent[];
  earlier: Array<{ id: string; summary: string; fixSummary: string | null; createdAtIso: string }>;
}
