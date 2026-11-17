import { useState } from 'react';
import { AUTO_CATEGORY, DOCUMENT_CATEGORIES, requestDocumentAnalysis, type DocumentContext } from '../../lib/analysisApi';
import { copyText } from '../../lib/clipboard';
import { processDocumentFile, type ProcessedDocumentClientResult } from '../../lib/clientMedia';
import type { UnifiedVerificationRecord } from '../../types/security';
import { AlertCircle, CheckCircle2, Copy, Documents, FileCheck2, FileText, QrCode, Trash2, X } from '../ui/icons';
import { Button, Field, IconButton, Input, Notice, Select } from '../ui/primitives';
import { AnalysisProgress, ContextDisclosure, Dropzone } from './ScanShared';
import type { SaveReportFn } from './UrlScanPanel';

const MAX_BATCH = 10;
const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPTED = ['application/pdf', 'image/png', 'image/jpeg'];
const DOC_STEPS = ['Fingerprint matched against issuer registries', 'Reading text and layout for tampering signs', 'Checking any embedded QR codes'];

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function rejectReason(file: File): string | null {
  const okType = ACCEPTED.includes(file.type) || /\.(pdf|png|jpe?g)$/i.test(file.name);
  if (!okType) return 'unsupported type';
  if (file.size > MAX_BYTES) return 'over 10 MB';
  return null;
}

export function DocumentScanPanel({
  authToken,
  onSaveReport,
  onResult,
  onStartBulk,
  compact,
}: {
  authToken: string | null;
  onSaveReport: SaveReportFn;
  onResult: (record: UnifiedVerificationRecord) => void;
  onStartBulk: (files: File[], ctx: DocumentContext) => void;
  compact?: boolean;
}) {
  const [single, setSingle] = useState<ProcessedDocumentClientResult | null>(null);
  const [batch, setBatch] = useState<File[]>([]);
  const [category, setCategory] = useState(AUTO_CATEGORY);
  const [issuer, setIssuer] = useState('');
  const [domain, setDomain] = useState('');
  const [stage, setStage] = useState<'idle' | 'parsing' | 'analyzing'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [hashCopied, setHashCopied] = useState(false);

  const ctx: DocumentContext = { claimedCategory: category, expectedIssuer: issuer, expectedDomain: domain };

  const onFiles = async (files: File[]) => {
    setError(null);
    setNotice(null);
    const rejected = files.map((f) => [f, rejectReason(f)] as const).filter(([, r]) => r);
    const valid = files.filter((f) => !rejectReason(f));
    if (rejected.length) {
      setError(`Skipped ${rejected.map(([f, r]) => `${f.name} (${r})`).join(', ')}. Use PDF, PNG or JPEG up to 10 MB.`);
    }
    if (valid.length === 0) return;

    if (valid.length > 1 || batch.length > 0) {
      setSingle(null);
      const merged = [...batch, ...valid];
      if (merged.length > MAX_BATCH) setNotice(`Only the first ${MAX_BATCH} files are kept per batch.`);
      setBatch(merged.slice(0, MAX_BATCH));
      return;
    }

    setStage('parsing');
    try {
      setSingle(await processDocumentFile(valid[0]));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read that file.');
      setSingle(null);
    } finally {
      setStage('idle');
    }
  };

  const analyze = async () => {
    if (!single) return;
    setError(null);
    setStage('analyzing');
    try {
      const report = await requestDocumentAnalysis(single, ctx, authToken);
      const saved = await onSaveReport('document', single.fileName, report);
      onResult(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setStage('idle');
    }
  };

  const queueBatch = () => {
    const count = batch.length;
    onStartBulk(batch, ctx);
    setBatch([]);
    setNotice(`${count} documents queued. Progress appears on the Overview and each result is saved to History.`);
  };

  const reset = () => {
    setSingle(null);
    setBatch([]);
    setError(null);
  };

  const filled = [category !== AUTO_CATEGORY ? category : '', issuer, domain].filter((v) => v.trim()).length;
  const busy = stage !== 'idle';

  return (
    <div className="space-y-4">
      {!single && batch.length === 0 && (
        <Dropzone
          accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
          multiple
          onFiles={(f) => void onFiles(f)}
          busy={stage === 'parsing'}
          icon={FileCheck2}
          compact={compact}
          title={stage === 'parsing' ? 'Reading document…' : 'Choose a document'}
          hint={`PDF, PNG or JPEG up to 10 MB. Select up to ${MAX_BATCH} to verify as a batch.`}
        />
      )}

      {single && (
        <div className="rounded-2xl border border-line overflow-hidden">
          <div className="flex gap-3 p-3">
            <div className="size-20 sm:size-24 rounded-xl bg-sunken border border-line overflow-hidden flex items-center justify-center shrink-0">
              {single.previewDataUrl ? (
                <img src={single.previewDataUrl} alt={`First page of ${single.fileName}`} className="size-full object-cover object-top" />
              ) : (
                <FileText className="size-8 text-ink-faint" />
              )}
            </div>
            <div className="min-w-0 flex-1 py-0.5">
              <div className="flex items-start gap-2">
                <p className="text-sm font-medium text-ink break-all line-clamp-2 flex-1">{single.fileName}</p>
                <IconButton icon={X} label="Remove document" size="sm" onClick={reset} className="-mt-1 -mr-1" disabled={busy} />
              </div>
              <p className="text-xs text-ink-muted mt-1 font-mono tabular-nums">
                {formatBytes(single.fileSizeBytes)} · {single.pageCount} page{single.pageCount === 1 ? '' : 's'}
              </p>
              <p className="text-xs text-ink-muted mt-1 flex items-center gap-1.5">
                <QrCode className="size-3.5" />
                {single.embeddedQrPayloads.length === 0
                  ? 'No QR codes found'
                  : `${single.embeddedQrPayloads.length} QR code${single.embeddedQrPayloads.length > 1 ? 's' : ''} will be checked`}
              </p>
            </div>
          </div>
          <div className="border-t border-line px-3 py-2.5 flex items-center gap-2 bg-raised">
            <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-ink-faint shrink-0">SHA-256</span>
            <code className="font-mono text-xs text-ink-muted truncate flex-1" title={single.sha256Hash}>
              {single.sha256Hash}
            </code>
            <button
              type="button"
              onClick={async () => {
                setHashCopied(await copyText(single.sha256Hash));
                window.setTimeout(() => setHashCopied(false), 1600);
              }}
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-full text-xs text-ink-muted hover:text-ink hover:bg-sunken shrink-0"
            >
              {hashCopied ? <CheckCircle2 className="size-3.5" /> : <Copy className="size-3.5" />}
              {hashCopied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      )}

      {batch.length > 0 && (
        <div className="rounded-2xl border border-line">
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <h3 className="text-sm font-medium text-ink flex items-center gap-2">
              <Documents className="size-4.5 text-ink-muted" /> {batch.length} of {MAX_BATCH} documents
            </h3>
            <button type="button" onClick={reset} className="text-[13px] font-medium text-ink-muted hover:text-ink">
              Clear all
            </button>
          </div>
          <ul className="divide-y divide-line border-t border-line max-h-72 overflow-y-auto">
            {batch.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center gap-3 pl-4 pr-2 py-1.5">
                <FileText className="size-4.5 text-ink-faint shrink-0" />
                <span className="text-[13px] text-ink truncate flex-1">{f.name}</span>
                <span className="text-xs font-mono tabular-nums text-ink-faint shrink-0">{formatBytes(f.size)}</span>
                <IconButton icon={Trash2} size="sm" label={`Remove ${f.name}`} onClick={() => setBatch((b) => b.filter((_, j) => j !== i))} />
              </li>
            ))}
          </ul>
          {batch.length < MAX_BATCH && (
            <div className="border-t border-line p-3">
              <Dropzone
                accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                multiple
                onFiles={(f) => void onFiles(f)}
                compact
                title="Add more"
                hint={`${MAX_BATCH - batch.length} more allowed`}
              />
            </div>
          )}
        </div>
      )}

      <ContextDisclosure
        title="What is this document?"
        description="Optional. Claims about the document are checked against what's inside it."
        filledCount={filled}
      >
        <Field label="Document type" htmlFor="doc-category">
          <Select id="doc-category" value={category} onChange={(e) => setCategory(e.target.value)}>
            {DOCUMENT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Issued by" htmlFor="doc-issuer">
          <Input id="doc-issuer" value={issuer} maxLength={140} onChange={(e) => setIssuer(e.target.value)} placeholder="e.g. University of Ilorin" />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Issuer's official domain" htmlFor="doc-domain">
            <Input id="doc-domain" value={domain} maxLength={200} autoCapitalize="off" spellCheck={false} onChange={(e) => setDomain(e.target.value)} placeholder="e.g. unilorin.edu.ng" className="font-mono" />
          </Field>
        </div>
      </ContextDisclosure>

      {error && (
        <Notice tone="critical" icon={AlertCircle}>
          {error}
        </Notice>
      )}
      {notice && (
        <Notice tone="low" icon={CheckCircle2}>
          {notice}
        </Notice>
      )}
      {stage === 'analyzing' && <AnalysisProgress steps={DOC_STEPS} />}

      {batch.length > 0 ? (
        <Button variant="primary" size="lg" icon={Documents} block onClick={queueBatch}>
          Verify {batch.length} documents
        </Button>
      ) : (
        <Button variant="primary" size="lg" icon={FileCheck2} block loading={stage === 'analyzing'} disabled={!single || busy} onClick={() => void analyze()}>
          {stage === 'analyzing' ? 'Verifying… (up to a minute)' : 'Verify document'}
        </Button>
      )}

      {!compact && (
        <p className="text-xs text-ink-faint text-center">
          A document is only marked Verified when its fingerprint matches an issuer's registry. Appearance alone never qualifies.
        </p>
      )}
    </div>
  );
}
