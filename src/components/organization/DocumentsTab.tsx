/** Issued documents: list, one document's page, single registration and bulk import. */
import { numberLocale } from '../../i18n';
import { useEffect, useState, type FormEvent } from 'react';
import { computeSha256Hex } from '../../lib/clientMedia';
import { downloadBlob, orgApi, orgError, type ImportResult, type Org, type RecordInput } from '../../lib/orgApi';
import { parseCsv, toCsv } from '../../shared/csv';
import { AlertCircle, ArrowLeft, CheckCircle2, Diploma, Download, FileUp, Plus, QrCode, Search, Upload } from '../ui/icons';
import { Badge, Button, Card, CardHeader, EmptyState, Field, Input, Notice, Select, Sheet, Textarea } from '../ui/primitives';
import { QrPage } from './QrPage';
import { ActivityList, Fact, LoadGate, Pager, day, dayTime, useLoad } from './shared';

const today = () => new Date().toISOString().slice(0, 10);

export function DocumentsTab({ org, view, onOpen, onChanged }: { org: Org; view?: string; onOpen: (view?: string) => void; onChanged: () => void }) {
  if (view === 'import') return <ImportPage org={org} onDone={() => onOpen()} />;
  if (view === 'qr') return <QrPage org={org} onBack={() => onOpen()} onChanged={onChanged} />;
  if (view) return <DocumentPage key={view} org={org} id={view} onBack={() => onOpen()} />;
  return <DocumentList org={org} onOpen={onOpen} />;
}

function DocumentList({ org, onOpen }: { org: Org; onOpen: (view: string) => void }) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState({ q: '', status: '', category: '' });
  const [page, setPage] = useState(0);
  const [adding, setAdding] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'low' | 'critical' | 'elevated'; text: string } | null>(null);
  const { data, error, reload } = useLoad(() => orgApi.records(org.id, { ...filter, page }), [org.id, filter, page]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setFilter((f) => (f.q === search.trim() ? f : { ...f, q: search.trim() }));
      setPage(0);
    }, 300);
    return () => window.clearTimeout(t);
  }, [search]);

  if (!data) return <LoadGate error={error} onRetry={reload} />;
  const canAdd = (data.role === 'owner' || data.role === 'analyst') && data.verificationStatus === 'verified';
  const filtered = Boolean(filter.q || filter.status || filter.category);
  const set = (patch: Partial<typeof filter>) => {
    setPage(0);
    setFilter({ ...filter, ...patch });
  };

  const exportCsv = async () => {
    setExporting(true);
    setNotice(null);
    try {
      const { blob, total } = await orgApi.exportRecords(org.id, filter);
      downloadBlob(blob, `issued-documents-${today()}.csv`);
      if (total > 10_000) setNotice({ tone: 'elevated', text: `The file holds the newest 10,000 of ${total.toLocaleString(numberLocale())} documents. Filter by type or status to export the rest.` });
    } catch (e) {
      setNotice({ tone: 'critical', text: orgError(e) });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      {notice && <Notice tone={notice.tone} icon={notice.tone === 'low' ? CheckCircle2 : AlertCircle}>{notice.text}</Notice>}
      {error && <Notice tone="critical" icon={AlertCircle}>{error}</Notice>}
      {data.verificationStatus !== 'verified' && <Notice tone="elevated" icon={AlertCircle}>You can register documents once ChekueIT has verified your organisation.</Notice>}
      <Card>
        <CardHeader title="Issued documents" description="When someone checks one of these exact files, ChekueIT confirms that you issued it." />
        <div className="mt-4 flex flex-wrap gap-2">
          {canAdd && <Button variant="primary" size="sm" icon={Plus} onClick={() => setAdding(true)}>Register one</Button>}
          {canAdd && <Button size="sm" icon={Upload} onClick={() => onOpen('import')}>Import many</Button>}
          <Button size="sm" icon={QrCode} onClick={() => onOpen('qr')}>QR codes</Button>
          <Button size="sm" icon={Download} loading={exporting} disabled={data.total === 0} onClick={() => void exportCsv()}>Export</Button>
        </div>
        <div className="mt-4 grid gap-2 sm:grid-cols-[1fr_10rem_12rem]">
          <Input leadingIcon={Search} type="search" aria-label="Search documents" placeholder="Reference, recipient or fingerprint" value={search} onChange={(e) => setSearch(e.target.value)} />
          <Select aria-label="Status" value={filter.status} onChange={(e) => set({ status: e.target.value })}>
            <option value="">Any status</option><option value="active">Active</option><option value="revoked">Revoked</option>
          </Select>
          <Select aria-label="Document type" value={filter.category} onChange={(e) => set({ category: e.target.value })}>
            <option value="">Any type</option>
            {data.categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        </div>
        {data.records.length === 0 ? (
          <EmptyState icon={Diploma} title={filtered ? 'No matching documents' : 'No documents yet'} description={filtered ? 'Try a different search or filter.' : 'Register one document, or import a list.'} />
        ) : (
          <ul className="mt-3 divide-y divide-line">
            {data.records.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => onOpen(r.id)} className="w-full py-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-start hover:bg-sunken">
                  <span className="min-w-0 flex-1 basis-56">
                    <span className="block text-sm font-medium text-ink wrap-anywhere">{r.recipientName}</span>
                    <span className="block text-xs text-ink-muted wrap-anywhere"><span className="font-mono">{r.referenceNumber}</span> · {r.documentCategory}</span>
                  </span>
                  <span className="text-xs text-ink-muted">Issued {r.issuedDate}</span>
                  <Badge tone={r.status === 'active' ? 'low' : 'critical'}>{r.status === 'active' ? 'Active' : 'Revoked'}</Badge>
                </button>
              </li>
            ))}
          </ul>
        )}
        <Pager page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
      </Card>
      <RegisterSheet org={org} open={adding} categories={data.categories} onClose={() => setAdding(false)} onDone={(ref) => { setAdding(false); setNotice({ tone: 'low', text: `${ref} is registered.` }); reload(); }} />
    </div>
  );
}

function RegisterSheet({ org, open, categories, onClose, onDone }: { org: Org; open: boolean; categories: string[]; onClose: () => void; onDone: (ref: string) => void }) {
  const empty: RecordInput = { referenceNumber: '', sha256Hash: '', documentCategory: categories[0] ?? '', recipientName: '', issuedDate: today() };
  const [form, setForm] = useState(empty);
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setForm(empty);
      setFileName('');
      setProblem(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.sha256Hash) return setProblem('Choose the final file first.');
    setBusy(true);
    setProblem(null);
    try {
      await orgApi.addRecord(org.id, form);
      onDone(form.referenceNumber);
    } catch (err) {
      setProblem(orgError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Register a document" description="The file stays on this device. Only its fingerprint is saved.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Final file" htmlFor="rec-file" hint={form.sha256Hash ? <span className="font-mono wrap-anywhere">{fileName}: {form.sha256Hash.slice(0, 24)}…</span> : 'Use the exact file you send out. Any later change makes it a different file.'}>
          <input id="rec-file" type="file" accept=".pdf,.png,.jpg,.jpeg" className="block w-full text-sm text-ink-muted file:me-3 file:h-10 file:px-4 file:rounded-full file:border-0 file:bg-sunken file:text-ink file:font-medium"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              setFileName(f.name);
              const h = await computeSha256Hex(await f.arrayBuffer());
              setForm((x) => ({ ...x, sha256Hash: h }));
            }} />
        </Field>
        <Field label="Reference number" htmlFor="rec-ref"><Input id="rec-ref" required minLength={2} maxLength={128} value={form.referenceNumber} onChange={(e) => setForm({ ...form, referenceNumber: e.target.value })} /></Field>
        <Field label="Recipient" htmlFor="rec-who"><Input id="rec-who" required maxLength={140} value={form.recipientName} onChange={(e) => setForm({ ...form, recipientName: e.target.value })} /></Field>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Document type" htmlFor="rec-cat">
            <Input id="rec-cat" list="rec-cats" required minLength={2} maxLength={100} value={form.documentCategory} onChange={(e) => setForm({ ...form, documentCategory: e.target.value })} />
          </Field>
          <Field label="Issue date" htmlFor="rec-date"><Input id="rec-date" type="date" required value={form.issuedDate} onChange={(e) => setForm({ ...form, issuedDate: e.target.value })} /></Field>
        </div>
        <datalist id="rec-cats">{categories.map((c) => <option key={c} value={c} />)}</datalist>
        {problem && <Notice tone="critical" icon={AlertCircle}>{problem}</Notice>}
        <Button type="submit" variant="primary" block loading={busy}>Register document</Button>
      </form>
    </Sheet>
  );
}

function DocumentPage({ org, id, onBack }: { org: Org; id: string; onBack: () => void }) {
  const { data, error, reload } = useLoad(() => orgApi.record(org.id, id), [org.id, id]);
  const [changing, setChanging] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const back = <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={onBack}>All documents</Button>;
  if (!data) return <div className="space-y-4">{back}<LoadGate error={error} onRetry={reload} /></div>;
  const r = data.record;
  const active = r.status === 'active';
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      await orgApi.setRecordStatus(org.id, r.id, active ? 'revoked' : 'active', reason);
      setChanging(false);
      setReason('');
      reload();
    } catch (err) {
      setProblem(orgError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4">
      {back}
      <Card>
        <CardHeader
          title={r.recipientName}
          description={r.documentCategory}
          action={<Badge tone={active ? 'low' : 'critical'}>{active ? 'Active' : 'Revoked'}</Badge>}
        />
        {!active && <Notice tone="critical" className="mt-3">Revoked{r.revokedAtIso ? ` on ${day(r.revokedAtIso)}` : ''}{r.revokeReason ? `: ${r.revokeReason}` : '.'} Anyone checking this file is told that it is no longer valid.</Notice>}
        <dl className="mt-4 grid gap-4 sm:grid-cols-2">
          <Fact label="Reference number"><span className="font-mono">{r.referenceNumber}</span></Fact>
          <Fact label="Issue date">{r.issuedDate}</Fact>
          <Fact label="Registered">{dayTime(r.createdAtIso)}</Fact>
          <Fact label="Registered by">{r.createdBy ?? 'Unknown'}</Fact>
          <div className="sm:col-span-2"><Fact label="File fingerprint (SHA-256)"><span className="font-mono text-xs">{r.sha256Hash}</span></Fact></div>
        </dl>
        {data.role === 'owner' && (
          <Button className="mt-5" size="sm" variant={active ? 'danger' : 'secondary'} onClick={() => { setProblem(null); setChanging(true); }}>{active ? 'Revoke document' : 'Restore document'}</Button>
        )}
      </Card>
      <Card>
        <CardHeader title="History" />
        {data.history.length ? <ActivityList items={data.history} /> : <p className="text-sm text-ink-muted mt-3">{`Added ${dayTime(r.createdAtIso)}. No changes since.`}</p>}
      </Card>
      <Sheet
        open={changing}
        onClose={() => setChanging(false)}
        size="sm"
        title={active ? 'Revoke this document?' : 'Restore this document?'}
        description={active ? 'Checks of this file will say that you revoked it. You can restore it later.' : 'Checks of this file will confirm it again.'}
      >
        <form onSubmit={submit} className="space-y-4">
          <Field label="Reason" htmlFor="rev-reason" hint="Seen by your team only.">
            <Textarea id="rev-reason" rows={3} required minLength={5} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          {problem && <Notice tone="critical" icon={AlertCircle}>{problem}</Notice>}
          <Button type="submit" block variant={active ? 'danger' : 'primary'} loading={busy}>{active ? 'Revoke' : 'Restore'}</Button>
        </form>
      </Sheet>
    </div>
  );
}

// ─── Import ─────────────────────────────────────────────────────────────────

const COLUMNS = ['reference_number', 'recipient_name', 'document_type', 'issued_date', 'file_name', 'sha256'] as const;
const CHUNK = 200;
const MAX_ROWS = 5000;
type Row = { line: number; input: RecordInput; fileName: string; result?: ImportResult };

/** Reads the spreadsheet's rows; the header decides the column order. */
function readRows(text: string): { rows: Row[]; error?: string } {
  const [head, ...body] = parseCsv(text);
  if (!head) return { rows: [], error: 'The file is empty.' };
  const at = Object.fromEntries(COLUMNS.map((c) => [c, head.findIndex((h) => h.toLowerCase().replace(/[\s-]+/g, '_') === c)]));
  const missing = COLUMNS.slice(0, 4).filter((c) => at[c] < 0);
  if (missing.length) return { rows: [], error: `Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Start from the template.` };
  if (at.file_name < 0 && at.sha256 < 0) return { rows: [], error: 'Add a file_name column (and choose the files) or a sha256 column.' };
  if (!body.length) return { rows: [], error: 'The file has a header but no rows.' };
  if (body.length > MAX_ROWS) return { rows: [], error: `Import up to ${MAX_ROWS.toLocaleString(numberLocale())} rows at a time. This file has ${body.length.toLocaleString(numberLocale())}.` };
  const get = (r: string[], c: (typeof COLUMNS)[number]) => (at[c] >= 0 ? r[at[c]] ?? '' : '');
  return {
    rows: body.map((r, i) => ({
      line: i + 2,
      fileName: get(r, 'file_name'),
      input: { referenceNumber: get(r, 'reference_number'), recipientName: get(r, 'recipient_name'), documentCategory: get(r, 'document_type'), issuedDate: get(r, 'issued_date'), sha256Hash: get(r, 'sha256').toLowerCase() },
    })),
  };
}

function ImportPage({ org, onDone }: { org: Org; onDone: () => void }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [hashes, setHashes] = useState<Map<string, string>>(new Map());
  const [phase, setPhase] = useState<'edit' | 'hashing' | 'sending' | 'done'>('edit');
  const [progress, setProgress] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);

  const withHash = rows.map((r) => ({ ...r, input: { ...r.input, sha256Hash: r.input.sha256Hash || hashes.get(r.fileName.toLowerCase()) || '' } }));
  const needFiles = rows.some((r) => !r.input.sha256Hash);
  const unmatched = withHash.filter((r) => !r.input.sha256Hash);

  const template = () => downloadBlob(new Blob([toCsv([[...COLUMNS], ['CERT-2026-0001', 'Ada Obi', 'Degree certificate', '2026-07-01', 'ada-obi.pdf', '']])], { type: 'text/csv;charset=utf-8' }), 'chekueit-import-template.csv');

  const hashFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setPhase('hashing');
    setProblem(null);
    const next = new Map(hashes);
    try {
      let n = 0;
      for (const f of files) {
        next.set(f.name.toLowerCase(), await computeSha256Hex(await f.arrayBuffer()));
        setProgress(++n / files.length);
      }
      setHashes(next);
    } catch {
      setProblem('One of the files could not be read. Choose them again.');
    } finally {
      setPhase('edit');
      setProgress(0);
    }
  };

  const send = async () => {
    setPhase('sending');
    setProblem(null);
    const out = [...withHash];
    const pending = out.map((r, i) => ({ r, i })).filter(({ r }) => !r.result);
    try {
      for (let at = 0; at < pending.length; at += CHUNK) {
        const part = pending.slice(at, at + CHUNK);
        const { results } = await orgApi.importRecords(org.id, part.map((p) => p.r.input));
        part.forEach((p, k) => (out[p.i] = { ...p.r, result: results[k] }));
        setProgress((at + part.length) / pending.length);
      }
      setPhase('done');
    } catch (e) {
      setProblem(`${orgError(e)} Rows already added are saved; import again to finish the rest.`);
      setPhase('edit');
    } finally {
      setRows(out);
      setProgress(0);
    }
  };

  const added = rows.filter((r) => r.result?.status === 'added').length;
  const notAdded = rows.filter((r) => r.result && r.result.status !== 'added');
  const report = () =>
    downloadBlob(
      new Blob([toCsv([['line', ...COLUMNS, 'problem'], ...notAdded.map((r) => [r.line, r.input.referenceNumber, r.input.recipientName, r.input.documentCategory, r.input.issuedDate, r.fileName, r.input.sha256Hash, r.result?.error])])], { type: 'text/csv;charset=utf-8' }),
      'import-problems.csv'
    );

  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={onDone}>All documents</Button>
      {problem && <Notice tone="critical" icon={AlertCircle}>{problem}</Notice>}
      {phase === 'done' ? (
        <Card>
          <CardHeader title={`${added.toLocaleString(numberLocale())} document${added === 1 ? '' : 's'} registered`} description={notAdded.length ? notAdded.length === 1 ? '1 row was not added.' : `${notAdded.length} rows were not added.` : 'Every row was added.'} />
          {notAdded.length > 0 && (
            <ul className="mt-3 divide-y divide-line text-[13px]">
              {notAdded.slice(0, 50).map((r) => (
                <li key={r.line} className="py-2.5 flex flex-wrap gap-x-3">
                  <span className="text-ink-faint">Line {r.line}</span><span className="font-mono text-ink wrap-anywhere">{r.input.referenceNumber || '—'}</span><span className="text-risk-critical-ink">{r.result?.error}</span>
                </li>
              ))}
              {notAdded.length > 50 && <li className="py-2.5 text-ink-muted">And {notAdded.length - 50} more in the report.</li>}
            </ul>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="primary" size="sm" onClick={onDone}>View documents</Button>
            {notAdded.length > 0 && <Button size="sm" icon={Download} onClick={report}>Download error report</Button>}
          </div>
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader title="1. Your list" description="A CSV file with one document per line. Dates must look like 2026-07-01." action={<Button size="sm" icon={Download} onClick={template}>Template</Button>} />
            <div className="mt-4">
            <Field label="CSV file" htmlFor="imp-csv" hint={rows.length ? `${rows.length.toLocaleString(numberLocale())} rows read.` : undefined}>
              <input id="imp-csv" type="file" accept=".csv,text/csv" className="mt-1 block w-full text-sm text-ink-muted file:me-3 file:h-10 file:px-4 file:rounded-full file:border-0 file:bg-sunken file:text-ink file:font-medium"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const r = readRows(await f.text());
                  setRows(r.rows);
                  setProblem(r.error ?? null);
                }} />
            </Field>
            </div>
          </Card>
          {needFiles && (
            <Card>
              <CardHeader title="2. The files" description="Choose the final files named in your list. They stay on this device; only their fingerprints are saved." />
              <label className="mt-3 inline-flex items-center gap-2 h-10 px-4 rounded-full border border-line-strong text-sm font-medium text-ink cursor-pointer hover:bg-sunken focus-within:ring-2 focus-within:ring-brand/40">
                <FileUp className="size-4.5" />Choose files
                <input type="file" multiple className="sr-only" disabled={phase !== 'edit'} onChange={(e) => void hashFiles(e.target.files)} />
              </label>
              <p className="text-[13px] text-ink-muted mt-3" role="status">
                {phase === 'hashing' ? `Reading files… ${Math.round(progress * 100)}%` : `${rows.length - unmatched.length} of ${rows.length} rows matched to a file.`}
              </p>
              {hashes.size > 0 && unmatched.length > 0 && <p className="text-xs text-ink-faint mt-1 wrap-anywhere">Missing: {unmatched.slice(0, 5).map((r) => r.fileName || `line ${r.line}`).join(', ')}{unmatched.length > 5 ? ` and ${unmatched.length - 5} more` : ''}</p>}
            </Card>
          )}
          {rows.length > 0 && (
            <Button variant="primary" icon={Upload} loading={phase === 'sending'} disabled={phase !== 'edit' || unmatched.length === rows.length} onClick={() => void send()}>
              {phase === 'sending' ? `Registering… ${Math.round(progress * 100)}%` : `Register ${(rows.length - unmatched.length).toLocaleString(numberLocale())} documents`}
            </Button>
          )}
          {rows.length > 0 && unmatched.length > 0 && unmatched.length < rows.length && <p className="text-xs text-ink-muted">Rows without a file will be listed in the error report.</p>}
        </>
      )}
    </div>
  );
}
