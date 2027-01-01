import { dateLocale, inZone } from '../../i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { extractAgreementFile, MAX_AGREEMENT_FILE_MB, type ExtractedAgreement } from '../../lib/agreementExtract';
import {
  analyzeAgreementRequest,
  deleteAgreementAnalysis,
  getAgreementAnalysis,
  listAgreementAnalyses,
  type AgreementSubmission,
} from '../../lib/agreementsApi';
import {
  AGREEMENT_TYPES,
  AGREEMENT_TYPE_LABEL,
  type AgreementSummaryRow,
  type AgreementType,
  type SavedAgreementAnalysis,
} from '../../types/agreements';
import { AnalysisProgress, Dropzone } from '../scan/ScanShared';
import {
  Agreement,
  AlertCircle,
  ClipboardList,
  FileText,
  Globe,
  Handshake,
  Link2,
  Lock,
  QuestionSquare,
  Scale,
  TextField,
  Trash2,
  Upload,
  X,
} from '../ui/icons';
import { Badge, Button, Card, ConfirmDialog, EmptyState, Field, IconButton, Input, Notice, PageHeader, SegmentedControl, Select, Skeleton, Textarea } from '../ui/primitives';
import { AgreementReport, BAND_TONE } from './AgreementReport';

const MAX_PASTE = 600_000;
const STEPS = [
  'Reading the whole document, section by section',
  'Checking every quoted clause against your text',
  'Writing the plain-English report',
];

type Mode = 'text' | 'file' | 'url';
type Tab = 'new' | 'saved';

/** #/agreements/<id> opens a saved report. */
function idFromHash(): string | null {
  const m = /^#\/agreements\/(agr_[a-f0-9]{24})/.exec(window.location.hash);
  return m ? m[1] : null;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(dateLocale('en-NG'), inZone({ day: 'numeric', month: 'short', year: 'numeric' }));
}

export function AgreementsView({ signedIn, onSignIn }: { signedIn: boolean; onSignIn: () => void }) {
  const [reportId, setReportId] = useState<string | null>(() => idFromHash());
  const [tab, setTab] = useState<Tab>('new');
  const cache = useRef(new Map<string, SavedAgreementAnalysis>());

  useEffect(() => {
    const onHash = () => setReportId(idFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const openReport = useCallback((a: SavedAgreementAnalysis | AgreementSummaryRow) => {
    if ('report' in a) cache.current.set(a.id, a);
    window.location.hash = `#/agreements/${a.id}`;
  }, []);

  if (!signedIn) {
    return (
      <div className="space-y-6">
        <Header />
        <Card>
          <EmptyState icon={Lock} title="Sign in to analyse agreements" description="Reports are saved to your account so you can come back to them." action={<Button variant="primary" onClick={onSignIn}>Sign in</Button>} />
        </Card>
      </div>
    );
  }

  if (reportId) {
    return (
      <ReportLoader
        id={reportId}
        cache={cache.current}
        onBack={() => {
          setTab('saved');
          window.location.hash = '#/agreements';
        }}
        onDeleted={() => {
          cache.current.delete(reportId);
          setTab('saved');
          window.location.hash = '#/agreements';
        }}
      />
    );
  }

  return (
    <div className="space-y-5 sm:space-y-6">
      <Header />
      <SegmentedControl
        label="Agreement Intelligence"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'new', label: 'New analysis', icon: Agreement },
          { value: 'saved', label: 'Saved reports', icon: ClipboardList },
        ]}
      />
      {tab === 'new' ? <NewAnalysis onDone={openReport} /> : <SavedList onOpen={openReport} />}
    </div>
  );
}

function Header() {
  return (
    <PageHeader
      eyebrow="Agreement Intelligence"
      title="Understand what you're agreeing to"
      description="Paste, upload or link terms and conditions, a privacy policy or another agreement. ChekueIT reads all of it and explains the clauses that matter, quoting the exact text."
    />
  );
}

/* ----------------------------------------------------------- New analysis */

function NewAnalysis({ onDone }: { onDone: (a: SavedAgreementAnalysis) => void }) {
  const [mode, setMode] = useState<Mode>('text');
  const [docType, setDocType] = useState<AgreementType | ''>('');
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [file, setFile] = useState<{ name: string; extracted: ExtractedAgreement } | null>(null);
  const [reading, setReading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pickFile = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    setError(null);
    setFile(null);
    setReading(true);
    try {
      setFile({ name: f.name, extracted: await extractAgreementFile(f) });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The file could not be read.');
    } finally {
      setReading(false);
    }
  };

  const ready =
    mode === 'text' ? text.trim().length >= 200 : mode === 'file' ? Boolean(file) : /^https?:\/\/\S+\.\S+/i.test(url.trim());

  const submit = async (e: { preventDefault(): void }) => {
    e.preventDefault();
    if (!ready || loading) return;
    setError(null);
    setLoading(true);
    const documentType = docType || null;
    let body: AgreementSubmission;
    if (mode === 'text') body = { sourceKind: 'text', text, documentType };
    else if (mode === 'url') body = { sourceKind: 'url', url: url.trim(), documentType };
    else
      body = {
        sourceKind: 'file',
        text: file!.extracted.text,
        fileName: file!.name,
        pageCount: file!.extracted.pageCount,
        extraction: { notes: file!.extracted.notes, incomplete: file!.extracted.incomplete },
        documentType,
      };
    try {
      onDone(await analyzeAgreementRequest(body));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The agreement could not be analysed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
      <div className="lg:col-span-7 xl:col-span-8 min-w-0">
        <Card>
          <form onSubmit={submit} className="space-y-4" noValidate>
            <SegmentedControl
              label="How to submit the agreement"
              value={mode}
              fill
              onChange={(m) => {
                setMode(m);
                setError(null);
              }}
              options={[
                { value: 'text', label: 'Paste text', icon: TextField },
                { value: 'file', label: 'Upload a file', icon: Upload },
                { value: 'url', label: 'Website link', icon: Link2 },
              ]}
            />

            {mode === 'text' && (
              <Field label="Agreement text" htmlFor="agr-text" hint={`${text.length.toLocaleString('en')} characters. Paste the whole agreement, not just part of it.`}>
                <Textarea
                  id="agr-text"
                  rows={12}
                  maxLength={MAX_PASTE}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Paste the full terms and conditions, privacy policy or agreement here…"
                  disabled={loading}
                />
              </Field>
            )}

            {mode === 'file' &&
              (file ? (
                <div className="flex items-start gap-3 border border-line rounded-2xl p-4">
                  <span className="size-10 rounded-full bg-sunken flex items-center justify-center shrink-0">
                    <FileText className="size-5 text-ink-muted" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-ink truncate">{file.name}</p>
                    <p className="text-[13px] text-ink-muted">
                      {file.extracted.pageCount ? `${file.extracted.pageCount} page${file.extracted.pageCount === 1 ? '' : 's'} · ` : ''}
                      {file.extracted.text.length.toLocaleString('en')} characters of text read
                    </p>
                    {file.extracted.notes.map((n) => (
                      <p key={n} className="text-[13px] text-risk-elevated-ink mt-1">
                        {n}
                      </p>
                    ))}
                  </div>
                  <IconButton icon={X} label="Remove file" size="sm" onClick={() => setFile(null)} disabled={loading} />
                </div>
              ) : (
                <Dropzone
                  accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
                  onFiles={(f) => void pickFile(f)}
                  busy={reading}
                  icon={Upload}
                  title={reading ? 'Reading the file…' : 'Choose a PDF, Word or text file'}
                  hint={`PDF, DOCX or TXT, up to ${MAX_AGREEMENT_FILE_MB} MB. The text is read on your device; the file itself is not uploaded.`}
                />
              ))}

            {mode === 'url' && (
              <Field label="Link to the agreement" htmlFor="agr-url" hint="A public page, such as https://example.com/terms. Pages behind a sign-in or a CAPTCHA can't be read: paste their text instead.">
                <Input
                  id="agr-url"
                  leadingIcon={Globe}
                  type="url"
                  inputMode="url"
                  autoCapitalize="off"
                  spellCheck={false}
                  maxLength={2048}
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://…"
                  className="font-mono"
                  disabled={loading}
                />
              </Field>
            )}

            <Field label="What kind of agreement is it?" htmlFor="agr-type">
              <Select id="agr-type" value={docType} onChange={(e) => setDocType(e.target.value as AgreementType | '')} disabled={loading}>
                <option value="">Detect automatically</option>
                {AGREEMENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {AGREEMENT_TYPE_LABEL[t]}
                  </option>
                ))}
              </Select>
            </Field>

            {error && (
              <Notice tone="critical" icon={AlertCircle}>
                {error}
              </Notice>
            )}
            {loading && (
              <div className="space-y-2">
                <AnalysisProgress steps={STEPS} />
                <p className="text-xs text-ink-faint text-center">This usually takes 20 to 60 seconds. Long agreements take longer.</p>
              </div>
            )}

            <Button type="submit" variant="primary" size="lg" icon={Agreement} loading={loading} disabled={!ready || reading} block>
              {loading ? 'Analysing…' : 'Explain this agreement'}
            </Button>
            <p className="text-xs text-ink-faint text-center leading-5">
              Uses one check from your plan. The report is saved to your account; the full document is not stored. Not legal advice.
            </p>
          </form>
        </Card>
      </div>

      <aside className="hidden lg:block lg:col-span-5 xl:col-span-4">
        <Card className="space-y-4">
          <h2 className="text-[13px] font-medium uppercase tracking-[0.08em] text-ink-faint">What we look for</h2>
          <ul className="space-y-4">
            {[
              { Icon: Lock, t: 'Your data', d: 'What is collected, shared or sold, tracking, how long it is kept, and deletion.' },
              { Icon: Handshake, t: 'Money', d: 'Automatic renewals, trials that turn paid, refunds, cancellation and price changes.' },
              { Icon: Scale, t: 'Your rights', d: 'Licences over your content, account closure, arbitration and liability limits.' },
              { Icon: QuestionSquare, t: 'What is missing', d: 'Important topics the agreement does not explain.' },
            ].map(({ Icon, t, d }) => (
              <li key={t} className="flex gap-3">
                <span className="size-9 rounded-full bg-sunken flex items-center justify-center shrink-0">
                  <Icon className="size-4.5 text-ink-muted" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-ink">{t}</span>
                  <span className="block text-[13px] text-ink-muted leading-5 mt-0.5">{d}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="text-[13px] text-ink-muted leading-5 border-t border-line pt-4">
            Every finding quotes the agreement, and each quote is checked against your text. ChekueIT informs; you decide whether to accept.
          </p>
        </Card>
      </aside>
    </div>
  );
}

/* ------------------------------------------------------------ Saved list */

function SavedList({ onOpen }: { onOpen: (a: AgreementSummaryRow) => void }) {
  const [rows, setRows] = useState<AgreementSummaryRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<AgreementSummaryRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [older, setOlder] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  const loadOlder = async () => {
    if (!older || loadingOlder) return;
    setLoadingOlder(true);
    setOlderError(null);
    try {
      const page = await listAgreementAnalyses(older);
      setRows((rs) => [...(rs ?? []), ...page.analyses]);
      setOlder(page.next);
    } catch (e) {
      setOlderError(e instanceof Error ? e.message : 'Older records could not be loaded.');
    } finally {
      setLoadingOlder(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    listAgreementAnalyses()
      .then((r) => {
        if (cancelled) return;
        setRows(r.analyses);
        setOlder(r.next);
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : 'Saved reports could not be loaded.'));
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) return <Notice tone="critical" icon={AlertCircle}>{error}</Notice>;
  if (!rows)
    return (
      <Card className="space-y-3">
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
      </Card>
    );
  if (!rows.length && !older)
    return (
      <Card>
        <EmptyState icon={Agreement} title="No saved reports yet" description="Agreements you analyse appear here, so you can reopen them later." />
      </Card>
    );

  return (
    <Card padded={false}>
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center gap-2 pe-2">
            <button type="button" onClick={() => onOpen(r)} className="flex-1 min-w-0 flex items-center gap-3 px-4 sm:px-5 py-3.5 text-start hover:bg-sunken/60 rounded-2xl transition-colors">
              <span className="size-10 rounded-full bg-sunken flex items-center justify-center shrink-0">
                <Agreement className="size-5 text-ink-muted" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-ink truncate">{r.title}</span>
                <span className="block text-[13px] text-ink-muted truncate">
                  {[r.organizationName, AGREEMENT_TYPE_LABEL[r.documentType], formatDate(r.createdAtIso)].filter(Boolean).join(' · ')}
                </span>
              </span>
              <span className="hidden sm:flex flex-col items-end gap-1 shrink-0">
                <Badge tone={BAND_TONE[r.riskBand]}>
                  {r.riskScore} · {r.riskBand}
                </Badge>
                <span className="text-xs text-ink-faint">
                  {r.findingsCount} finding{r.findingsCount === 1 ? '' : 's'}
                  {r.highConcernCount ? `, ${r.highConcernCount} high` : ''}
                </span>
              </span>
              <Badge tone={BAND_TONE[r.riskBand]} className="sm:hidden">
                {r.riskScore}
              </Badge>
            </button>
            <IconButton icon={Trash2} label={`Delete report: ${r.title}`} size="sm" onClick={() => setPendingDelete(r)} />
          </li>
        ))}
      </ul>
      {older && (
        <div className="flex flex-col items-center gap-2.5 px-4 py-4 border-t border-line text-center">
          {olderError && <p role="alert" className="text-[13px] text-risk-critical-ink">{olderError}</p>}
          <Button size="sm" loading={loadingOlder} onClick={() => void loadOlder()}>
            Show older records
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete this report?"
        description={pendingDelete ? `“${pendingDelete.title}” is removed from your history for good.` : undefined}
        confirmLabel="Delete report"
        busy={deleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={async () => {
          if (!pendingDelete) return;
          setDeleting(true);
          try {
            await deleteAgreementAnalysis(pendingDelete.id);
            setRows((rs) => rs?.filter((x) => x.id !== pendingDelete.id) ?? null);
            setPendingDelete(null);
          } catch (e) {
            setError(e instanceof Error ? e.message : 'The report could not be deleted.');
            setPendingDelete(null);
          } finally {
            setDeleting(false);
          }
        }}
      />
    </Card>
  );
}

/* ---------------------------------------------------------- Report loader */

function ReportLoader({
  id,
  cache,
  onBack,
  onDeleted,
}: {
  id: string;
  cache: Map<string, SavedAgreementAnalysis>;
  onBack: () => void;
  onDeleted: () => void;
}) {
  const [analysis, setAnalysis] = useState<SavedAgreementAnalysis | null>(() => cache.get(id) ?? null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (analysis?.id === id) return;
    let cancelled = false;
    setAnalysis(null);
    setError(null);
    getAgreementAnalysis(id)
      .then((a) => {
        if (cancelled) return;
        cache.set(id, a);
        setAnalysis(a);
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : 'The report could not be loaded.'));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (error)
    return (
      <Card>
        <EmptyState icon={AlertCircle} title="Report not available" description={error} action={<Button onClick={onBack}>Back to agreements</Button>} />
      </Card>
    );
  if (!analysis)
    return (
      <div className="space-y-4">
        <Skeleton className="h-48" />
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
      </div>
    );
  return (
    <AgreementReport
      analysis={analysis}
      onBack={onBack}
      onDelete={async () => {
        await deleteAgreementAnalysis(analysis.id);
        onDeleted();
      }}
    />
  );
}
