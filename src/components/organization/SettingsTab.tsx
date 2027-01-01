import { useEffect, useRef, useState, type FormEvent } from 'react';
import { toLogo } from '../../lib/logoImage';
import { OrgApiError, orgApi, orgError, type Org, type WebsiteProof } from '../../lib/orgApi';
import { AlertCircle, CheckCircle2, Lock, RefreshCw, Send } from '../ui/icons';
import { LOGO_BOX } from '../../shared/logo';
import { PrivateImage } from '../ui/PrivateImage';
import { Badge, Button, Card, CardHeader, Field, Input, Notice, Textarea } from '../ui/primitives';
import { LoadGate, STATUS_TEXT, StatusBadge, dayTime, useLoad } from './shared';

const FIELDS: Array<{ key: keyof Org & string; label: string; max: number; type?: string; hint?: string }> = [
  { key: 'name', label: 'Legal name', max: 140 },
  { key: 'displayName', label: 'Display name', max: 140, hint: 'The name people see.' },
  { key: 'officialDomain', label: 'Official domain', max: 253, hint: 'For example, college.edu.ng' },
  { key: 'website', label: 'Website', max: 253, type: 'url' },
  { key: 'registrationNumber', label: 'Registration or accreditation number', max: 40 },
  { key: 'sector', label: 'Sector', max: 80 },
  { key: 'contactEmail', label: 'Contact email', max: 254, type: 'email' },
  { key: 'region', label: 'State or region', max: 80 },
  { key: 'address', label: 'Address', max: 300 },
];
const KEYS = [...FIELDS.map((f) => f.key), 'description' as const];

/** Shows the DNS record to add, and checks it. */
function WebsiteProofCard({ org, onChanged }: { org: Org; onChanged: () => void }) {
  const { data, error, reload } = useLoad(() => orgApi.websiteProof(org.id), [org.id, org.officialDomain]);
  const [fresh, setFresh] = useState<WebsiteProof | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setFresh(null), [data]);
  const p = fresh ?? data;
  const check = async () => {
    setBusy(true);
    setProblem(null);
    try {
      setFresh(await orgApi.checkWebsite(org.id));
      onChanged();
    } catch (e) {
      setProblem(orgError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader
        title="Prove that you control your website"
        description="Add this record where you manage your domain. It helps the reviewer, and your public page shows it. It does not replace the review."
        action={p?.provedAtIso && <Badge tone="low" icon={CheckCircle2}>Proved</Badge>}
      />
      {!p ? <div className="mt-4"><LoadGate error={error} onRetry={reload} rows={1} /></div> : !p.domain ? (
        <p className="mt-3 text-sm text-ink-muted">Save your official domain first.</p>
      ) : (
        <>
          <dl className="mt-4 grid gap-3 sm:grid-cols-[auto_1fr] text-[13px]">
            <dt className="text-ink-muted">Type</dt><dd className="font-mono text-ink">TXT</dd>
            <dt className="text-ink-muted">Name</dt><dd className="font-mono text-ink wrap-anywhere">{p.recordName}</dd>
            <dt className="text-ink-muted">Value</dt><dd className="font-mono text-ink wrap-anywhere">{p.recordValue}</dd>
          </dl>
          {problem && <Notice tone="elevated" icon={AlertCircle} className="mt-4">{problem}</Notice>}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button size="sm" icon={RefreshCw} loading={busy} onClick={() => void check()}>{p.provedAtIso ? 'Check again' : 'Check the record'}</Button>
            {p.provedAtIso && <span className="text-[13px] text-ink-muted">Last confirmed {dayTime(p.provedAtIso)}. Keep the record in place.</span>}
          </div>
        </>
      )}
    </Card>
  );
}

/** The logo on the public page. ChekueIT approves each one first. */
function LogoCard({ org, onChanged }: { org: Org; onChanged: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'send' | 'remove' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async (what: 'send' | 'remove', work: () => Promise<unknown>) => {
    setBusy(what);
    setProblem(null);
    try {
      await work();
      onChanged();
    } catch (e) {
      setProblem(orgError(e));
    } finally {
      setBusy(null);
    }
  };
  const send = (file: File | undefined) => {
    if (input.current) input.current.value = ''; // the same file can be chosen again
    if (file) void run('send', async () => orgApi.sendLogo(org.id, await toLogo(file)));
  };
  return (
    <Card>
      <CardHeader title="Logo" description="Shown on your public page and in the search for organisations. ChekueIT approves each logo first." />
      {(org.logoId || org.logoWaitingId) && (
        <ul className="mt-4 flex flex-wrap gap-6">
          {org.logoId && (
            <li className="flex items-center gap-3">
              <PrivateImage path={orgApi.logoPath(org.id, 'live', org.logoId)} alt="Your logo" className={LOGO_BOX} />
              <Badge tone="low" icon={CheckCircle2}>On your public page</Badge>
            </li>
          )}
          {org.logoWaitingId && (
            <li className="flex items-center gap-3">
              <PrivateImage path={orgApi.logoPath(org.id, 'waiting', org.logoWaitingId)} alt="The logo you sent" className={LOGO_BOX} />
              <Badge>Waiting for approval</Badge>
            </li>
          )}
        </ul>
      )}
      {org.logoRefusedReason && <Notice tone="elevated" icon={AlertCircle} className="mt-4">ChekueIT: {org.logoRefusedReason}</Notice>}
      {problem && <Notice tone="critical" icon={AlertCircle} className="mt-4">{problem}</Notice>}
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" aria-label="Choose a logo" onChange={(e) => send(e.target.files?.[0])} />
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button size="sm" loading={busy === 'send'} disabled={busy !== null} onClick={() => input.current?.click()}>{org.logoId || org.logoWaitingId ? 'Choose another logo' : 'Choose a logo'}</Button>
        {(org.logoId || org.logoWaitingId) && <Button size="sm" variant="ghost" loading={busy === 'remove'} disabled={busy !== null} onClick={() => void run('remove', () => orgApi.removeLogo(org.id))}>Remove</Button>}
        <span className="text-[13px] text-ink-muted">PNG, JPEG or WebP, at least 64 pixels. Use only a logo that is yours.</span>
      </div>
    </Card>
  );
}

export function SettingsTab({ org, onChanged }: { org: Org; onChanged: () => void }) {
  const { data, error, reload } = useLoad(() => orgApi.settings(org.id), [org.id]);
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<'save' | 'reply' | 'public' | 'lift' | null>(null);
  const [problem, setProblem] = useState<{ field?: string; text: string } | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (data) setForm(Object.fromEntries(KEYS.map((k) => [k, String(data.organization[k] ?? '')])));
  }, [data]);

  if (!data) return <LoadGate error={error} onRetry={reload} />;
  const o = data.organization;
  const canEdit = o.role === 'owner';
  const dirty = KEYS.some((k) => (form[k] ?? '') !== String(o[k] ?? ''));

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('save');
    setProblem(null);
    setSaved(null);
    try {
      await orgApi.saveSettings(org.id, form);
      setSaved('Details saved.');
      reload();
      onChanged();
    } catch (err) {
      setProblem({ field: err instanceof OrgApiError ? err.field : undefined, text: orgError(err) });
    } finally {
      setBusy(null);
    }
  };

  const reply = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('reply');
    setProblem(null);
    try {
      await orgApi.replyToReviewer(org.id, message);
      setMessage('');
      setSaved('Reply sent. Your organisation is back in the review queue.');
      reload();
      onChanged();
    } catch (err) {
      setProblem({ text: orgError(err) });
    } finally {
      setBusy(null);
    }
  };

  const askToLift = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('lift');
    setProblem(null);
    try {
      await orgApi.askReinstatement(org.id, message);
      setMessage('');
      setSaved('Request sent. ChekueIT will look at it and tell you the decision.');
      reload();
      onChanged();
    } catch (err) {
      setProblem({ text: orgError(err) });
    } finally {
      setBusy(null);
    }
  };

  const togglePublic = async () => {
    setBusy('public');
    setProblem(null);
    setSaved(null);
    try {
      await orgApi.setPublicCheck(org.id, !o.publicCheck);
      reload();
      onChanged();
    } catch (err) {
      setProblem({ text: orgError(err) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      {saved && <Notice tone="low" icon={CheckCircle2}>{saved}</Notice>}
      {problem && !problem.field && <Notice tone="critical" icon={AlertCircle}>{problem.text}</Notice>}
      <Card>
        <CardHeader title="Review" description={STATUS_TEXT[o.verificationStatus].text} action={<StatusBadge status={o.verificationStatus} />} />
        {o.reviewReason && o.verificationStatus !== 'verified' && <p className="mt-3 text-sm text-ink wrap-anywhere">Reviewer: {o.reviewReason}</p>}
        {data.canReply && (
          <form onSubmit={reply} className="mt-4 space-y-3">
            <Field label="Your reply" htmlFor="org-reply" hint="Correct your details below first if the reviewer asked for that.">
              <Textarea id="org-reply" rows={4} required minLength={10} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} />
            </Field>
            <Button type="submit" variant="primary" icon={Send} loading={busy === 'reply'}>Send and ask for another review</Button>
          </form>
        )}
        {o.reinstatementRequestedAtIso && <Notice tone="neutral" className="mt-4">You asked ChekueIT on {dayTime(o.reinstatementRequestedAtIso)} to lift the suspension. It stays until we decide.</Notice>}
        {data.canAskReinstatement && (
          <form onSubmit={askToLift} className="mt-4 space-y-3">
            <Field label="Ask for the suspension to be lifted" htmlFor="org-lift" hint="Explain what went wrong and what you changed.">
              <Textarea id="org-lift" rows={4} required minLength={20} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} />
            </Field>
            <Button type="submit" variant="primary" icon={Send} loading={busy === 'lift'}>Send request</Button>
          </form>
        )}
        {data.replies.length > 0 && (
          <ul className="mt-4 divide-y divide-line border-t border-line">
            {data.replies.map((r) => (
              <li key={r.id} className="py-3 text-[13px]">
                <p className="text-ink wrap-anywhere whitespace-pre-line">{r.message}</p>
                <p className="text-xs text-ink-faint mt-1">You replied {dayTime(r.createdAtIso)}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card>
        <CardHeader
          title="Public page"
          description={o.verificationStatus === 'verified' ? 'Shows that ChekueIT has verified your organisation.' : 'Appears once your organisation is verified.'}
          action={o.verificationStatus === 'verified' && <a className="text-[13px] font-medium text-brand hover:underline whitespace-nowrap" href={`/issuers/${encodeURIComponent(o.id)}`} target="_blank" rel="noreferrer">View page</a>}
        />
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[13px] text-ink-muted min-w-0 flex-1 basis-64">
            <strong className="text-ink">Certificate checks are {o.publicCheck ? 'on' : 'off'}.</strong> When on, anyone can enter a reference number and see whether it is genuine, its type and its date. Names are never shown.
          </p>
          {canEdit && <Button size="sm" variant={o.publicCheck ? 'secondary' : 'primary'} loading={busy === 'public'} onClick={() => void togglePublic()}>{o.publicCheck ? 'Turn off' : 'Turn on'}</Button>}
        </div>
      </Card>
      {canEdit && o.verificationStatus === 'verified' && <LogoCard org={o} onChanged={() => { reload(); onChanged(); }} />}
      {canEdit && <WebsiteProofCard org={o} onChanged={onChanged} />}
      <Card>
        <CardHeader title="Details" description={canEdit ? undefined : 'Only the owner can change these.'} />
        {canEdit && data.lockedFields.length > 0 && (
          <Notice tone="neutral" icon={Lock} className="mt-3">
            Details ChekueIT has reviewed are locked. <a className="underline" href="/developers/support">Contact support</a> to change them.
          </Notice>
        )}
        <form onSubmit={save} className="mt-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {FIELDS.map((f) => (
              <Field key={f.key} label={f.label} hint={f.hint} htmlFor={`org-${f.key}`} error={problem?.field === f.key ? problem.text : undefined}>
                <Input id={`org-${f.key}`} type={f.type ?? 'text'} maxLength={f.max} disabled={!canEdit || data.lockedFields.includes(f.key)} value={form[f.key] ?? ''} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
              </Field>
            ))}
          </div>
          <Field label="About your organisation" optional htmlFor="org-description" hint="Shown on your public page as your own words. ChekueIT does not check it.">
            <Textarea id="org-description" rows={3} maxLength={600} disabled={!canEdit} value={form.description ?? ''} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
          {canEdit && <Button type="submit" variant="primary" loading={busy === 'save'} disabled={!dirty}>Save changes</Button>}
        </form>
      </Card>
    </div>
  );
}
