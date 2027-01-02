import { useEffect, useMemo, useRef, useState } from 'react';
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
  REGISTRATION_SCHEMES,
  TECHNOLOGIES,
  type AccountType,
  type OnboardingSubmission,
  type Option,
} from '../../shared/onboarding';
import { currentLanguage, showLanguage } from '../../i18n';
import { LanguageGrid, LanguagePreview } from '../settings/LanguagePicker';
import { saveLanguage, submitOnboarding, type UserProfileDoc } from '../../lib/storageService';
import { AlertCircle, ArrowLeft, ArrowRight, Building2, CheckCircle2, Diploma, Terminal, UserCheck, type IconComponent } from '../ui/icons';
import { Button, cx, Field, Input, Notice, Select } from '../ui/primitives';
import { developerIdentity } from '../../lib/developerApi';
import { ConnectStep } from '../developer/ConnectStep';
import { providerNames } from '../developer/IdentityTab';
import { LoadGate, useLoad } from '../organization/shared';
import { LogoMark } from '../shell/Shell';
import { deviceZone, suggestCountry } from '../../shared/regions';
import { Chips, Choice, Grid, Region, Section, Text, useCountries, ZoneChoice, type Errors } from './fields';

/**
 * Account setup. In "required" mode it covers the whole app, can't be closed,
 * and only disappears once the Worker has saved the account (the profile it
 * returns says onboarding is complete). In "change" mode, opened from Settings,
 * it can be cancelled.
 */

type Step = 'language' | 'type' | 'identity' | 'details' | 'review';

const TYPE_TEXT: Record<AccountType, { title: string; text: string; Icon: IconComponent }> = {
  personal: {
    title: 'Personal use',
    text: 'For individuals who want to verify documents, scan QR codes and check suspicious links before trusting them.',
    Icon: UserCheck,
  },
  developer: {
    title: 'Developer / API integration',
    text: 'For developers and technical teams who want to add ChekueIT verification to their apps, websites or services.',
    Icon: Terminal,
  },
  business: {
    title: 'Business / organisation',
    text: 'For companies that want to protect their operations, verify documents and manage verification across a team.',
    Icon: Building2,
  },
  institution: {
    title: 'Institution / document issuer',
    text: 'For schools, government agencies, professional bodies and others that issue documents and want them verified officially.',
    Icon: Diploma,
  },
};

const labelOf = (list: Option[], v?: string) => list.find((o) => o.value === v)?.label ?? '—';

export function OnboardingOverlay({
  profile,
  mode,
  identityResult,
  onDone,
  onCancel,
  onApply,
  onSignOut,
}: {
  profile: UserProfileDoc;
  mode: 'required' | 'change';
  /** Back from GitHub or GitLab, which a developer connects before the questions: how it ended. */
  identityResult?: string;
  onDone: (next: UserProfileDoc, accountType: AccountType) => void;
  onCancel?: () => void;
  /** Change mode: open the application for an organisation account. */
  onApply?: () => void;
  /** Required mode can't be closed, but the user can always sign out. */
  onSignOut?: () => void;
}) {
  const pre = profile.onboarding?.prefill;
  const countries = useCountries();
  const identityVerified = profile.developerIdentity?.verified === true;
  const [step, setStep] = useState<Step>(() => {
    if (mode === 'required' && !profile.languageChosen) return 'language';
    if (identityResult) return identityVerified ? 'details' : 'identity';
    // Verified, then left before answering the questions: no need to choose again.
    return mode === 'required' && identityVerified && profile.onboarding?.suggestedType === 'developer' ? 'details' : 'type';
  });
  const providers = useLoad(() => developerIdentity.get(), []);
  const askLanguage = mode === 'required';
  const [language, setLanguage] = useState(currentLanguage());
  const [languageError, setLanguageError] = useState(false);
  const [savingLanguage, setSavingLanguage] = useState(false);
  /** Saves the choice and shows the rest of the setup in it. */
  const continueInLanguage = async () => {
    setSavingLanguage(true);
    setLanguageError(false);
    try {
      await showLanguage(language);
      await saveLanguage(language);
      setStep('type');
    } catch {
      setLanguageError(true);
    } finally {
      setSavingLanguage(false);
    }
  };
  const [accountType, setAccountType] = useState<AccountType | null>(
    identityResult ? 'developer' : (mode === 'change' ? (profile.accountType as AccountType | null) : profile.onboarding?.suggestedType) ?? null
  );
  const [person, setPerson] = useState({
    firstName: pre?.firstName ?? '',
    lastName: pre?.lastName ?? '',
    displayName: profile.displayName ?? '',
    country: pre?.country ?? suggestCountry(deviceZone()),
    region: pre?.region ?? '',
    phone: pre?.phone ?? '',
  });
  /** Empty = the same as this device. */
  const [zone, setZone] = useState(profile.timezone ?? '');
  const [developer, setDeveloper] = useState({
    developerType: '',
    primaryRole: '',
    primaryTechnology: '',
    intents: [] as string[],
    projectName: '',
    websiteUrl: '',
    repositoryUrl: '',
    expectedUsage: '',
  });
  const [org, setOrg] = useState({
    legalName: '',
    displayName: '',
    legalForm: '',
    institutionCategory: '',
    country: pre?.country ?? suggestCountry(deviceZone()),
    region: '',
    address: '',
    sector: '',
    website: '',
    officialEmailDomain: '',
    registrationScheme: '',
    registrationNumber: '',
    taxId: '',
    accreditationAuthority: '',
    intendedUses: [] as string[],
  });
  const [rep, setRep] = useState({
    fullName: [pre?.firstName, pre?.lastName].filter(Boolean).join(' '),
    jobTitle: '',
    email: profile.email,
    phone: pre?.phone ?? '',
  });
  const [errors, setErrors] = useState<Errors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  // Once a number is on file it can be changed here but not removed.
  const phoneRequired = accountType === 'developer' || profile.onboarding?.phoneRequired === true || !!pre?.phone;
  const wantsOrg = accountType === 'business' || accountType === 'institution';
  // An administrator approves organisation accounts. Until then this account is personal.
  const needsApproval = wantsOrg && !profile.onboarding?.heldOrgTypes?.includes(accountType);
  const isOrg = wantsOrg && !needsApproval;
  const isInstitution = accountType === 'institution';

  // Keep focus inside the dialog; in required mode Escape does nothing.
  useEffect(() => {
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && mode === 'change') onCancel?.();
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [mode, onCancel]);

  useEffect(() => {
    panelRef.current?.scrollTo({ top: 0 });
  }, [step]);

  /** Same required-field rules as the server, for quick feedback; the server re-checks everything. */
  const check = (): Errors => {
    const e: Errors = {};
    const need = (key: string, v: string, msg: string) => {
      if (!v.trim()) e[key] = msg;
    };
    need('person.firstName', person.firstName, 'First name is required.');
    need('person.lastName', person.lastName, 'Last name is required.');
    need('person.displayName', person.displayName, 'Display name is required.');
    need('person.country', person.country, 'Choose a country.');
    if (person.country === 'NG') need('person.region', person.region, 'Choose a state.');
    if (phoneRequired) need('person.phone', person.phone, 'Phone number is required.');
    if (accountType === 'developer') {
      need('developer.developerType', developer.developerType, 'Choose a developer type.');
      need('developer.primaryRole', developer.primaryRole, 'Choose a primary role.');
      need('developer.primaryTechnology', developer.primaryTechnology, 'Choose a primary technology.');
      if (!developer.intents.length) e['developer.intents'] = 'Choose at least one.';
      need('developer.expectedUsage', developer.expectedUsage, 'Choose your expected usage.');
    }
    if (isOrg) {
      need('organization.legalName', org.legalName, 'This name is required.');
      need('organization.displayName', org.displayName, 'Display name is required.');
      if (isInstitution) need('organization.institutionCategory', org.institutionCategory, 'Choose a category.');
      else {
        need('organization.legalForm', org.legalForm, 'Choose an organisation type.');
        need('organization.sector', org.sector, 'Industry / sector is required.');
      }
      need('organization.country', org.country, 'Choose a country.');
      need('organization.region', org.region, org.country === 'NG' ? 'Choose a state.' : 'State / region is required.');
      need('organization.address', org.address, 'Address is required.');
      if (isInstitution && !org.website.trim() && !org.officialEmailDomain.trim()) {
        e['organization.website'] = 'Give the official website or the official email domain.';
      }
      if (org.registrationScheme && org.registrationScheme !== 'none') {
        need('organization.registrationNumber', org.registrationNumber, 'Enter the number for the chosen registration type.');
      }
      if (!org.intendedUses.length) e['organization.intendedUses'] = 'Choose at least one.';
      need('representative.fullName', rep.fullName, 'Full name is required.');
      need('representative.jobTitle', rep.jobTitle, isInstitution ? 'Official position is required.' : 'Job title is required.');
      need('representative.email', rep.email, 'Email is required.');
      need('representative.phone', rep.phone, 'Phone number is required.');
    }
    return e;
  };

  const payload = (): OnboardingSubmission => ({
    accountType: needsApproval ? 'personal' : accountType!,
    timezone: zone || null,
    person: { ...person, region: person.region || undefined, phone: person.phone || undefined },
    developer: accountType === 'developer' ? developer : undefined,
    organization: isOrg
      ? {
          ...org,
          legalForm: isInstitution ? undefined : org.legalForm,
          institutionCategory: isInstitution ? org.institutionCategory : undefined,
          sector: isInstitution ? undefined : org.sector,
          officialEmailDomain: isInstitution ? org.officialEmailDomain : undefined,
          accreditationAuthority: isInstitution ? org.accreditationAuthority : undefined,
          registrationScheme: org.registrationScheme || undefined,
        }
      : undefined,
    representative: isOrg ? rep : undefined,
  });

  const goReview = () => {
    const e = check();
    setErrors(e);
    if (Object.keys(e).length) {
      const first = Object.keys(e)[0];
      document.getElementById(`ob-${first}`)?.focus();
      return;
    }
    setStep('review');
  };

  const submit = async () => {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const next = await submitOnboarding(payload());
      onDone(next, accountType!);
    } catch (err) {
      const e = err as Error & { field?: string };
      if (e.field) {
        setErrors({ [e.field]: e.message });
        setStep(e.field === 'accountType' ? 'type' : 'details');
      } else {
        setSubmitError(e.message || 'Could not save your account. Try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const steps: Array<[Step, string]> = [...(askLanguage ? ([['language', 'Language']] as Array<[Step, string]>) : []), ['type', 'Account type'], ...(accountType === 'developer' ? ([['identity', 'Identity']] as Array<[Step, string]>) : []), ['details', 'Your details'], ['review', 'Review']];
  const stepIndex = steps.findIndex(([s]) => s === step);

  return (
    <div className="fixed inset-0 z-[95] flex items-stretch sm:items-center justify-center bg-black/60 backdrop-blur-sm sm:p-6" role="presentation">
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ob-title"
        className="w-full sm:max-w-2xl max-h-dvh sm:max-h-[92dvh] overflow-y-auto bg-canvas sm:rounded-3xl border border-line outline-none pb-[env(safe-area-inset-bottom)]"
      >
        <div className="sticky top-0 z-10 bg-canvas/95 backdrop-blur px-5 sm:px-8 pt-5 pb-4 border-b border-line">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <LogoMark />
              <span className="text-sm font-semibold text-ink">{mode === 'required' ? 'Set up your account' : 'Change how you use ChekueIT'}</span>
            </div>
            {mode === 'change' ? (
              <Button size="sm" variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
            ) : (
              onSignOut && (
                <Button size="sm" variant="ghost" onClick={onSignOut}>
                  Sign out
                </Button>
              )
            )}
          </div>
          <ol className={cx('mt-4 grid gap-2', { 3: 'grid-cols-3', 4: 'grid-cols-4', 5: 'grid-cols-5' }[steps.length])} aria-label="Progress">
            {steps.map(([, label], i) => (
              <li key={label} className="min-w-0">
                <div className={cx('h-1.5 rounded-full', i <= stepIndex ? 'bg-brand' : 'bg-sunken')} />
                <span className={cx('block mt-1.5 text-xs truncate', steps.length > 3 && 'max-sm:sr-only', i === stepIndex ? 'text-ink font-medium' : 'text-ink-faint')} aria-current={i === stepIndex ? 'step' : undefined}>
                  {i + 1}. {label}
                </span>
              </li>
            ))}
          </ol>
          {/* More than three names do not fit next to each other on a phone. */}
          {steps.length > 3 && steps[stepIndex] && (
            <p aria-hidden="true" className="sm:hidden mt-1.5 text-xs text-ink font-medium">{stepIndex + 1}. {steps[stepIndex][1]}</p>
          )}
        </div>

        <div className="px-5 sm:px-8 py-6">
          {step === 'language' && (
            <div className="space-y-5">
              <div>
                <h2 id="ob-title" className="text-xl font-semibold text-ink">Choose your preferred language</h2>
                <p className="text-sm text-ink-muted mt-1">
                  Select the language you'd like ChekueIT to use for your experience, including Sentry, verification results, notifications and account settings. You can change this anytime.
                </p>
              </div>
              <LanguageGrid value={language} disabled={savingLanguage} onChange={setLanguage} />
              <LanguagePreview code={language} />
              {languageError && <Notice tone="critical" icon={AlertCircle}>Your language could not be changed. Check your connection and try again.</Notice>}
              <div className="flex justify-end">
                <Button variant="primary" disabled={savingLanguage} onClick={() => void continueInLanguage()}>
                  Continue
                </Button>
              </div>
            </div>
          )}
          {step === 'type' && (
            <>
              <h2 id="ob-title" className="text-xl font-semibold text-ink">How do you intend to use ChekueIT?</h2>
              <p className="text-sm text-ink-muted mt-1">
                This decides what you see. Your history stays with your account{mode === 'required' ? ', and you can change this later in Settings' : ''}.
              </p>
              <div role="radiogroup" aria-label="Account type" className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                {ACCOUNT_TYPES.map(({ value }) => {
                  const t = TYPE_TEXT[value];
                  const active = accountType === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => {
                        setAccountType(value);
                        setErrors({});
                      }}
                      className={cx(
                        'text-start rounded-2xl border p-4 transition-colors',
                        active ? 'border-brand bg-brand-soft/50' : 'border-line bg-surface hover:border-line-strong'
                      )}
                    >
                      <span className="flex items-center gap-2.5">
                        <span className={cx('size-9 rounded-full flex items-center justify-center', active ? 'bg-brand text-brand-ink' : 'bg-brand-soft text-brand')}>
                          <t.Icon weight={active ? 'bold' : 'outline'} className="size-4.5" />
                        </span>
                        <span className="text-[15px] font-medium text-ink">{t.title}</span>
                      </span>
                      <span className="block text-[13px] text-ink-muted mt-2 leading-5">{t.text}</span>
                    </button>
                  );
                })}
              </div>
              {errors.accountType && <Notice tone="critical" icon={AlertCircle} className="mt-4">{errors.accountType}</Notice>}
              {needsApproval && (
                <p className="text-[13px] text-ink-muted mt-4 leading-5">
                  {mode === 'required'
                    ? `You start with a personal account, then apply for ${accountType === 'business' ? 'a business' : 'an institution'} account. An administrator reviews every application.`
                    : `You need to apply for ${accountType === 'business' ? 'a business' : 'an institution'} account. An administrator reviews every application, and your account stays as it is until then.`}
                </p>
              )}
              <div className="mt-6 flex justify-end">
                <Button variant="primary" iconRight={ArrowRight} disabled={!accountType} onClick={() => (needsApproval && mode === 'change' ? onApply?.() : setStep(accountType === 'developer' && !identityVerified ? 'identity' : 'details'))}>
                  {needsApproval && mode === 'change' ? 'Apply' : 'Continue'}
                </Button>
              </div>
            </>
          )}

          {step === 'identity' && (
            <>
              <h2 id="ob-title" className="text-xl font-semibold text-ink">Connect your developer account</h2>
              <p className="text-sm text-ink-muted mt-1 mb-5">To activate your ChekueIT Developer account, connect a GitHub or GitLab account. One is enough.</p>
              {providers.data ? <ConnectStep available={providers.data.available} result={identityResult} setup /> : <LoadGate error={providers.error} onRetry={providers.reload} />}
              <div className="mt-6">
                <Button variant="ghost" icon={ArrowLeft} onClick={() => setStep('type')}>Back</Button>
              </div>
            </>
          )}

          {step === 'details' && accountType && (
            <>
              {accountType === 'developer' && identityResult === 'connected' && identityVerified && (
                <Notice tone="low" icon={CheckCircle2} className="mb-5">
                  <strong className="block font-semibold">Developer identity verified!</strong>
                  {`Your ${providerNames(profile.developerIdentity?.providers)} account has been successfully connected. Let's complete your Developer onboarding.`}
                </Notice>
              )}
              <h2 id="ob-title" className="text-xl font-semibold text-ink">{needsApproval ? 'First, about you' : TYPE_TEXT[accountType].title}</h2>
              <p className="text-sm text-ink-muted mt-1">Fields marked Optional can be left empty.</p>

              <Section title="About you">
                <Grid>
                  <Text id="person.firstName" label="First name" value={person.firstName} onChange={(v) => setPerson({ ...person, firstName: v })} errors={errors} autoComplete="given-name" />
                  <Text id="person.lastName" label="Last name" value={person.lastName} onChange={(v) => setPerson({ ...person, lastName: v })} errors={errors} autoComplete="family-name" />
                </Grid>
                <Text id="person.displayName" label="Display name" hint="Shown in ChekueIT and on reports you share." value={person.displayName} onChange={(v) => setPerson({ ...person, displayName: v })} errors={errors} autoComplete="nickname" />
                <Field label="Email" hint="From your sign-in account.">
                  <Input value={profile.email} readOnly disabled />
                </Field>
                <Grid>
                  <Choice id="person.country" label="Country" value={person.country} options={countries} onChange={(v) => setPerson({ ...person, country: v, region: '' })} errors={errors} />
                  <Region id="person.region" country={person.country} value={person.region} onChange={(v) => setPerson({ ...person, region: v })} errors={errors} optional={person.country !== 'NG'} />
                </Grid>
                <ZoneChoice id="ob-timezone" value={zone} onChange={setZone} />
                <Text
                  id="person.phone"
                  label="Phone number"
                  type="tel"
                  optional={!phoneRequired}
                  hint="Use the local format for your country, or start with the country code, e.g. +44."
                  value={person.phone}
                  onChange={(v) => setPerson({ ...person, phone: v })}
                  errors={errors}
                  autoComplete="tel"
                />
              </Section>

              {accountType === 'developer' && (
                <>
                  <Section title="Developer profile" description="You don't need a registered company to use the API.">
                    <Grid>
                      <Choice id="developer.developerType" label="Developer type" value={developer.developerType} options={DEVELOPER_TYPES} onChange={(v) => setDeveloper({ ...developer, developerType: v })} errors={errors} />
                      <Choice id="developer.primaryRole" label="Primary role" value={developer.primaryRole} options={DEVELOPER_ROLES} onChange={(v) => setDeveloper({ ...developer, primaryRole: v })} errors={errors} />
                    </Grid>
                    <Choice id="developer.primaryTechnology" label="Main language or technology" value={developer.primaryTechnology} options={TECHNOLOGIES} onChange={(v) => setDeveloper({ ...developer, primaryTechnology: v })} errors={errors} />
                  </Section>
                  <Section title="What you're building">
                    <Chips id="developer.intents" label="What will you use ChekueIT for?" options={DEVELOPER_INTENTS} value={developer.intents} onChange={(v) => setDeveloper({ ...developer, intents: v })} errors={errors} />
                    <Choice id="developer.expectedUsage" label="Expected API usage" value={developer.expectedUsage} options={EXPECTED_USAGE} onChange={(v) => setDeveloper({ ...developer, expectedUsage: v })} errors={errors} />
                    <Text id="developer.projectName" label="Project or integration name" optional value={developer.projectName} onChange={(v) => setDeveloper({ ...developer, projectName: v })} errors={errors} />
                    <Grid>
                      <Text id="developer.websiteUrl" label="Website / portfolio" optional type="url" placeholder="https://" value={developer.websiteUrl} onChange={(v) => setDeveloper({ ...developer, websiteUrl: v })} errors={errors} />
                      <Text id="developer.repositoryUrl" label="GitHub / GitLab profile" optional type="url" placeholder="https://github.com/…" value={developer.repositoryUrl} onChange={(v) => setDeveloper({ ...developer, repositoryUrl: v })} errors={errors} />
                    </Grid>
                  </Section>
                </>
              )}

              {isOrg && (
                <>
                  <Section title={isInstitution ? 'Institution' : 'Organisation'}>
                    <Text id="organization.legalName" label={isInstitution ? 'Official institution name' : 'Legal business name'} value={org.legalName} onChange={(v) => setOrg({ ...org, legalName: v })} errors={errors} autoComplete="organization" />
                    <Text id="organization.displayName" label="Display name" hint="The short name people know you by." value={org.displayName} onChange={(v) => setOrg({ ...org, displayName: v })} errors={errors} />
                    <Grid>
                      {isInstitution ? (
                        <Choice id="organization.institutionCategory" label="Institution category" value={org.institutionCategory} options={INSTITUTION_CATEGORIES} onChange={(v) => setOrg({ ...org, institutionCategory: v })} errors={errors} />
                      ) : (
                        <Choice id="organization.legalForm" label="Organisation type" value={org.legalForm} options={LEGAL_FORMS} onChange={(v) => setOrg({ ...org, legalForm: v })} errors={errors} />
                      )}
                      {!isInstitution && <Text id="organization.sector" label="Industry / sector" placeholder="e.g. Banking, Recruitment" value={org.sector} onChange={(v) => setOrg({ ...org, sector: v })} errors={errors} />}
                    </Grid>
                    <Grid>
                      <Choice id="organization.country" label={isInstitution ? 'Country' : 'Country of registration'} value={org.country} options={countries} onChange={(v) => setOrg({ ...org, country: v, region: '' })} errors={errors} />
                      <Region id="organization.region" country={org.country} value={org.region} onChange={(v) => setOrg({ ...org, region: v })} errors={errors} />
                    </Grid>
                    <Text id="organization.address" label={isInstitution ? 'Official address' : 'Business address'} value={org.address} onChange={(v) => setOrg({ ...org, address: v })} errors={errors} autoComplete="street-address" />
                    <Grid>
                      <Text id="organization.website" label={isInstitution ? 'Official website' : 'Business website'} optional type="url" placeholder="https://" value={org.website} onChange={(v) => setOrg({ ...org, website: v })} errors={errors} />
                      {isInstitution && (
                        <Text id="organization.officialEmailDomain" label="Official email domain" optional placeholder="e.g. unilorin.edu.ng" value={org.officialEmailDomain} onChange={(v) => setOrg({ ...org, officialEmailDomain: v })} errors={errors} />
                      )}
                    </Grid>
                  </Section>

                  <Section title="Registration" description="Used when ChekueIT reviews your organisation. Entering a number doesn't make the account verified.">
                    <Grid>
                      <Choice
                        id="organization.registrationScheme"
                        label={isInstitution ? 'Registration / accreditation type' : 'Registration type'}
                        optional
                        value={org.registrationScheme}
                        options={org.country === 'NG' ? REGISTRATION_SCHEMES : REGISTRATION_SCHEMES.filter((o) => !o.value.startsWith('cac_'))}
                        onChange={(v) => setOrg({ ...org, registrationScheme: v, registrationNumber: v === 'none' ? '' : org.registrationNumber })}
                        errors={errors}
                      />
                      {org.registrationScheme && org.registrationScheme !== 'none' && (
                        <Text
                          id="organization.registrationNumber"
                          label={isInstitution ? 'Registration / accreditation number' : 'Registration number'}
                          placeholder={org.registrationScheme === 'cac_rc' ? 'RC 1234567' : org.registrationScheme === 'cac_bn' ? 'BN 1234567' : org.registrationScheme === 'cac_it' ? 'IT 12345' : ''}
                          value={org.registrationNumber}
                          onChange={(v) => setOrg({ ...org, registrationNumber: v })}
                          errors={errors}
                        />
                      )}
                    </Grid>
                    <Grid>
                      {isInstitution && (
                        <Text id="organization.accreditationAuthority" label="Accreditation authority" optional placeholder="e.g. NUC, NBTE" value={org.accreditationAuthority} onChange={(v) => setOrg({ ...org, accreditationAuthority: v })} errors={errors} />
                      )}
                      <Text id="organization.taxId" label="Tax identification number (TIN)" optional value={org.taxId} onChange={(v) => setOrg({ ...org, taxId: v })} errors={errors} />
                    </Grid>
                  </Section>

                  <Section title="Authorised representative" description="The person responsible for this account. Usually you.">
                    <Grid>
                      <Text id="representative.fullName" label="Full name" value={rep.fullName} onChange={(v) => setRep({ ...rep, fullName: v })} errors={errors} autoComplete="name" />
                      <Text id="representative.jobTitle" label={isInstitution ? 'Official position' : 'Job title'} value={rep.jobTitle} onChange={(v) => setRep({ ...rep, jobTitle: v })} errors={errors} autoComplete="organization-title" />
                    </Grid>
                    <Grid>
                      <Text id="representative.email" label={isInstitution ? 'Official email' : 'Business email'} type="email" value={rep.email} onChange={(v) => setRep({ ...rep, email: v })} errors={errors} autoComplete="email" />
                      <Text id="representative.phone" label="Phone number" type="tel" value={rep.phone} onChange={(v) => setRep({ ...rep, phone: v })} errors={errors} autoComplete="tel" />
                    </Grid>
                  </Section>

                  <Section title="Intended use">
                    <Chips
                      id="organization.intendedUses"
                      label="What will you use ChekueIT for?"
                      options={isInstitution ? INSTITUTION_USES : BUSINESS_USES}
                      value={org.intendedUses}
                      onChange={(v) => setOrg({ ...org, intendedUses: v })}
                      errors={errors}
                    />
                  </Section>
                </>
              )}

              {Object.keys(errors).length > 0 && (
                <Notice tone="critical" icon={AlertCircle} className="mt-5">
                  Some details need attention. They are marked above.
                </Notice>
              )}
              <div className="mt-6 flex justify-between gap-3">
                <Button variant="ghost" icon={ArrowLeft} onClick={() => setStep('type')}>
                  Back
                </Button>
                <Button variant="primary" iconRight={ArrowRight} onClick={goReview}>
                  Review
                </Button>
              </div>
            </>
          )}

          {step === 'review' && accountType && (
            <>
              <h2 id="ob-title" className="text-xl font-semibold text-ink">Check your details</h2>
              <p className="text-sm text-ink-muted mt-1">You can go back and change anything before saving.</p>
              <Summary
                rows={[
                  ['Account type', needsApproval ? 'Personal use, until your application is approved' : TYPE_TEXT[accountType].title],
                  ['Name', `${person.firstName} ${person.lastName}`],
                  ['Display name', person.displayName],
                  ['Email', profile.email],
                  ['Country', labelOf(countries, person.country)],
                  ['State / region', person.region || '—'],
                  ['Time zone', zone ? zone.replace(/_/g, ' ') : `Same as this device (${deviceZone()})`],
                  ['Phone', person.phone || '—'],
                ]}
              />
              {accountType === 'developer' && (
                <Summary
                  title="Developer profile"
                  rows={[
                    ['Developer type', labelOf(DEVELOPER_TYPES, developer.developerType)],
                    ['Primary role', labelOf(DEVELOPER_ROLES, developer.primaryRole)],
                    ['Technology', labelOf(TECHNOLOGIES, developer.primaryTechnology)],
                    ['Use', developer.intents.map((i) => labelOf(DEVELOPER_INTENTS, i)).join(', ')],
                    ['Expected usage', labelOf(EXPECTED_USAGE, developer.expectedUsage)],
                    ['Project', developer.projectName || '—'],
                    ['Website', developer.websiteUrl || '—'],
                    ['GitHub / GitLab', developer.repositoryUrl || '—'],
                  ]}
                />
              )}
              {isOrg && (
                <Summary
                  title={isInstitution ? 'Institution' : 'Organisation'}
                  rows={[
                    ['Name', org.legalName],
                    ['Display name', org.displayName],
                    [isInstitution ? 'Category' : 'Type', isInstitution ? labelOf(INSTITUTION_CATEGORIES, org.institutionCategory) : labelOf(LEGAL_FORMS, org.legalForm)],
                    ...(!isInstitution ? ([['Sector', org.sector]] as Array<[string, string]>) : []),
                    ['Location', `${org.region}, ${labelOf(countries, org.country)}`],
                    ['Address', org.address],
                    ['Website', org.website || '—'],
                    ...(isInstitution ? ([['Email domain', org.officialEmailDomain || '—']] as Array<[string, string]>) : []),
                    ['Registration', org.registrationScheme && org.registrationScheme !== 'none' ? `${labelOf(REGISTRATION_SCHEMES, org.registrationScheme)}: ${org.registrationNumber}` : 'Not given'],
                    ['Tax ID', org.taxId || '—'],
                    ['Representative', `${rep.fullName}, ${rep.jobTitle}`],
                    ['Contact', `${rep.email} · ${rep.phone}`],
                    ['Use', org.intendedUses.map((i) => labelOf(isInstitution ? INSTITUTION_USES : BUSINESS_USES, i)).join(', ')],
                  ]}
                />
              )}
              <Notice tone="neutral" icon={CheckCircle2} className="mt-5">
                {accountType === 'personal' && 'You will get the verification tools: documents, QR codes and links.'}
                {accountType === 'developer' && 'Developer tools will be turned on: API keys, test (sandbox) keys and usage, within the free developer plan.'}
                {needsApproval && 'Next, you fill in the application for your organisation. You can use the personal tools while we review it.'}
                {isOrg && 'Your organisation keeps its records and review status.'}
              </Notice>
              {submitError && <Notice tone="critical" icon={AlertCircle} className="mt-4">{submitError}</Notice>}
              <div className="mt-6 flex justify-between gap-3">
                <Button variant="ghost" icon={ArrowLeft} onClick={() => setStep('details')} disabled={submitting}>
                  Back
                </Button>
                <Button variant="primary" loading={submitting} onClick={submit}>
                  {mode === 'required' ? 'Finish setup' : 'Save changes'}
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Summary({ title, rows }: { title?: string; rows: Array<[string, string]> }) {
  return (
    <div className="mt-5">
      {title && <h3 className="text-[15px] font-semibold text-ink mb-2">{title}</h3>}
      <dl className="rounded-2xl border border-line bg-surface divide-y divide-line">
        {rows.map(([k, v]) => (
          <div key={k} className="grid grid-cols-[minmax(0,9rem)_1fr] gap-3 px-4 py-2.5 text-[13px]">
            <dt className="text-ink-muted">{k}</dt>
            <dd className="text-ink min-w-0 wrap-break-word">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
