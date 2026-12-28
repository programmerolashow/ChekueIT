import { dateLocale, inZone } from '../../i18n';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { clearReportDraft, peekReportDraft, REPORT_DRAFT_EVENT } from '../../lib/reportDraft';
import { CommunityApiError, communityApi, type NewReport } from '../../lib/communityApi';
import {
  INDICATOR_STATUS_LABEL,
  KIND_LABEL,
  REPORT_CATEGORY_LABEL,
  REPORT_STATUS_LABEL,
  type CommunityDashboard,
  type MyCommunityReport,
} from '../../types/community';
import { AlertTriangle, CheckCircle2, Lock, ShieldAlert, Users } from '../ui/icons';
import { Badge, Button, Card, CardHeader, cx, EmptyState, Field, Input, Notice, PageHeader, SegmentedControl, Select, Skeleton, Textarea } from '../ui/primitives';

type Section = 'dashboard' | 'report' | 'mine';

/** Which identifier to ask for, per category (first is the default). Mirrors the server list. */
const CATEGORY_KINDS: Record<string, string[]> = {
  suspicious_url: ['url'],
  fake_website: ['url'],
  qr_code: ['url', 'payment_account', 'message'],
  phone_number: ['phone'],
  email_address: ['email'],
  scam_message: ['message', 'phone', 'email', 'url'],
  fake_job: ['email', 'url', 'phone', 'handle'],
  impersonation: ['handle', 'url', 'email', 'phone'],
  payment_request: ['payment_account', 'phone', 'url'],
  fake_business: ['url', 'phone', 'email', 'handle'],
  fake_document: ['email', 'phone', 'url', 'handle'],
};

const SUBJECT_PLACEHOLDER: Record<string, string> = {
  url: 'https://…',
  phone: '0803 000 0000',
  email: 'name@example.com',
  handle: '@account_name',
  payment_account: 'Account number',
  message: '',
};

const MAX_FILE = 3 * 1024 * 1024;

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('The file could not be read.'));
    r.readAsDataURL(file);
  });
}

export function CommunityView({ signedIn, onSignIn }: { signedIn: boolean; onSignIn: () => void }) {
  const [section, setSection] = useState<Section>(() => (peekReportDraft() ? 'report' : 'dashboard'));
  /** Bumped when a check result starts a report while this page is already open. */
  const [formKey, setFormKey] = useState(0);
  useEffect(() => {
    const onDraft = () => {
      setSection('report');
      setFormKey((k) => k + 1);
    };
    window.addEventListener(REPORT_DRAFT_EVENT, onDraft);
    return () => window.removeEventListener(REPORT_DRAFT_EVENT, onDraft);
  }, []);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Community reports"
        description="Report scams you come across and see what others are reporting. Every report is reviewed by a ChekueIT moderator before it is used to warn anyone."
      />
      <SegmentedControl
        label="Community sections"
        value={section}
        onChange={setSection}
        options={[
          { value: 'dashboard', label: 'Community dashboard' },
          { value: 'report', label: 'Report a scam' },
          { value: 'mine', label: 'My reports' },
        ]}
      />
      {section === 'dashboard' && <Dashboard onReport={() => setSection('report')} />}
      {section !== 'dashboard' && !signedIn && (
        <Card>
          <EmptyState
            icon={Lock}
            title="Sign in to report"
            description="Reports are tied to an account so moderators can follow up and abuse can be stopped. Your identity is never shown publicly."
            action={<Button variant="primary" onClick={onSignIn}>Sign in</Button>}
          />
        </Card>
      )}
      {section === 'report' && signedIn && <ReportForm key={formKey} onDone={() => setSection('mine')} />}
      {section === 'mine' && signedIn && <MyReports />}
    </div>
  );
}

/* ------------------------------------------------------------- Report form */

function ReportForm({ onDone }: { onDone: () => void }) {
  /** Filled in from a check result, when the person came from one. */
  const [draft] = useState(peekReportDraft);
  useEffect(clearReportDraft, []);
  const [category, setCategory] = useState(draft?.category ?? 'suspicious_url');
  const kinds = CATEGORY_KINDS[category];
  const [kind, setKind] = useState(draft?.kind ?? kinds[0]);
  const [subject, setSubject] = useState(draft?.subject ?? '');
  // A message report has no separate evidence box, so its reasons go with the description.
  const [description, setDescription] = useState(() =>
    draft ? (draft.kind === 'message' ? `${draft.description}\n${draft.evidenceText}` : draft.description).trim().slice(0, 2000) : ''
  );
  const [evidenceText, setEvidenceText] = useState(draft && draft.kind !== 'message' ? draft.evidenceText : '');
  const [visibility, setVisibility] = useState<'public' | 'private'>('private');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const pickFiles = (list: FileList | null) => {
    setError(null);
    const picked = Array.from(list ?? []).slice(0, 3);
    const bad = picked.find((f) => !['image/png', 'image/jpeg', 'image/webp'].includes(f.type) || f.size > MAX_FILE);
    if (bad) {
      setError(`${bad.name}: screenshots must be PNG, JPEG or WebP and under 3 MB.`);
      return;
    }
    setFiles(picked);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body: NewReport = {
        category,
        subjectKind: kind === 'message' ? undefined : kind,
        subject: kind === 'message' ? undefined : subject.trim() || undefined,
        description: description.trim(),
        evidenceText: (kind === 'message' ? subject : evidenceText).trim() || undefined,
        visibility,
        files: await Promise.all(files.map(async (f) => ({ base64: await toBase64(f) }))),
      };
      const res = await communityApi.submit(body);
      setDone(res.message);
    } catch (err) {
      setError(err instanceof CommunityApiError || err instanceof Error ? err.message : 'The report could not be sent.');
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <Card>
        <EmptyState
          icon={CheckCircle2}
          title="Report received"
          description={done}
          action={<Button variant="primary" onClick={onDone}>Follow it in My reports</Button>}
        />
      </Card>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-6 items-start">
      <Card>
        <form onSubmit={submit} className="space-y-4">
          {draft && <Notice tone="neutral" icon={CheckCircle2}>We filled this in from your check. Add anything you know, then submit.</Notice>}
          <Field label="What are you reporting?" htmlFor="cr-category">
            <Select id="cr-category" value={category} onChange={(e) => {
                setCategory(e.target.value);
                setKind(CATEGORY_KINDS[e.target.value][0]);
              }}>
              {Object.entries(REPORT_CATEGORY_LABEL).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </Select>
          </Field>
          {kinds.length > 1 && (
            <Field label="What do you have?" htmlFor="cr-kind">
              <Select id="cr-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
                {kinds.map((k) => (
                  <option key={k} value={k}>{KIND_LABEL[k]}</option>
                ))}
              </Select>
            </Field>
          )}
          {kind === 'message' ? (
            <Field label="The message" htmlFor="cr-subject" hint="Paste the text exactly as you received it. Reports of the same message are grouped.">
              <Textarea id="cr-subject" rows={4} maxLength={4000} value={subject} onChange={(e) => setSubject(e.target.value)} />
            </Field>
          ) : (
            <Field label={category === 'fake_document' ? `${KIND_LABEL[kind]} it came from` : KIND_LABEL[kind]} htmlFor="cr-subject" optional={category === 'fake_document'} hint="Reports about the same thing are grouped, however it is written.">
              <Input id="cr-subject" value={subject} placeholder={SUBJECT_PLACEHOLDER[kind]} onChange={(e) => setSubject(e.target.value)} autoComplete="off" />
            </Field>
          )}
          <Field label="What happened?" htmlFor="cr-description" hint="Who contacted you, what they asked for, and whether you lost money.">
            <Textarea id="cr-description" rows={4} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          {kind !== 'message' && (
            <Field label="Message or other text" htmlFor="cr-evidence" optional>
              <Textarea id="cr-evidence" rows={3} maxLength={4000} value={evidenceText} onChange={(e) => setEvidenceText(e.target.value)} />
            </Field>
          )}
          <Field label="Screenshots" htmlFor="cr-files" optional hint="Up to 3 PNG, JPEG or WebP images, 3 MB each. Only you and ChekueIT moderators can see them.">
            <input
              id="cr-files"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              onChange={(e) => pickFiles(e.target.files)}
              className="block w-full text-[13px] text-ink-muted file:me-3 file:rounded-full file:border-0 file:bg-sunken file:px-4 file:py-2 file:text-ink"
            />
            {files.length > 0 && <p className="text-xs text-ink-faint">{files.map((f) => f.name).join(', ')}</p>}
          </Field>
          <fieldset className="space-y-2">
            <legend className="text-[13px] font-medium text-ink">Who can see the report?</legend>
            {(['private', 'public'] as const).map((v) => (
              <label key={v} className="flex items-start gap-2 text-[13px] text-ink">
                <input type="radio" name="visibility" value={v} checked={visibility === v} onChange={() => setVisibility(v)} className="mt-1" />
                <span>
                  {v === 'private' ? 'Only ChekueIT moderators' : 'Moderators, and a short summary on the community dashboard if approved'}
                  <span className="block text-xs text-ink-faint">
                    {v === 'private'
                      ? 'It still helps: confirmed scams protect everyone who checks a link or number.'
                      : 'Your name, contact details and screenshots are never shown. A moderator writes the public summary.'}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
          {error && <Notice tone="critical" icon={AlertTriangle}>{error}</Notice>}
          <Button type="submit" variant="primary" block icon={ShieldAlert} loading={busy} disabled={description.trim().length < 10}>
            Submit report
          </Button>
        </form>
      </Card>
      <Card>
        <div className="text-[11px] font-semibold tracking-wider text-ink-faint uppercase mb-3">How reports are used</div>
        <ol className="space-y-3 text-[13px] list-decimal ps-4">
          <li><span className="font-medium text-ink">A moderator reviews it.</span> <span className="text-ink-muted">Nothing is published or used until then.</span></li>
          <li><span className="font-medium text-ink">Reports are grouped.</span> <span className="text-ink-muted">When several people report the same thing, it moves up the review queue.</span></li>
          <li><span className="font-medium text-ink">Confirmed scams warn others.</span> <span className="text-ink-muted">Links, numbers and emails a moderator confirms are flagged when anyone checks them in ChekueIT.</span></li>
        </ol>
        <p className="text-xs text-ink-faint mt-4">False or malicious reports can lead to your account losing the ability to report.</p>
      </Card>
    </div>
  );
}

/* --------------------------------------------------------------- My reports */

function statusTone(s: string) {
  return s === 'approved' ? 'low' : s === 'rejected' ? 'critical' : s === 'needs_info' ? 'elevated' : 'neutral';
}

function MyReports() {
  const [rows, setRows] = useState<MyCommunityReport[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    communityApi.mine().then((r) => setRows(r.reports)).catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  if (error) return <Notice tone="critical" icon={AlertTriangle} action={<Button size="sm" onClick={load}>Retry</Button>}>{error}</Notice>;
  if (!rows) return <Skeleton className="h-40" />;
  if (!rows.length) return <Card><EmptyState icon={ShieldAlert} title="No reports yet" description="Reports you submit appear here with their review status." /></Card>;
  return (
    <div className="space-y-3">
      {rows.map((r) => (
        <Card key={r.id}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[15px] font-semibold text-ink">{REPORT_CATEGORY_LABEL[r.category] ?? r.category}</p>
              {r.subject && <p className="text-[13px] font-mono text-ink-muted wrap-anywhere">{r.subject}</p>}
            </div>
            <Badge tone={statusTone(r.status)}>{REPORT_STATUS_LABEL[r.status] ?? r.status}</Badge>
          </div>
          <p className="text-[13px] text-ink mt-2 wrap-anywhere">{r.description}</p>
          {r.moderatorNote && <Notice tone={r.status === 'needs_info' ? 'elevated' : 'neutral'} className="mt-3">Moderator: {r.moderatorNote}</Notice>}
          <p className="text-xs text-ink-faint mt-3">
            {new Date(r.createdAtIso).toLocaleString(dateLocale(), inZone())} · {r.visibility === 'public' ? 'Public if approved' : 'Private'}
            {r.evidenceFiles > 0 && ` · ${r.evidenceFiles} screenshot(s)`}
            {r.indicatorStatus && ` · ${INDICATOR_STATUS_LABEL[r.indicatorStatus] ?? r.indicatorStatus}${r.reporters && r.reporters > 1 ? ` (${r.reporters} reporters)` : ''}`}
          </p>
        </Card>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- Dashboard */

function Stat({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <Card>
      <div className="text-xs text-ink-muted">{label}</div>
      <div className="text-2xl font-semibold text-ink tabular-nums mt-1">{value.toLocaleString()}</div>
      {hint && <div className="text-xs text-ink-faint mt-0.5">{hint}</div>}
    </Card>
  );
}

function Dashboard({ onReport }: { onReport: () => void }) {
  const [data, setData] = useState<CommunityDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    communityApi.dashboard().then(setData).catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  if (error) return <Notice tone="critical" icon={AlertTriangle} action={<Button size="sm" onClick={load}>Retry</Button>}>{error}</Notice>;
  if (!data) return <Skeleton className="h-64" />;
  const t = data.totals;
  const maxCat = Math.max(1, ...data.byCategory.map((c) => c.count));
  const maxWeek = Math.max(1, ...data.weekly.map((w) => w.count));
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Community reports" value={t.reports} hint={`${t.reports30d} in the last 30 days`} />
        <Stat label="Confirmed scams" value={t.confirmedIndicators} hint="Used to warn people" />
        <Stat label="Awaiting review" value={t.awaitingReview} hint={`${t.corroboratedIndicators} reported by several people`} />
        <Stat label="Contributors" value={t.contributors30d} hint="Last 30 days" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader title="Most reported (last 30 days)" />
          {data.byCategory.length === 0 ? (
            <p className="text-[13px] text-ink-faint mt-3">No reports in the last 30 days.</p>
          ) : (
            <ul className="mt-3 space-y-2.5" aria-label="Reports by category, last 30 days">
              {data.byCategory.map((c) => (
                <li key={c.category} className="text-[13px]" title={`${REPORT_CATEGORY_LABEL[c.category] ?? c.category}: ${c.count}`}>
                  <div className="flex justify-between gap-2 text-ink">
                    <span>{REPORT_CATEGORY_LABEL[c.category] ?? c.category}</span>
                    <span className="tabular-nums text-ink-muted">{c.count}</span>
                  </div>
                  <div className="h-2 mt-1 rounded-full bg-sunken">
                    <div className="h-2 rounded-full bg-brand" style={{ width: `${(c.count / maxCat) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="Reports per week" description="Last 12 weeks" />
          {data.weekly.length === 0 ? (
            <p className="text-[13px] text-ink-faint mt-3">No reports yet.</p>
          ) : (
            <>
              <div className="mt-4 h-32 flex items-end gap-[2px]" role="img" aria-label={`Weekly reports: ${data.weekly.map((w) => `${w.week} ${w.count}`).join(', ')}`}>
                {data.weekly.map((w) => (
                  <div key={w.week} className="group relative flex-1 h-full flex items-end" title={`Week of ${w.week}: ${w.count}`}>
                    <div className="w-full rounded-t-[4px] bg-brand" style={{ height: `${Math.max(4, (w.count / maxWeek) * 100)}%` }} />
                  </div>
                ))}
              </div>
              <div className="flex justify-between text-[11px] text-ink-faint mt-1.5">
                <span>{data.weekly[0].week}</span>
                <span>{data.weekly[data.weekly.length - 1].week}</span>
              </div>
            </>
          )}
        </Card>
      </div>

      <Card>
        <CardHeader title="Confirmed scams" description="Reviewed by ChekueIT moderators. ChekueIT warns anyone who checks these." />
        {data.confirmed.length === 0 ? (
          <p className="text-[13px] text-ink-faint mt-3">Nothing confirmed yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-line">
            {data.confirmed.map((c) => (
              <li key={`${c.kind}:${c.value}`} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-[13px]">
                <div className="min-w-0">
                  <span className="text-ink-faint">{KIND_LABEL[c.kind] ?? c.kind} · </span>
                  <span className="font-mono text-ink wrap-anywhere">{c.value}</span>
                </div>
                <span className="text-xs text-ink-muted">
                  {c.category ? REPORT_CATEGORY_LABEL[c.category] ?? c.category : ''} · {c.reporters} reporter{c.reporters === 1 ? '' : 's'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader title="Recently approved reports" description="Summaries written by moderators; personal details removed." />
        {data.recent.length === 0 ? (
          <p className="text-[13px] text-ink-faint mt-3">No public reports yet.</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {data.recent.map((r, i) => (
              <li key={i} className="text-[13px]">
                <span className={cx('font-medium text-ink')}>{REPORT_CATEGORY_LABEL[r.category] ?? r.category}</span>
                {r.atIso && <span className="text-ink-faint"> · {new Date(r.atIso).toLocaleDateString(dateLocale(), inZone())}</span>}
                <p className="text-ink-muted wrap-anywhere">{r.summary}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="flex justify-center">
        <Button variant="primary" icon={Users} onClick={onReport}>Report a scam</Button>
      </div>
    </div>
  );
}
