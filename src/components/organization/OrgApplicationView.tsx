import { dateLocale, inZone } from '../../i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { INSTITUTION_CATEGORIES, REGISTRATION_SCHEMES, ACCOUNT_TYPES } from '../../shared/onboarding';
import {
  APPLICATION_CATEGORIES, APPLICATION_STATUS, DOCUMENT_KINDS, EDITABLE, isInstitutionCategory, MAX_DOCUMENT_MB, MAX_DOCUMENTS, OPEN,
  type ApplicationForm, type DocumentKind, type MyApplications, type OrgApplication,
} from '../../shared/orgApplication';
import { orgApplicationApi } from '../../lib/orgApplicationApi';
import { sectionHref } from '../../lib/router';
import { refreshProfile, type UserProfileDoc } from '../../lib/storageService';
import { Choice, Grid, Region, Text, useCountries, type Errors } from '../onboarding/fields';
import { AlertCircle, ArrowLeft, CheckCircle2, FileText, Trash2, Upload } from '../ui/icons';
import { Badge, Button, Card, CardHeader, ConfirmDialog, cx, Field, IconButton, Input, Notice, PageHeader, Select, Skeleton, Textarea } from '../ui/primitives';

const EMPTY: ApplicationForm = {
  fullName: '', phone: '', jobTitle: '', category: '', institutionCategory: '', legalName: '', country: 'NG', region: '', city: '', website: '', email: '',
  registrationScheme: '', registrationNumber: '', description: '', reason: '', authorityEvidence: '', additionalInfo: '',
};
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(dateLocale(), inZone({ dateStyle: 'medium', timeStyle: 'short' })) : '—');
const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');

function formFrom(d: MyApplications, app: OrgApplication | null): ApplicationForm {
  const base: ApplicationForm = { ...EMPTY, fullName: d.prefill.fullName, phone: d.prefill.phone, country: d.prefill.country };
  if (!app) return base;
  const out = { ...base };
  for (const k of Object.keys(EMPTY) as Array<keyof ApplicationForm>) if (app[k]) out[k] = app[k];
  return out;
}

/** Apply for an organisation account, follow the review and answer questions. */
export function OrgApplicationView({ profile, onProfileUpdated }: { profile: UserProfileDoc; onProfileUpdated: (p: UserProfileDoc) => void }) {
  const [data, setData] = useState<MyApplications | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [again, setAgain] = useState(false);
  const [sent, setSent] = useState(false);
  const refreshed = useRef(false);

  const load = useCallback(() => {
    setError(null);
    orgApplicationApi.mine().then(setData).catch((e) => setError(message(e)));
  }, []);
  useEffect(load, [load]);

  const latest = data?.applications[0] ?? null;
  // Approved since this page was opened: load the new tools without signing in again.
  useEffect(() => {
    if (latest?.status !== 'approved' || profile.features?.includes('organization') || refreshed.current) return;
    refreshed.current = true;
    refreshProfile().then(onProfileUpdated).catch(() => {});
  }, [latest, profile.features, onProfileUpdated]);

  const editable = latest && EDITABLE.includes(latest.status) ? latest : null;
  const isOpen = !!latest && OPEN.includes(latest.status);
  const showForm = !!data && (!!editable || (data.canApply && (!latest || again)));

  return (
    <div className="space-y-5 max-w-3xl">
      <PageHeader
        title="Organization account"
        description="Apply to use ChekueIT for a business, organisation or institution. An administrator reviews every application."
        actions={<Button size="sm" icon={ArrowLeft} onClick={() => { window.location.hash = sectionHref('settings'); }}>Settings</Button>}
      />
      {error && !data && <Notice tone="critical" icon={AlertCircle} action={<Button size="sm" onClick={load}>Retry</Button>}>{error}</Notice>}
      {!data && !error && <div className="space-y-3" aria-busy="true"><Skeleton className="h-32" /><Skeleton className="h-64" /></div>}

      {sent && (
        <Card>
          <div role="status" className="flex gap-3">
            <CheckCircle2 weight="bold" className="size-6 text-brand shrink-0" />
            <div className="space-y-3 text-sm text-ink leading-6">
              <p className="font-medium">Your Organization Account application has been submitted successfully.</p>
              <p>Our team will review the information provided. You can monitor your application status from your account settings.</p>
              <p>Thank you for choosing ChekueIT.</p>
            </div>
          </div>
        </Card>
      )}

      {data && latest && latest.status !== 'draft' && !(again && !isOpen) && (
        <StatusCard
          app={latest}
          canApplyAgain={data.canApply && !isOpen && latest.status !== 'approved'}
          nextAllowedAtIso={latest.status === 'rejected' ? data.nextAllowedAtIso : null}
          onAgain={() => { setSent(false); setAgain(true); }}
          onChanged={(d) => { setData(d); setSent(false); }}
        />
      )}
      {data && !latest && !data.canApply && (
        <Notice tone="neutral" icon={CheckCircle2}>This account already has organisation tools. Open Organisation in the menu.</Notice>
      )}
      {showForm && (
        <ApplicationFormCard
          key={editable?.id ?? 'new'}
          data={data!}
          app={editable}
          email={profile.email}
          onChanged={setData}
          onSubmitted={(d) => { setData(d); setAgain(false); setSent(true); window.scrollTo({ top: 0 }); }}
        />
      )}
    </div>
  );
}

function StatusCard({ app, canApplyAgain, nextAllowedAtIso, onAgain, onChanged }: { app: OrgApplication; canApplyAgain: boolean; nextAllowedAtIso: string | null; onAgain: () => void; onChanged: (d: MyApplications) => void }) {
  const st = APPLICATION_STATUS[app.status];
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const withdraw = async () => {
    setBusy(true);
    setProblem(null);
    try {
      onChanged(await orgApplicationApi.withdraw());
    } catch (e) {
      setProblem(message(e));
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };
  return (
    <Card className="space-y-4">
      <CardHeader title={app.legalName || 'Your application'} description={`Reference ${app.reference}`} action={<Badge tone={st.tone}>{st.label}</Badge>} />
      <p className="text-sm text-ink leading-6">{st.text}</p>
      {app.feedback && (app.status === 'more_info_required' || app.status === 'rejected' || app.status === 'approved') && (
        <Notice tone={app.status === 'approved' ? 'low' : 'elevated'}>
          <span className="block font-medium">{app.status === 'rejected' ? 'Reason' : 'Message from our team'}</span>
          <span className="whitespace-pre-line">{app.feedback}</span>
        </Notice>
      )}
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
        <div><dt className="text-ink-muted">Submitted</dt><dd className="text-ink">{when(app.submittedAtIso)}</dd></div>
        <div><dt className="text-ink-muted">Last updated</dt><dd className="text-ink">{when(app.updatedAtIso)}</dd></div>
        <div className="sm:col-span-2">
          <dt className="text-ink-muted">Next step</dt>
          <dd className="text-ink">{nextAllowedAtIso ? `Read the reason. You can send a new application after ${new Date(nextAllowedAtIso).toLocaleDateString(dateLocale(), inZone({ dateStyle: 'long' }))}.` : st.next}</dd>
        </div>
      </dl>
      {app.history.length > 0 && (
        <details className="text-[13px]">
          <summary className="cursor-pointer text-ink-muted underline">Show history</summary>
          <ol className="mt-2 divide-y divide-line">
            {app.history.map((h, i) => (
              <li key={i} className="py-2 flex justify-between gap-3">
                <span className="text-ink">{APPLICATION_STATUS[h.status].label}</span>
                <span className="text-ink-faint">{when(h.atIso)}</span>
              </li>
            ))}
          </ol>
        </details>
      )}
      {problem && <Notice tone="critical" icon={AlertCircle}>{problem}</Notice>}
      <div className="flex flex-wrap gap-2">
        {app.status === 'approved' && <Button variant="primary" onClick={() => { window.location.hash = sectionHref('organization'); }}>Open organisation</Button>}
        {canApplyAgain && <Button variant="primary" onClick={onAgain}>New application</Button>}
        {OPEN.includes(app.status) && <Button variant="ghost" onClick={() => setConfirming(true)}>Withdraw application</Button>}
      </div>
      <ConfirmDialog
        open={confirming}
        title="Withdraw this application?"
        description="Our team stops reviewing it. You can send a new application later."
        confirmLabel="Withdraw"
        busy={busy}
        onConfirm={withdraw}
        onCancel={() => setConfirming(false)}
      />
    </Card>
  );
}

function ApplicationFormCard({ data, app, email, onChanged, onSubmitted }: {
  data: MyApplications;
  app: OrgApplication | null;
  email: string;
  onChanged: (d: MyApplications) => void;
  onSubmitted: (d: MyApplications) => void;
}) {
  const countries = useCountries();
  const [form, setForm] = useState(() => formFrom(data, app));
  const [errors, setErrors] = useState<Errors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState<'draft' | 'submit' | 'file' | null>(null);
  const [kind, setKind] = useState<DocumentKind>('registration');
  const fileRef = useRef<HTMLInputElement>(null);
  const docs = app?.documents ?? [];
  const set = (patch: Partial<ApplicationForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setSaved(false);
    setErrors((e) => {
      const next = { ...e };
      for (const k of Object.keys(patch)) delete next[k];
      return next;
    });
  };
  const text = (id: keyof ApplicationForm, label: string, extra: { optional?: boolean; hint?: string; type?: string; placeholder?: string; autoComplete?: string } = {}) => (
    <Text id={id} label={label} value={form[id]} onChange={(v) => set({ [id]: v })} errors={errors} {...extra} />
  );
  const area = (id: 'description' | 'reason' | 'authorityEvidence' | 'additionalInfo', label: string, extra: { optional?: boolean; hint?: string } = {}) => (
    <Field label={label} htmlFor={`ob-${id}`} error={errors[id]} {...extra}>
      <Textarea id={`ob-${id}`} rows={3} maxLength={1000} value={form[id]} aria-invalid={errors[id] ? true : undefined} onChange={(e) => set({ [id]: e.target.value })} />
    </Field>
  );

  const act = async (what: 'draft' | 'submit' | 'file', run: () => Promise<void>) => {
    setBusy(what);
    setProblem(null);
    setSaved(false);
    try {
      await run();
    } catch (e) {
      const field = (e as { field?: string }).field;
      if (field && field !== 'documents') {
        setErrors({ [field]: message(e) });
        setProblem('Some details need attention. They are marked above.');
        document.getElementById(`ob-${field}`)?.focus();
      } else setProblem(message(e));
    } finally {
      setBusy(null);
    }
  };
  const saveDraft = () => act('draft', async () => { onChanged(await orgApplicationApi.saveDraft(form)); setSaved(true); });
  const submit = () => act('submit', async () => onSubmitted(await orgApplicationApi.submit(form)));
  const upload = (file: File) =>
    act('file', async () => {
      if (file.size > MAX_DOCUMENT_MB * 1024 * 1024) throw new Error(`Each file must be under ${MAX_DOCUMENT_MB} MB.`);
      await orgApplicationApi.saveDraft(form); // a new draft reloads this form, so keep what was typed
      onChanged(await orgApplicationApi.upload(kind, file));
    });

  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
      <Card className="space-y-4">
        <CardHeader title="About you" />
        <Grid>
          {text('fullName', 'Full name', { autoComplete: 'name' })}
          <Field label="Email" hint="From your sign-in account."><Input value={email} readOnly disabled /></Field>
          {text('phone', 'Phone number', { type: 'tel', autoComplete: 'tel' })}
          <Field label="Current account type"><Input value={ACCOUNT_TYPES.find((t) => t.value === data.prefill.accountType)?.label ?? 'Personal use'} readOnly disabled /></Field>
        </Grid>
        {text('jobTitle', 'Your position in the organisation', { autoComplete: 'organization-title' })}
      </Card>

      <Card className="space-y-4">
        <CardHeader title="Organisation" />
        <Field label="Category" error={errors.category}>
          <div id="ob-category" tabIndex={-1} role="radiogroup" aria-label="Category" className="grid grid-cols-1 sm:grid-cols-2 gap-3 outline-none">
            {APPLICATION_CATEGORIES.map((c) => (
              <label key={c.value} className={cx('block rounded-2xl border p-4 cursor-pointer transition-colors focus-within:border-brand', form.category === c.value ? 'border-brand bg-brand-soft/50' : 'border-line hover:border-line-strong')}>
                <span className="flex items-center gap-2 text-sm font-medium text-ink">
                  <input type="radio" name="category" value={c.value} checked={form.category === c.value} onChange={() => set({ category: c.value, institutionCategory: isInstitutionCategory(c.value) ? form.institutionCategory : '' })} className="accent-brand" />
                  {c.label}
                </span>
                <span className="block text-[13px] text-ink-muted mt-1 leading-5">{c.text}</span>
              </label>
            ))}
          </div>
        </Field>
        {isInstitutionCategory(form.category) && (
          <Choice id="institutionCategory" label="Type of institution" value={form.institutionCategory} options={INSTITUTION_CATEGORIES} onChange={(v) => set({ institutionCategory: v })} errors={errors} />
        )}
        {text('legalName', 'Legal or operating name', { autoComplete: 'organization' })}
        <Grid>
          <Choice id="country" label="Country" value={form.country} options={countries} onChange={(v) => set({ country: v, region: '', registrationScheme: '', registrationNumber: '' })} errors={errors} />
          <Region id="region" country={form.country} value={form.region} onChange={(v) => set({ region: v })} errors={errors} />
          {text('city', 'City', { autoComplete: 'address-level2' })}
          {text('website', 'Website', { optional: true, type: 'url', placeholder: 'https://' })}
        </Grid>
        {text('email', 'Organisation email', { type: 'email' })}
        {area('description', 'What does the organisation do?')}
        {area('reason', 'Why do you need an organisation account?')}
      </Card>

      <Card className="space-y-4">
        <CardHeader title="Verification" description="Give a registration number, or attach a document that shows the organisation exists. Not registered? A letter, licence, permit or official notice also helps." />
        <Grid>
          <Choice id="registrationScheme" label="Registration type" optional value={form.registrationScheme}
            options={form.country === 'NG' ? REGISTRATION_SCHEMES : REGISTRATION_SCHEMES.filter((o) => !o.value.startsWith('cac_'))}
            onChange={(v) => set({ registrationScheme: v, registrationNumber: v && v !== 'none' ? form.registrationNumber : '' })} errors={errors} />
          {form.registrationScheme && form.registrationScheme !== 'none' && text('registrationNumber', 'Registration number')}
        </Grid>
        <Field label="Documents" optional hint={`PDF, PNG, JPEG or WebP, up to ${MAX_DOCUMENT_MB} MB each and ${MAX_DOCUMENTS} files. Only our reviewers can see them.`}>
          <div className="space-y-3">
            {docs.length > 0 && (
              <ul className="rounded-2xl border border-line divide-y divide-line">
                {docs.map((d) => (
                  <li key={d.id} className="px-4 py-2.5 flex items-center gap-3 text-[13px]">
                    <FileText className="size-4.5 text-ink-faint shrink-0" />
                    <button type="button" className="min-w-0 flex-1 text-start" onClick={() => orgApplicationApi.openDocument(d.id, d.name).catch((e) => setProblem(message(e)))}>
                      <span className="block text-ink truncate">{d.name}</span>
                      <span className="block text-ink-faint">{DOCUMENT_KINDS.find((k) => k.value === d.kind)?.label} · {size(d.size)}</span>
                    </button>
                    <IconButton icon={Trash2} label={`Remove ${d.name}`} disabled={busy !== null} onClick={() => act('file', async () => onChanged(await orgApplicationApi.removeDocument(d.id)))} />
                  </li>
                ))}
              </ul>
            )}
            {docs.length < MAX_DOCUMENTS && (
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="flex-1"><Select aria-label="What the document shows" value={kind} onChange={(e) => setKind(e.target.value as DocumentKind)}>{DOCUMENT_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</Select></div>
                <Button icon={Upload} loading={busy === 'file'} disabled={busy !== null} onClick={() => fileRef.current?.click()}>Attach file</Button>
                <input ref={fileRef} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className="hidden" aria-label="Attach file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f); }} />
              </div>
            )}
          </div>
        </Field>
        {area('authorityEvidence', 'How can we confirm you act for this organisation?', { optional: true, hint: 'For example, a staff page, or who we can contact.' })}
        {area('additionalInfo', 'Anything else we should know?', { optional: true })}
      </Card>

      {problem && <Notice tone="critical" icon={AlertCircle}>{problem}</Notice>}
      {saved && <Notice tone="low" icon={CheckCircle2}>Draft saved. You can finish it later.</Notice>}
      <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
        {(!app || app.status === 'draft') && <Button loading={busy === 'draft'} disabled={busy !== null} onClick={saveDraft}>Save draft</Button>}
        <Button type="submit" variant="primary" loading={busy === 'submit'} disabled={busy !== null}>{app?.status === 'more_info_required' ? 'Submit again' : 'Submit application'}</Button>
      </div>
    </form>
  );
}
