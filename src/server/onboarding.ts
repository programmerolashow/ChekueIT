/**
 * Server-side validation for account onboarding. Pure (no DB), so it is
 * unit-tested in scripts/onboarding-test.mts. The browser form uses the same
 * option lists (src/shared/onboarding.ts) but its checks are only for UX.
 *
 * Nothing a user submits here can grant an admin role, mark an organisation
 * verified, or change a plan: those fields are not read.
 */
import { isCountry } from '../shared/regions.ts';
import {
  ACCOUNT_TYPES,
  BUSINESS_USES,
  DEVELOPER_INTENTS,
  DEVELOPER_ROLES,
  DEVELOPER_TYPES,
  EXPECTED_USAGE,
  INSTITUTION_CATEGORIES,
  INSTITUTION_USES,
  LEGAL_FORMS,
  NIGERIAN_STATES,
  REGISTRATION_SCHEMES,
  TECHNOLOGIES,
  values,
  type AccountType,
} from '../shared/onboarding.ts';

export interface CleanPerson {
  firstName: string;
  lastName: string;
  displayName: string;
  country: string;
  region: string | null;
  phone: string | null;
}
export interface CleanDeveloper {
  developerType: string;
  primaryRole: string;
  primaryTechnology: string;
  intents: string[];
  projectName: string | null;
  websiteUrl: string | null;
  repositoryUrl: string | null;
  expectedUsage: string;
}
export interface CleanOrganization {
  category: 'business' | 'institution';
  legalName: string;
  displayName: string;
  /** organizations.org_type (existing column) derived from the form. */
  orgType: string;
  legalForm: string | null;
  institutionCategory: string | null;
  country: string;
  region: string | null;
  address: string;
  sector: string;
  website: string | null;
  officialDomain: string | null;
  officialEmailDomain: string | null;
  registrationScheme: string | null;
  registrationNumber: string | null;
  taxId: string | null;
  accreditationAuthority: string | null;
  intendedUses: string[];
}
export interface CleanRepresentative {
  fullName: string;
  jobTitle: string;
  email: string;
  phone: string;
}
export interface CleanOnboarding {
  accountType: AccountType;
  person: CleanPerson;
  developer: CleanDeveloper | null;
  organization: CleanOrganization | null;
  representative: CleanRepresentative | null;
}

export type OnboardingResult = { ok: true; value: CleanOnboarding } | { ok: false; field: string; error: string };

export class Invalid extends Error {
  constructor(public field: string, message: string) {
    super(message);
  }
}

const DOMAIN = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const PHONE = /^\+?[0-9 ()-]{7,20}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
export function text(o: Record<string, unknown>, key: string, field: string, min: number, max: number, label: string): string {
  const v = typeof o[key] === 'string' ? (o[key] as string).trim().replace(/\s+/g, ' ') : '';
  if (v.length < min) throw new Invalid(field, `${label} is required.`);
  if (v.length > max) throw new Invalid(field, `${label} must be at most ${max} characters.`);
  return v;
}
export function optText(o: Record<string, unknown>, key: string, field: string, max: number, label: string): string | null {
  const v = typeof o[key] === 'string' ? (o[key] as string).trim() : '';
  if (!v) return null;
  if (v.length > max) throw new Invalid(field, `${label} must be at most ${max} characters.`);
  return v;
}
export function oneOf(o: Record<string, unknown>, key: string, field: string, allowed: string[], label: string): string {
  const v = o[key];
  if (typeof v !== 'string' || !allowed.includes(v)) throw new Invalid(field, `Choose ${label}.`);
  return v;
}
function manyOf(o: Record<string, unknown>, key: string, field: string, allowed: string[], label: string): string[] {
  const v = o[key];
  if (!Array.isArray(v) || v.length === 0) throw new Invalid(field, `Choose at least one ${label}.`);
  const out = [...new Set(v.filter((x): x is string => typeof x === 'string'))];
  if (out.length !== v.length || out.some((x) => !allowed.includes(x))) throw new Invalid(field, `Invalid ${label}.`);
  return out;
}
export function country(o: Record<string, unknown>, field: string): string {
  const v = typeof o.country === 'string' ? o.country.trim().toUpperCase() : '';
  if (!isCountry(v)) throw new Invalid(field, 'Choose a country.');
  return v;
}
export function region(o: Record<string, unknown>, field: string, countryCode: string, required: boolean): string | null {
  const v = optText(o, 'region', field, 80, 'State / region');
  if (countryCode === 'NG') {
    if (!v) throw new Invalid(field, 'Choose a state.');
    if (!NIGERIAN_STATES.includes(v)) throw new Invalid(field, 'Choose a Nigerian state from the list.');
  } else if (required && !v) {
    throw new Invalid(field, 'State / region is required.');
  }
  return v;
}
export function phone(o: Record<string, unknown>, key: string, field: string, required: boolean): string | null {
  const v = typeof o[key] === 'string' ? (o[key] as string).trim() : '';
  if (!v) {
    if (required) throw new Invalid(field, 'Phone number is required.');
    return null;
  }
  if (!PHONE.test(v)) throw new Invalid(field, 'Enter a valid phone number, e.g. +44 20 7946 0000.');
  return v;
}
export function url(o: Record<string, unknown>, key: string, field: string, label: string): string | null {
  let v = typeof o[key] === 'string' ? (o[key] as string).trim() : '';
  if (!v) return null;
  if (!/^https?:\/\//i.test(v)) v = `https://${v}`;
  try {
    const u = new URL(v);
    if (!['http:', 'https:'].includes(u.protocol) || !DOMAIN.test(u.hostname.toLowerCase()) || v.length > 300) throw new Error();
    return u.toString();
  } catch {
    throw new Invalid(field, `${label} must be a valid web address.`);
  }
}

/** CAC numbers are normalised to "RC 123456" / "BN 1234567" / "IT 12345". */
export function registration(o: Record<string, unknown>, prefix: string): { scheme: string | null; number: string | null } {
  const scheme = o.registrationScheme === undefined || o.registrationScheme === '' ? null : oneOf(o, 'registrationScheme', `${prefix}.registrationScheme`, values(REGISTRATION_SCHEMES), 'a registration type');
  const raw = typeof o.registrationNumber === 'string' ? o.registrationNumber.trim().toUpperCase().replace(/\s+/g, ' ') : '';
  if (!scheme || scheme === 'none') return { scheme, number: null };
  if (!raw) throw new Invalid(`${prefix}.registrationNumber`, 'Registration number is required for the chosen registration type.');
  const cac: Record<string, string> = { cac_rc: 'RC', cac_bn: 'BN', cac_it: 'IT' };
  const p = cac[scheme];
  if (p) {
    const m = raw.replace(/^(RC|BN|IT)\s*/, '');
    if (!/^\d{1,8}$/.test(m) || (raw.match(/^(RC|BN|IT)/) && !raw.startsWith(p))) {
      throw new Invalid(`${prefix}.registrationNumber`, `Enter the ${p} number, e.g. ${p} 1234567.`);
    }
    return { scheme, number: `${p} ${m}` };
  }
  if (raw.length < 2 || raw.length > 40) throw new Invalid(`${prefix}.registrationNumber`, 'Registration number must be 2–40 characters.');
  return { scheme, number: raw };
}

export const ORG_TYPE_FOR_INSTITUTION: Record<string, string> = {
  university: 'educational_institution',
  polytechnic: 'educational_institution',
  college: 'educational_institution',
  government_agency: 'government',
  professional_body: 'professional_body',
  financial_institution: 'financial_institution',
};

export function validateOnboarding(raw: unknown, authEmail: string, opts: { phoneRequired?: boolean } = {}): OnboardingResult {
  try {
    const b = obj(raw);
    const accountType = oneOf(b, 'accountType', 'accountType', values(ACCOUNT_TYPES), 'how you will use ChekueIT') as AccountType;

    const p = obj(b.person);
    const personCountry = country(p, 'person.country');
    const person: CleanPerson = {
      firstName: text(p, 'firstName', 'person.firstName', 1, 80, 'First name'),
      lastName: text(p, 'lastName', 'person.lastName', 1, 80, 'Last name'),
      displayName: text(p, 'displayName', 'person.displayName', 2, 120, 'Display name'),
      country: personCountry,
      region: region(p, 'person.region', personCountry, false),
      phone: phone(p, 'phone', 'person.phone', accountType === 'developer' || opts.phoneRequired === true),
    };

    let developer: CleanDeveloper | null = null;
    if (accountType === 'developer') {
      const d = obj(b.developer);
      developer = {
        developerType: oneOf(d, 'developerType', 'developer.developerType', values(DEVELOPER_TYPES), 'a developer type'),
        primaryRole: oneOf(d, 'primaryRole', 'developer.primaryRole', values(DEVELOPER_ROLES), 'a primary role'),
        primaryTechnology: oneOf(d, 'primaryTechnology', 'developer.primaryTechnology', values(TECHNOLOGIES), 'a primary technology'),
        intents: manyOf(d, 'intents', 'developer.intents', values(DEVELOPER_INTENTS), 'intended use'),
        projectName: optText(d, 'projectName', 'developer.projectName', 120, 'Project name'),
        websiteUrl: url(d, 'websiteUrl', 'developer.websiteUrl', 'Website'),
        repositoryUrl: url(d, 'repositoryUrl', 'developer.repositoryUrl', 'GitHub / GitLab profile'),
        expectedUsage: oneOf(d, 'expectedUsage', 'developer.expectedUsage', values(EXPECTED_USAGE), 'your expected API usage'),
      };
    }

    let organization: CleanOrganization | null = null;
    let representative: CleanRepresentative | null = null;
    if (accountType === 'business' || accountType === 'institution') {
      const institution = accountType === 'institution';
      const o = obj(b.organization);
      const orgCountry = country(o, 'organization.country');
      const reg = registration(o, 'organization');
      const website = url(o, 'website', 'organization.website', institution ? 'Official website' : 'Business website');
      let officialEmailDomain: string | null = null;
      if (institution) {
        const d = typeof o.officialEmailDomain === 'string' ? o.officialEmailDomain.trim().toLowerCase().replace(/^@/, '') : '';
        if (d) {
          if (!DOMAIN.test(d)) throw new Invalid('organization.officialEmailDomain', 'Official email domain must look like unilorin.edu.ng.');
          officialEmailDomain = d;
        }
        if (!website && !officialEmailDomain) {
          throw new Invalid('organization.website', 'Give the official website or the official email domain.');
        }
      }
      const institutionCategory = institution
        ? oneOf(o, 'institutionCategory', 'organization.institutionCategory', values(INSTITUTION_CATEGORIES), 'an institution category')
        : null;
      const legalForm = institution ? null : oneOf(o, 'legalForm', 'organization.legalForm', values(LEGAL_FORMS), 'an organisation type');
      const websiteHost = website ? new URL(website).hostname.toLowerCase().replace(/^www\./, '') : null;
      organization = {
        category: institution ? 'institution' : 'business',
        legalName: text(o, 'legalName', 'organization.legalName', 2, 140, institution ? 'Official institution name' : 'Legal business name'),
        displayName: text(o, 'displayName', 'organization.displayName', 2, 140, 'Display name'),
        orgType: institution
          ? ORG_TYPE_FOR_INSTITUTION[institutionCategory!] ?? 'other'
          : legalForm === 'private_limited' || legalForm === 'public_limited'
            ? 'company'
            : 'business',
        legalForm,
        institutionCategory,
        country: orgCountry,
        region: region(o, 'organization.region', orgCountry, true),
        address: text(o, 'address', 'organization.address', 5, 300, institution ? 'Official address' : 'Business address'),
        sector: institution
          ? INSTITUTION_CATEGORIES.find((c) => c.value === institutionCategory)!.label
          : text(o, 'sector', 'organization.sector', 2, 80, 'Industry / sector'),
        website,
        officialDomain: websiteHost ?? officialEmailDomain,
        officialEmailDomain,
        registrationScheme: reg.scheme,
        registrationNumber: reg.number,
        taxId: optText(o, 'taxId', 'organization.taxId', 30, 'Tax ID'),
        accreditationAuthority: institution ? optText(o, 'accreditationAuthority', 'organization.accreditationAuthority', 140, 'Accreditation authority') : null,
        intendedUses: manyOf(o, 'intendedUses', 'organization.intendedUses', values(institution ? INSTITUTION_USES : BUSINESS_USES), 'intended use'),
      };
      if (organization.taxId && organization.taxId.length < 4) throw new Invalid('organization.taxId', 'Tax ID must be at least 4 characters.');

      const r = obj(b.representative);
      const repEmail = (typeof r.email === 'string' && r.email.trim() ? r.email.trim() : authEmail).toLowerCase();
      if (!EMAIL.test(repEmail) || repEmail.length > 254) throw new Invalid('representative.email', 'Enter a valid email address.');
      representative = {
        fullName: text(r, 'fullName', 'representative.fullName', 2, 140, 'Full name'),
        jobTitle: text(r, 'jobTitle', 'representative.jobTitle', 2, 100, institution ? 'Official position' : 'Job title'),
        email: repEmail,
        phone: phone(r, 'phone', 'representative.phone', true)!,
      };
    }

    return { ok: true, value: { accountType, person, developer, organization, representative } };
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, field: e.field, error: e.message };
    throw e;
  }
}
