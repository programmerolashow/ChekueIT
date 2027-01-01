/** Makes QR codes to print on certificates: a link to the public check, or a code signed with the organisation's own key. */
import { numberLocale } from '../../i18n';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { certificateLink, loadSigner, type Signer } from '../../lib/issuerCodes';
import { issuerApi } from '../../lib/issuerApi';
import { downloadBlob, orgApi, orgError, type Org, type QrCodeRow } from '../../lib/orgApi';
import { parseCsv, toCsv } from '../../shared/csv';
import { signedFingerprint } from '../../shared/qrCodes';
import { linkOrigin } from '../../shared/site';
import { AlertCircle, ArrowLeft, CheckCircle2, Download, Search } from '../ui/icons';
import { Badge, Button, Card, CardHeader, Field, Input, Notice, SegmentedControl, Select, Sheet, Textarea } from '../ui/primitives';
import { LoadGate, day, useLoad } from './shared';

type Kind = 'link' | 'signed';
interface CodeField { claim: string; label: string; required: boolean }
const MAX_ROWS = 5000;
const fileInput = 'block w-full text-sm text-ink-muted file:me-3 file:h-10 file:px-4 file:rounded-full file:border-0 file:bg-sunken file:text-ink file:font-medium';
const safeName = (s: string) => s.replace(/[^\w-]+/g, '-').slice(0, 60) || 'certificate';

export function QrPage({ org, onBack, onChanged }: { org: Org; onBack: () => void; onChanged: () => void }) {
  const { data, error, reload } = useLoad(() => issuerApi.load(org.id), [org.id]);
  const [kind, setKind] = useState<Kind>('link');
  const publicCheck = Boolean(org.publicCheck);
  const [profileId, setProfileId] = useState('');
  const [signer, setSigner] = useState<Signer | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [made, setMade] = useState(0);

  const live = useMemo(() => (data?.profiles ?? []).filter((p) => p.isLive), [data]);
  const profile = live.find((p) => p.id === profileId) ?? live[0];
  const fields = useMemo<CodeField[]>(() => {
    if (kind === 'link') return [{ claim: 'ref', label: 'Reference number', required: true }];
    const signed = profile?.approvedDefinition?.fields.filter((f) => f.signedClaim).map((f) => ({ claim: f.signedClaim!, label: f.label, required: f.required })) ?? [];
    return signed.length ? signed : [{ claim: 'ref', label: 'Reference number', required: true }, { claim: 'name', label: 'Recipient', required: true }, { claim: 'date', label: 'Issue date', required: true }];
  }, [kind, profile]);

  const back = <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={onBack}>All documents</Button>;
  if (!data) return <div className="space-y-4">{back}<LoadGate error={error} onRetry={reload} /></div>;
  const verified = org.verificationStatus === 'verified';
  const activeKeys = data.keys.filter((k) => k.status === 'active');
  const ready = verified && (kind === 'link' ? publicCheck : signer !== null);

  const make = async (values: Record<string, string>): Promise<string> => {
    if (kind === 'link') return certificateLink(linkOrigin(window.location.origin), org.id, values.ref);
    return signer!.sign({ ...(profile ? { typ: profile.approvedDocumentCategory ?? profile.documentCategory, prf: profile.id } : {}), ...values });
  };

  /** Kept before anyone gets the code, so each one can be found and withdrawn later. */
  const keep: Keep = async (codes) => {
    for (let i = 0; i < codes.length; i += 1000) {
      const part = codes.slice(i, i + 1000);
      await orgApi.saveCodes(org.id, kind === 'link'
        ? { kind, codes: part.map((c) => ({ reference: c.reference })) }
        : { kind, kid: signer!.kid, codes: await Promise.all(part.map(async (c) => ({ reference: c.reference, fingerprint: await signedFingerprint(c.text) }))) });
    }
    setMade((n) => n + 1);
  };

  const turnOn = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await orgApi.setPublicCheck(org.id, true);
      onChanged();
    } catch (e) {
      setProblem(orgError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {back}
      {!verified && <Notice tone="elevated" icon={AlertCircle}>Codes work once ChekueIT has verified your organisation.</Notice>}
      {problem && <Notice tone="critical" icon={AlertCircle}>{problem}</Notice>}
      <Card>
        <CardHeader title="QR codes" description="Print a code on each certificate so anyone can check it. Add the code first, then register the finished file." />
        <div className="mt-4"><SegmentedControl<Kind> label="Kind of code" value={kind} onChange={setKind} options={[{ value: 'link', label: 'Link code' }, { value: 'signed', label: 'Signed code' }]} /></div>
        <p className="text-[13px] text-ink-muted mt-3">
          {kind === 'link'
            ? 'Any phone camera opens your public page and shows whether the reference is genuine. The answer appears once the document is registered.'
            : 'The details are locked inside the code with your key, so a changed code is detected. People scan it with ChekueIT. Anyone who scans it can read the details in it.'}
        </p>
        {kind === 'link' && verified && !publicCheck && (
          <Notice tone="neutral" className="mt-4" action={org.role === 'owner' && <Button size="sm" variant="primary" loading={busy} onClick={() => void turnOn()}>Turn on</Button>}>
            Public checks are off. Turning them on lets anyone confirm a reference number, its document type and date. Names are never shown.{org.role !== 'owner' && ' Ask the owner to turn them on.'}
          </Notice>
        )}
        {kind === 'signed' && verified && (activeKeys.length === 0 ? (
          <Notice tone="neutral" className="mt-4">You need a signing key first. Create one under Recognition, Signing keys.</Notice>
        ) : (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Your private key file" htmlFor="qr-key" hint={signer ? `Key ${signer.kid} is ready.` : 'Used on this device only. It is never uploaded.'}>
              <input id="qr-key" type="file" accept=".json,application/json" className={fileInput}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  setSigner(null);
                  setProblem(null);
                  if (!f) return;
                  try {
                    setSigner(await loadSigner(await f.text(), data.keys));
                  } catch (err) {
                    setProblem(orgError(err));
                  }
                }} />
            </Field>
            {live.length > 0 && (
              <Field label="Document profile" htmlFor="qr-profile">
                <Select id="qr-profile" value={profile?.id ?? ''} onChange={(e) => setProfileId(e.target.value)}>{live.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
              </Field>
            )}
          </div>
        ))}
      </Card>
      {ready && (
        <div key={`${kind}:${profile?.id}`} className="grid gap-4 lg:grid-cols-2 items-start">
          <SingleCode fields={fields} make={make} keep={keep} />
          <ManyCodes fields={fields} make={make} keep={keep} />
        </div>
      )}
      <SavedCodes org={org} made={made} />
    </div>
  );
}

type Keep = (codes: Array<{ reference: string; text: string }>) => Promise<void>;
/** What a code is found by: its reference, or else its first required value. */
const referenceOf = (fields: CodeField[], values: Record<string, string>) => (values.ref || values[(fields.find((f) => f.required) ?? fields[0]!).claim] || '').slice(0, 128);

/** Every code made here, newest first. Codes made before this list existed are not in it. */
function SavedCodes({ org, made }: { org: Org; made: number }) {
  const [typed, setTyped] = useState('');
  const [f, setF] = useState({ q: '', kind: '', status: '', page: 0 });
  useEffect(() => {
    const timer = setTimeout(() => setF((x) => (x.q === typed.trim() ? x : { ...x, q: typed.trim(), page: 0 })), 300);
    return () => clearTimeout(timer);
  }, [typed]);
  const { data, error, reload } = useLoad(() => orgApi.codes(org.id, f), [org.id, f, made]);
  const [taking, setTaking] = useState<QrCodeRow | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const change = async (row: QrCodeRow, withdrawn: boolean) => {
    setBusy(true);
    setProblem(null);
    try {
      await orgApi.withdrawCode(org.id, row.id, withdrawn ? { withdrawn, reason: reason.trim() } : { withdrawn });
      setTaking(null);
      setReason('');
      reload();
    } catch (e) {
      setProblem(orgError(e));
    } finally {
      setBusy(false);
    }
  };
  const pages = data ? Math.ceil(data.total / data.pageSize) : 0;
  return (
    <Card>
      <CardHeader title="Codes you made" description="Only the reference and a fingerprint are kept, not the names inside signed codes. A signed code cannot be downloaded again: make a new one." />
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <Field label="Search by reference" htmlFor="codes-q"><Input id="codes-q" leadingIcon={Search} value={typed} onChange={(e) => setTyped(e.target.value)} /></Field>
        <Field label="Kind of code" htmlFor="codes-kind"><Select id="codes-kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value, page: 0 })}><option value="">All</option><option value="link">Link code</option><option value="signed">Signed code</option></Select></Field>
        <Field label="Status" htmlFor="codes-status"><Select id="codes-status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value, page: 0 })}><option value="">All</option><option value="active">In use</option><option value="withdrawn">Withdrawn</option></Select></Field>
      </div>
      {problem && !taking && <Notice tone="critical" icon={AlertCircle} className="mt-4">{problem}</Notice>}
      <div className="mt-4">
        {!data ? <LoadGate error={error} onRetry={reload} /> : data.codes.length === 0 ? (
          <p className="text-sm text-ink-muted">{f.q || f.kind || f.status ? 'No codes match.' : 'No codes yet. Codes you make from now on appear here.'}</p>
        ) : (
          <ul className="divide-y divide-line">
            {data.codes.map((r) => (
              <li key={r.id} className="py-3 flex flex-wrap items-center gap-3 text-[13px]">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="font-medium text-ink wrap-anywhere">{r.reference} <Badge tone={r.withdrawnAtIso ? 'critical' : 'neutral'}>{r.withdrawnAtIso ? 'Withdrawn' : r.kind === 'link' ? 'Link code' : 'Signed code'}</Badge></p>
                  <p className="text-xs text-ink-faint mt-0.5 wrap-anywhere">{day(r.createdAtIso)}{r.createdBy && ` · ${r.createdBy}`}{r.withdrawReason && ` · ${r.withdrawReason}`}</p>
                </div>
                {org.role === 'owner' && (r.withdrawnAtIso
                  ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => void change(r, false)}>Bring back</Button>
                  : <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setProblem(null); setReason(''); setTaking(r); }}>Withdraw</Button>)}
              </li>
            ))}
          </ul>
        )}
      </div>
      {pages > 1 && (
        <div className="mt-3 flex items-center justify-between gap-3 text-[13px] text-ink-muted">
          <Button size="sm" disabled={f.page === 0} onClick={() => setF({ ...f, page: f.page - 1 })}>Previous</Button>
          <span>{`Page ${f.page + 1} of ${pages}`}</span>
          <Button size="sm" disabled={f.page + 1 >= pages} onClick={() => setF({ ...f, page: f.page + 1 })}>Next</Button>
        </div>
      )}
      <Sheet open={taking !== null} onClose={() => setTaking(null)} title={`Withdraw the code for ${taking?.reference}?`} description="Anyone who checks it from now on is told that you took it back. The document itself is not revoked: do that under All documents.">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void change(taking!, true); }}>
          <Field label="Reason" htmlFor="code-reason" hint="Only your team sees this.">
            <Textarea id="code-reason" rows={3} required minLength={5} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          {problem && <Notice tone="critical" icon={AlertCircle}>{problem}</Notice>}
          <Button type="submit" variant="danger" block loading={busy}>Withdraw code</Button>
        </form>
      </Sheet>
    </Card>
  );
}

function SingleCode({ fields, make, keep }: { fields: CodeField[]; make: (v: Record<string, string>) => Promise<string>; keep: Keep }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [code, setCode] = useState<{ text: string; svg: string; name: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setProblem(null);
    try {
      const filled: Record<string, string> = Object.fromEntries(fields.map((f) => [f.claim, (values[f.claim] ?? '').trim()]).filter(([, v]) => v));
      const text = await make(filled);
      await keep([{ reference: referenceOf(fields, filled), text }]);
      const { toString } = await import('qrcode');
      setCode({ text, svg: await toString(text, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' }), name: safeName(values[fields[0].claim] ?? '') });
    } catch (err) {
      setCode(null);
      setProblem(orgError(err));
    }
  };
  const png = async () => {
    const { toDataURL } = await import('qrcode');
    downloadBlob(await (await fetch(await toDataURL(code!.text, { width: 1024, margin: 2, errorCorrectionLevel: 'M' }))).blob(), `${code!.name}-qr.png`);
  };
  return (
    <Card>
      <CardHeader title="One code" />
      <form onSubmit={submit} className="mt-4 space-y-4">
        {fields.map((f) => (
          <Field key={f.claim} label={f.label} optional={!f.required} htmlFor={`qr-${f.claim}`}>
            <Input id={`qr-${f.claim}`} required={f.required} maxLength={128} value={values[f.claim] ?? ''} onChange={(e) => { setCode(null); setValues({ ...values, [f.claim]: e.target.value }); }} />
          </Field>
        ))}
        {problem && <Notice tone="critical" icon={AlertCircle}>{problem}</Notice>}
        <Button type="submit" variant="primary">Create code</Button>
      </form>
      {code && (
        <div className="mt-5 flex flex-wrap items-center gap-4">
          <img alt={`QR code for ${code.name}`} className="size-44 rounded-2xl border border-line bg-white" src={`data:image/svg+xml;utf8,${encodeURIComponent(code.svg)}`} />
          <div className="flex flex-col gap-2">
            <Button size="sm" icon={Download} onClick={() => void png()}>PNG</Button>
            <Button size="sm" icon={Download} onClick={() => downloadBlob(new Blob([code.svg], { type: 'image/svg+xml' }), `${code.name}-qr.svg`)}>SVG for print</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function ManyCodes({ fields, make, keep }: { fields: CodeField[]; make: (v: Record<string, string>) => Promise<string>; keep: Keep }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const columns = fields.map((f) => f.claim);
  useEffect(() => setDone(null), [fields]);

  const run = async (file: File) => {
    setBusy(true);
    setProblem(null);
    setDone(null);
    try {
      const [head, ...rows] = parseCsv(await file.text());
      const at = columns.map((k) => (head ?? []).findIndex((h) => h.trim().toLowerCase() === k.toLowerCase()));
      const missing = fields.filter((f, i) => f.required && at[i] < 0);
      if (missing.length) throw new Error(`Missing column: ${missing.map((f) => f.claim).join(', ')}. Start from the template.`);
      if (!rows.length) throw new Error('The file has a header but no rows.');
      if (rows.length > MAX_ROWS) throw new Error(`Up to ${MAX_ROWS.toLocaleString(numberLocale())} rows at a time.`);
      const out: string[][] = [];
      const codes: Array<{ reference: string; text: string }> = [];
      for (const [i, r] of rows.entries()) {
        const values = Object.fromEntries(columns.map((k, n) => [k, at[n] < 0 ? '' : (r[at[n]] ?? '').trim()]).filter(([, v]) => v));
        const empty = fields.find((f) => f.required && !values[f.claim]);
        if (empty) throw new Error(`Line ${i + 2} has no ${empty.claim}.`);
        const text = await make(values);
        codes.push({ reference: referenceOf(fields, values), text });
        out.push([...r.slice(0, head.length), ...Array(Math.max(0, head.length - r.length)).fill(''), text]);
      }
      await keep(codes);
      downloadBlob(new Blob([toCsv([[...head, 'qr_content'], ...out])], { type: 'text/csv;charset=utf-8' }), 'certificate-qr-codes.csv');
      setDone(`${out.length.toLocaleString(numberLocale())} codes created.`);
    } catch (e) {
      setProblem(orgError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader
        title="Many codes"
        description="Upload a CSV and get it back with a qr_content column for your certificate software to print as a QR code."
        action={<Button size="sm" icon={Download} onClick={() => downloadBlob(new Blob([toCsv([columns, fields.map((f) => (f.claim === 'date' ? '2026-07-01' : `Example ${f.label.toLowerCase()}`))])], { type: 'text/csv;charset=utf-8' }), 'qr-template.csv')}>Template</Button>}
      />
      <div className="mt-4">
        <Field label="CSV file" htmlFor="qr-csv" hint={`Columns: ${columns.join(', ')}. The file stays on this device. Only the references are saved with your organisation.`}>
          <input id="qr-csv" type="file" accept=".csv,text/csv" disabled={busy} className={fileInput} onChange={(e) => { const f = e.target.files?.[0]; if (f) void run(f); e.target.value = ''; }} />
        </Field>
      </div>
      {problem && <Notice tone="critical" icon={AlertCircle} className="mt-4">{problem}</Notice>}
      {done && <Notice tone="low" icon={CheckCircle2} className="mt-4">{done} The file was downloaded.</Notice>}
    </Card>
  );
}
