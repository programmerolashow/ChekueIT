/**
 * Account onboarding: option lists shared by the browser form and the Worker's
 * validation (src/server/onboarding.ts), and the matching CHECK constraints in
 * migrations/0009_account_onboarding.sql. Change all three together.
 */

export type Option<T extends string = string> = { value: T; label: string };

const opts = <T extends string>(list: Array<[T, string]>): Option<T>[] => list.map(([value, label]) => ({ value, label }));
export const values = <T extends string>(list: Option<T>[]): T[] => list.map((o) => o.value);

export const ACCOUNT_TYPES = opts([
  ['personal', 'Personal use'],
  ['developer', 'Developer / API integration'],
  ['business', 'Business / organisation'],
  ['institution', 'Institution / document issuer'],
] as const);
export type AccountType = (typeof ACCOUNT_TYPES)[number]['value'];

export const DEVELOPER_TYPES = opts([
  ['independent', 'Independent developer'],
  ['software_engineer', 'Software engineer'],
  ['freelancer', 'Freelancer'],
  ['startup_founder', 'Startup founder'],
  ['agency', 'Software development agency'],
  ['team_member', 'Engineering team member'],
  ['other', 'Other'],
] as const);

export const DEVELOPER_ROLES = opts([
  ['frontend', 'Frontend developer'],
  ['backend', 'Backend developer'],
  ['fullstack', 'Full-stack developer'],
  ['mobile', 'Mobile developer'],
  ['devops', 'DevOps / cloud engineer'],
  ['architect', 'Software architect'],
  ['other', 'Other'],
] as const);

export const TECHNOLOGIES = opts([
  ['javascript', 'JavaScript / TypeScript'],
  ['python', 'Python'],
  ['php', 'PHP'],
  ['java', 'Java'],
  ['csharp', 'C#'],
  ['go', 'Go'],
  ['ruby', 'Ruby'],
  ['other', 'Other'],
] as const);

export const DEVELOPER_INTENTS = opts([
  ['website', 'Website integration'],
  ['mobile_app', 'Mobile app integration'],
  ['backend', 'Backend / server integration'],
  ['saas', 'SaaS product integration'],
  ['fintech', 'Fintech / payment platform'],
  ['enterprise', 'Enterprise software'],
  ['personal_testing', 'Personal development / testing'],
  ['other', 'Other'],
] as const);

export const EXPECTED_USAGE = opts([
  ['testing', 'Testing / experimenting'],
  ['low', 'Low volume'],
  ['medium', 'Medium volume'],
  ['high', 'High volume'],
  ['enterprise', 'Enterprise scale'],
  ['not_sure', 'Not sure yet'],
] as const);

export const LEGAL_FORMS = opts([
  ['private_limited', 'Private limited company'],
  ['public_limited', 'Public limited company'],
  ['sole_proprietorship', 'Sole proprietorship'],
  ['partnership', 'Partnership'],
  ['startup', 'Startup'],
  ['non_profit', 'Non-profit organisation'],
  ['cooperative', 'Cooperative'],
  ['other', 'Other'],
] as const);

/** Nigerian CAC numbers: RC (companies), BN (business names), IT (incorporated trustees). */
export const REGISTRATION_SCHEMES = opts([
  ['cac_rc', 'CAC RC number (company)'],
  ['cac_bn', 'CAC BN number (business name)'],
  ['cac_it', 'CAC IT number (incorporated trustees)'],
  ['other', 'Other registration number'],
  ['none', 'Not registered yet'],
] as const);

export const BUSINESS_USES = opts([
  ['internal_documents', 'Internal document verification'],
  ['customer_documents', 'Customer document verification'],
  ['fraud_prevention', 'Fraud prevention'],
  ['qr_security', 'QR code security'],
  ['link_security', 'Website / link security'],
  ['api_integration', 'API integration'],
  ['bulk_verification', 'Bulk verification'],
  ['enterprise_security', 'Enterprise security'],
  ['other', 'Other'],
] as const);

export const INSTITUTION_CATEGORIES = opts([
  ['university', 'University'],
  ['polytechnic', 'Polytechnic'],
  ['college', 'College'],
  ['government_agency', 'Government agency'],
  ['professional_body', 'Professional body'],
  ['financial_institution', 'Financial institution'],
  ['healthcare', 'Healthcare institution'],
  ['certification_body', 'Certification body'],
  ['other', 'Other'],
] as const);

export const INSTITUTION_USES = opts([
  ['academic_certificates', 'Academic certificate verification'],
  ['professional_certificates', 'Professional certificate verification'],
  ['employment_documents', 'Employment document verification'],
  ['membership', 'Membership verification'],
  ['document_issuance', 'Official document issuance'],
  ['qr_verification', 'QR-based document verification'],
  ['other', 'Other'],
] as const);

/** 36 states + FCT, used when the country is Nigeria. */
export const NIGERIAN_STATES = [
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta',
  'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'Federal Capital Territory', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano',
  'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau',
  'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara',
];

/** Payload the onboarding form posts to POST /api/data/me/onboarding. */
export interface OnboardingSubmission {
  accountType: AccountType;
  /** The device's zone, kept only when the account has none yet. */
  timezone?: string | null;
  person: {
    firstName: string;
    lastName: string;
    displayName: string;
    country: string; // ISO 3166-1 alpha-2
    region?: string;
    phone?: string;
  };
  developer?: {
    developerType: string;
    primaryRole: string;
    primaryTechnology: string;
    intents: string[];
    projectName?: string;
    websiteUrl?: string;
    repositoryUrl?: string;
    expectedUsage: string;
  };
  organization?: {
    legalName: string;
    displayName: string;
    legalForm?: string; // business only
    institutionCategory?: string; // institution only
    country: string;
    region?: string;
    address: string;
    sector?: string; // business only
    website?: string;
    officialEmailDomain?: string; // institution only
    registrationScheme?: string;
    registrationNumber?: string;
    taxId?: string;
    accreditationAuthority?: string; // institution only
    intendedUses: string[];
  };
  representative?: {
    fullName: string;
    jobTitle: string;
    email: string;
    phone: string;
  };
}
