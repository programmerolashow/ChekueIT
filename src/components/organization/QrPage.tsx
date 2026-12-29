/** Makes QR codes to print on certificates: a link to the public check, or a code signed with the organisation's own key. */
import { numberLocale } from '../../i18n';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { certificateLink, loadSigner, type Signer } from '../../lib/issuerCodes';
import { issuerApi } from '../../lib/issuerApi';
import { downloadBlob, orgApi, orgError, type Org } from '../../lib/orgApi';
import { parseCsv, toCsv } from '../../shared/csv';
import { linkOrigin } from '../../shared/site';
import { AlertCircle, ArrowLeft, CheckCircle2, Download } from '../ui/icons';
import { Button, Card, CardHeader, Field, Input, Notice, SegmentedControl, Select } from '../ui/primitives';
import { LoadGate, useLoad } from './shared';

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

  const live = useMemo(() => (data?.profiles ?? []).filter((p) => p.approvedVersion > 0 && p.approvedDefinition), [data]);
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
    return signer!.sign({ ...(profile ? { typ: profile.documentCategory, prf: profile.id } : {}), ...values });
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
          <SingleCode fields={fields} make={make} />
          <ManyCodes fields={fields} make={make} />
        </div>
      )}
    </div>
  );
}

function SingleCode({ fields, make }: { fields: CodeField[]; make: (v: Record<string, string>) => Promise<string> }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [code, setCode] = useState<{ text: string; svg: string; name: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setProblem(null);
    try {
      const text = await make(Object.fromEntries(fields.map((f) => [f.claim, (values[f.claim] ?? '').trim()]).filter(([, v]) => v)));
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

function ManyCodes({ fields, make }: { fields: CodeField[]; make: (v: Record<string, string>) => Promise<string> }) {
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
      for (const [i, r] of rows.entries()) {
        const values = Object.fromEntries(columns.map((k, n) => [k, at[n] < 0 ? '' : (r[at[n]] ?? '').trim()]).filter(([, v]) => v));
        const empty = fields.find((f) => f.required && !values[f.claim]);
        if (empty) throw new Error(`Line ${i + 2} has no ${empty.claim}.`);
        out.push([...r.slice(0, head.length), ...Array(Math.max(0, head.length - r.length)).fill(''), await make(values)]);
      }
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
        <Field label="CSV file" htmlFor="qr-csv" hint={`Columns: ${columns.join(', ')}. The file stays on this device.`}>
          <input id="qr-csv" type="file" accept=".csv,text/csv" disabled={busy} className={fileInput} onChange={(e) => { const f = e.target.files?.[0]; if (f) void run(f); e.target.value = ''; }} />
        </Field>
      </div>
      {problem && <Notice tone="critical" icon={AlertCircle} className="mt-4">{problem}</Notice>}
      {done && <Notice tone="low" icon={CheckCircle2} className="mt-4">{done} The file was downloaded.</Notice>}
    </Card>
  );
}
