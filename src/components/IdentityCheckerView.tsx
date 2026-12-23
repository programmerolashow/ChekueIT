import { useState, type FormEvent } from 'react';
import { getAuthToken } from '../lib/auth';
import { draftFromIdentity } from '../lib/reportDraft';
import type { IdentityClassification, IdentityFinding, IdentityReport } from '../types/identity';
import { ReportPrompt } from './community/ReportPrompt';
import { AlertTriangle, CheckCircle2, Globe, HelpCircle, ShieldAlert, ShieldCheck, UserCheck, type IconComponent } from './ui/icons';
import { Button, Card, CardHeader, cx, Field, Input, Notice, PageHeader, Textarea } from './ui/primitives';

const CLASS_META: Record<IdentityClassification, { label: string; tone: string; Icon: IconComponent }> = {
  confirmed: { label: 'Confirmed official', tone: 'bg-risk-low-soft text-risk-low-ink', Icon: ShieldCheck },
  unverified: { label: 'Unverified', tone: 'bg-sunken text-ink', Icon: HelpCircle },
  suspicious: { label: 'Suspicious', tone: 'bg-risk-elevated-soft text-risk-elevated-ink', Icon: AlertTriangle },
  impersonating: { label: 'Likely impersonation', tone: 'bg-risk-critical-soft text-risk-critical-ink', Icon: ShieldAlert },
};

const SEVERITY_DOT: Record<IdentityFinding['severity'], string> = {
  positive: 'bg-risk-low',
  info: 'bg-ink-faint',
  warning: 'bg-risk-elevated',
  danger: 'bg-risk-critical',
};

const EXAMPLES: Array<{ label: string; values: Partial<Record<'website' | 'email' | 'claimedOrganization' | 'message', string>> }> = [
  { label: 'Fake bank email', values: { email: 'GTBank Customer Care <support.gtbank@gmail.com>', message: 'Your account will be blocked within 24 hours. Send the OTP we just sent you to verify.' } },
  { label: 'Lookalike site', values: { website: 'https://paypa1.com/signin', claimedOrganization: 'PayPal' } },
  { label: 'Official site', values: { website: 'https://www.jamb.gov.ng' } },
];

export function IdentityCheckerView() {
  const [website, setWebsite] = useState('');
  const [email, setEmail] = useState('');
  const [claimedOrganization, setClaimed] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<IdentityReport | null>(null);

  const empty = !website.trim() && !email.trim() && !message.trim();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (empty || busy) return;
    setBusy(true);
    setError(null);
    try {
      const token = await getAuthToken().catch(() => null);
      const res = await fetch('/api/analyze/identity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ website, email, claimedOrganization, message }),
      });
      const data = (await res.json().catch(() => ({}))) as { report?: IdentityReport; error?: string };
      if (!res.ok || !data.report) throw new Error(data.error || 'The check could not be completed.');
      setReport(data.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The check could not be completed.');
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setReport(null);
    setError(null);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Check an identity"
        description="Is this website, email or sender really who they claim to be? ChekueIT compares it with official domains, looks for imitation, and checks registration, certificates and threat feeds."
      />

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-6 items-start">
        {report ? (
          <IdentityResult report={report} onReset={reset} />
        ) : (
          <Card>
            <form onSubmit={submit} className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <span className="text-xs text-ink-faint self-center">Try:</span>
                {EXAMPLES.map((ex) => (
                  <button
                    key={ex.label}
                    type="button"
                    className="text-xs px-3 py-1 rounded-full border border-line text-ink-muted hover:text-ink hover:border-ink-faint"
                    onClick={() => {
                      setWebsite(ex.values.website ?? '');
                      setEmail(ex.values.email ?? '');
                      setClaimed(ex.values.claimedOrganization ?? '');
                      setMessage(ex.values.message ?? '');
                    }}
                  >
                    {ex.label}
                  </button>
                ))}
              </div>
              <Field label="Website" htmlFor="id-website" optional hint="The site that claims to be the organisation.">
                <Input id="id-website" leadingIcon={Globe} placeholder="https://…" value={website} onChange={(e) => setWebsite(e.target.value)} inputMode="url" autoComplete="off" />
              </Field>
              <Field label="Sender's email" htmlFor="id-email" optional hint='Paste it with the name, like "GTBank Care <care@…>", to catch name/domain mismatches.'>
                <Input id="id-email" placeholder="Name <address@domain>" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
              </Field>
              <Field label="Who do they claim to be?" htmlFor="id-claim" optional hint="A bank, company, school or agency name.">
                <Input id="id-claim" placeholder="e.g. Access Bank" value={claimedOrganization} onChange={(e) => setClaimed(e.target.value)} autoComplete="off" />
              </Field>
              <Field label="Their message" htmlFor="id-message" optional hint="Treated only as text to inspect. Nothing in it is followed as an instruction.">
                <Textarea id="id-message" rows={4} maxLength={4000} placeholder="Paste the message, job offer or request…" value={message} onChange={(e) => setMessage(e.target.value)} />
              </Field>
              {error && <Notice tone="critical" icon={AlertTriangle}>{error}</Notice>}
              <Button type="submit" variant="primary" block icon={UserCheck} loading={busy} disabled={empty}>
                {busy ? 'Checking…' : 'Check identity'}
              </Button>
              <p className="text-xs text-ink-faint text-center">Enter at least a website, an email address or a message.</p>
            </form>
          </Card>
        )}

        <Card>
          <div className="text-[11px] font-semibold tracking-wider text-ink-faint uppercase mb-3">What we check</div>
          <ul className="space-y-3 text-[13px]">
            <li><div className="font-medium text-ink">Official domains</div><div className="text-ink-muted">Nigerian banks, fintechs, agencies and universities, plus every organisation ChekueIT has verified.</div></li>
            <li><div className="font-medium text-ink">Imitation tricks</div><div className="text-ink-muted">Look-alike letters, misspellings, brand-plus-bait names and brands hidden in subdomains.</div></li>
            <li><div className="font-medium text-ink">Age and history</div><div className="text-ink-muted">Registration date (RDAP), first public certificate, and threat feeds.</div></li>
            <li><div className="font-medium text-ink">Sender and message</div><div className="text-ink-muted">Free mailboxes posing as companies, name/domain mismatches, and requests for codes or fees.</div></li>
          </ul>
        </Card>
      </div>
    </div>
  );
}

function IdentityResult({ report, onReset }: { report: IdentityReport; onReset: () => void }) {
  const meta = CLASS_META[report.classification];
  return (
    <div className="space-y-4 min-w-0">
      <Card>
        <div className={cx('rounded-2xl px-4 py-3 flex items-start gap-3', meta.tone)}>
          <meta.Icon weight="bold" className="size-5 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <div className="text-sm font-semibold">
              {meta.label} <span className="font-normal opacity-80">· {report.confidence} confidence</span>
            </div>
            <p className="text-[13px] mt-0.5 leading-5">{report.summary}</p>
          </div>
        </div>

        <ReportPrompt draft={draftFromIdentity(report)} className="mt-3" />

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4 text-[13px]">
          <div>
            <dt className="text-ink-faint text-xs">Claimed identity</dt>
            <dd className="text-ink font-medium">
              {report.claimedIdentity ? report.claimedIdentity.name : 'Not stated'}
              {report.claimedIdentity?.verifiedByChekueIT && <span className="ml-1.5 text-xs text-risk-low-ink">Verified by ChekueIT</span>}
            </dd>
            {report.claimedIdentity && <dd className="text-xs text-ink-muted font-mono wrap-anywhere">{report.claimedIdentity.officialDomains.join(', ')}</dd>}
          </div>
          <div>
            <dt className="text-ink-faint text-xs">Examined</dt>
            <dd className="text-ink font-mono text-xs wrap-anywhere">
              {[report.examined.websiteDomain, report.examined.emailDomain].filter(Boolean).join(' · ') || 'Message text only'}
            </dd>
          </div>
        </dl>
      </Card>

      <Card>
        <CardHeader title="Evidence" description="What was actually checked, and what it showed." />
        <ul className="mt-3 space-y-3">
          {report.findings.map((f, i) => (
            <li key={i} className="flex gap-3">
              <span className={cx('size-2 rounded-full mt-1.5 shrink-0', SEVERITY_DOT[f.severity])} aria-hidden />
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-ink">{f.title}</div>
                <div className="text-xs text-ink-muted leading-5 wrap-anywhere">{f.detail}</div>
              </div>
            </li>
          ))}
        </ul>
        {report.threatIntel.length > 0 && (
          <div className="mt-4 text-xs text-ink-faint">
            Threat feeds: {report.threatIntel.map((t) => `${t.provider} (${t.status})`).join(', ')}
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="What to do" />
        <ul className="mt-2 space-y-1.5 text-[13px] text-ink">
          {report.nextSteps.map((s) => (
            <li key={s} className="flex gap-2"><CheckCircle2 className="size-4 shrink-0 mt-0.5 text-ink-faint" />{s}</li>
          ))}
        </ul>
        <div className="mt-4 pt-3 border-t border-line">
          <div className="text-xs font-medium text-ink-muted mb-1">What this check cannot tell you</div>
          <ul className="text-xs text-ink-faint space-y-1 list-disc pl-4">
            {report.limits.map((l) => <li key={l}>{l}</li>)}
          </ul>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-mono text-ink-faint">{report.referenceId}</span>
          <Button onClick={onReset}>Check another identity</Button>
        </div>
      </Card>
    </div>
  );
}
