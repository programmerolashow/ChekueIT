/** Requests to become an organisation account: lists and types shared by the browser and the Worker. Match migrations/0029. */
import type { Option } from './onboarding.ts';

export type ApplicationCategory = 'business' | 'organization' | 'institution' | 'issuing_institution';
export const APPLICATION_CATEGORIES: Array<Option<ApplicationCategory> & { text: string }> = [
  { value: 'business', label: 'Business', text: 'Companies, startups, fintechs and other commercial businesses.' },
  { value: 'organization', label: 'Organization', text: 'Registered or established organisations and associations.' },
  { value: 'institution', label: 'Institution', text: 'Schools, universities, and other educational or public institutions.' },
  { value: 'issuing_institution', label: 'Issuing Institution', text: 'Institutions that officially issue certificates, credentials, IDs or other records people need to verify.' },
];
export const isInstitutionCategory = (c: string | null | undefined): boolean => c === 'institution' || c === 'issuing_institution';

export type ApplicationStatus = 'draft' | 'pending_review' | 'under_review' | 'more_info_required' | 'approved' | 'rejected' | 'withdrawn';
export const APPLICATION_STATUS: Record<ApplicationStatus, { label: string; tone: 'neutral' | 'brand' | 'moderate' | 'elevated' | 'low' | 'critical'; text: string; next: string }> = {
  draft: { label: 'Draft', tone: 'neutral', text: 'You have not sent this yet.', next: 'Finish the form and submit it.' },
  pending_review: { label: 'Pending Review', tone: 'moderate', text: 'We received your application.', next: 'Nothing to do. We will tell you when the review starts.' },
  under_review: { label: 'Under Review', tone: 'brand', text: 'Our team is checking your information.', next: 'Nothing to do. We will tell you the result.' },
  more_info_required: { label: 'More Information Required', tone: 'elevated', text: 'We need something more before we can decide.', next: 'Read our message, update your application and submit it again.' },
  approved: { label: 'Approved', tone: 'low', text: 'Your organisation account is ready.', next: 'Open your organisation workspace.' },
  rejected: { label: 'Rejected', tone: 'critical', text: 'We could not approve this application.', next: 'Read the reason. You can send a new application.' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral', text: 'You withdrew this application.', next: 'You can send a new application at any time.' },
};
export const EDITABLE: readonly ApplicationStatus[] = ['draft', 'more_info_required'];
export const OPEN: readonly ApplicationStatus[] = ['draft', 'pending_review', 'under_review', 'more_info_required'];

export type DocumentKind = 'registration' | 'authority' | 'supporting';
export const DOCUMENT_KINDS: Option<DocumentKind>[] = [
  { value: 'registration', label: 'Proof of registration' },
  { value: 'authority', label: 'Proof you act for the organisation' },
  { value: 'supporting', label: 'Other supporting document' },
];
export const MAX_DOCUMENTS = 6;
export const MAX_DOCUMENT_MB = 5;

export interface ApplicationForm {
  fullName: string;
  phone: string;
  jobTitle: string;
  category: string;
  institutionCategory: string;
  legalName: string;
  country: string;
  region: string;
  city: string;
  website: string;
  email: string;
  registrationScheme: string;
  registrationNumber: string;
  description: string;
  reason: string;
  authorityEvidence: string;
  additionalInfo: string;
}
export interface ApplicationDocument { id: string; kind: DocumentKind; name: string; mime: string; size: number; createdAtIso: string }
export interface OrgApplication extends ApplicationForm {
  id: string;
  reference: string;
  status: ApplicationStatus;
  version: number;
  currentAccountType: string | null;
  feedback: string | null;
  orgId: string | null;
  submittedAtIso: string | null;
  decidedAtIso: string | null;
  createdAtIso: string;
  updatedAtIso: string;
  documents: ApplicationDocument[];
  history: Array<{ status: ApplicationStatus; message: string | null; atIso: string }>;
}
export interface MyApplications {
  applications: OrgApplication[];
  /** False for accounts that are already an organisation, or that must wait after a rejection. */
  canApply: boolean;
  nextAllowedAtIso: string | null;
  prefill: { fullName: string; email: string; phone: string; accountType: string | null; country: string; region: string };
}
