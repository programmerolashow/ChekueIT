import { useEffect, useRef, useState } from 'react';
import { describePayload, QR_PURPOSE_PRESETS, requestUrlAnalysis } from '../../lib/analysisApi';
import { extractQrFromImageFile, extractQrFromPdfFile } from '../../lib/clientMedia';
import type { UnifiedVerificationRecord } from '../../types/security';
import { AlertCircle, Camera, FileUp, Flashlight, FlashlightOn, Image, QrCode, TextField, X } from '../ui/icons';
import { Button, cx, Field, Input, Notice, SegmentedControl, Textarea } from '../ui/primitives';
import type { RecheckRef } from './ScanPage';
import { AnalysisProgress, ContextDisclosure, Dropzone } from './ScanShared';
import { useQrCamera, type QrScanMetrics } from './useQrCamera';
import { getAuthToken } from '../../lib/auth';
import { Badge } from '../ui/primitives';
import { KeyRound, ShieldAlert, ShieldCheck } from '../ui/icons';
import type { SaveReportFn } from './UrlScanPanel';

type Mode = 'camera' | 'image' | 'pdf' | 'text';

const QR_STEPS = ['Decoded on your device. Nothing was opened.', 'Tracing the destination and redirects', 'Comparing it with the stated purpose'];

/** A code checked this recently is not re-analysed: the saved result is shown again. */
const REUSE_MS = 5 * 60 * 1000;
const SIGNED_PREFIX = 'CHKV1:';

interface IssuerCodeResult {
  status: 'valid' | 'invalid' | 'unknown_key' | 'revoked_key' | 'revoked_document' | 'malformed' | 'absent';
  kid: string | null;
  organizationName: string | null;
  claims: Record<string, string> | null;
  profileName: string | null;
  checkedMs: number;
}

async function checkIssuerCode(payload: string): Promise<IssuerCodeResult> {
  const token = await getAuthToken().catch(() => null);
  const res = await fetch('/api/analyze/issuer-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ payload }),
  });
  const data = (await res.json().catch(() => ({}))) as { result?: IssuerCodeResult; error?: string };
  if (!res.ok || !data.result) throw new Error(data.error || 'The verification code could not be checked.');
  return data.result;
}

const ISSUER_CODE_COPY: Record<IssuerCodeResult['status'], { title: string; tone: 'low' | 'critical' | 'elevated'; text: (r: IssuerCodeResult) => string }> = {
  valid: { title: 'Signed by a verified issuer', tone: 'low', text: (r) => `This code was signed by ${r.organizationName}, an issuer ChekueIT has verified. Compare the signed details below with the document you were given: if any differ, the document was changed.` },
  invalid: { title: 'Signature does not match', tone: 'critical', text: (r) => `The code claims to come from ${r.organizationName ?? 'a registered issuer'}, but its signature does not verify. The code was altered or forged.` },
  revoked_key: { title: 'Signed with a revoked key', tone: 'critical', text: (r) => `${r.organizationName ?? 'The issuer'} has revoked the key that signed this code. Do not rely on it.` },
  revoked_document: { title: 'No longer valid', tone: 'critical', text: (r) => `The code is genuine, but ${r.organizationName ?? 'The issuer'} has revoked the document or withdrawn the code. Do not accept it.` },
  unknown_key: { title: 'Unknown signer', tone: 'elevated', text: () => 'This looks like a ChekueIT verification code, but no issuer ChekueIT has verified registered the key that signed it. Treat it as unproven.' },
  malformed: { title: 'Damaged verification code', tone: 'elevated', text: () => 'The code is not a valid signed token. It may be damaged or imitated.' },
  absent: { title: 'No signature', tone: 'elevated', text: () => 'No signature was found.' },
};

function defaultMode(): Mode {
  const touch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
  return touch && Boolean(navigator.mediaDevices?.getUserMedia) ? 'camera' : 'image';
}

export function QrScanPanel({
  authToken,
  onSaveReport,
  onResult,
  compact,
  recheck,
}: {
  authToken: string | null;
  onSaveReport: SaveReportFn;
  onResult: (record: UnifiedVerificationRecord) => void;
  compact?: boolean;
  recheck?: RecheckRef;
}) {
  const [mode, setMode] = useState<Mode>(defaultMode);
  const [payloads, setPayloads] = useState<string[]>([]);
  const [selected, setSelected] = useState('');
  const [manual, setManual] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [purpose, setPurpose] = useState('');
  const [customPurpose, setCustomPurpose] = useState('');
  const [expectedDomain, setExpectedDomain] = useState('');
  const [parsing, setParsing] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [issuerCode, setIssuerCode] = useState<IssuerCodeResult | null>(null);
  const [timing, setTiming] = useState<{ scan?: QrScanMetrics; assessMs?: number } | null>(null);
  const recentRef = useRef(new Map<string, { record: UnifiedVerificationRecord; at: number }>());
  const inFlightRef = useRef<string | null>(null);

  const effectivePurpose = purpose === '__custom' ? customPurpose.trim() : purpose;

  const inspect = async (payload: string, scan?: QrScanMetrics) => {
    const p = payload.trim();
    if (!p) return;
    setError(null);
    setInfo(null);
    setIssuerCode(null);
    const key = `${p}\n${effectivePurpose}\n${expectedDomain.trim().toLowerCase()}`;
    // One request per code: ignore repeat triggers while it runs, reuse a recent result.
    if (inFlightRef.current === key) return;
    const recent = recentRef.current.get(key);
    if (recent && Date.now() - recent.at < REUSE_MS) {
      setInfo(`This code was checked ${Math.round((Date.now() - recent.at) / 1000)} s ago, so that result is shown instead of checking again.`);
      setTiming({ scan, assessMs: 0 });
      if (recheck) recheck.current = null;
      onResult(recent.record);
      return;
    }
    inFlightRef.current = key;
    setAnalyzing(true);
    const t0 = performance.now();
    try {
      if (p.startsWith(SIGNED_PREFIX)) {
        // Issuer-signed codes are verified cryptographically, never opened as links.
        const r = await checkIssuerCode(p);
        setIssuerCode(r);
        setTiming({ scan, assessMs: Math.round(performance.now() - t0) });
        return;
      }
      const check = async () => {
        const report = await requestUrlAnalysis(p, { intendedPurpose: effectivePurpose, expectedDomain, source: 'qr' }, authToken);
        const saved = await onSaveReport('qr', `QR: ${report.destinationDomain || p.slice(0, 60)}`, report);
        recentRef.current.set(key, { record: saved, at: Date.now() });
        onResult(saved);
      };
      await check();
      if (recheck) recheck.current = check;
      setTiming({ scan, assessMs: Math.round(performance.now() - t0) });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'QR inspection failed.');
    } finally {
      inFlightRef.current = null;
      setAnalyzing(false);
    }
  };

  // Always call the latest `inspect` (with the latest purpose/domain) from the camera.
  const inspectRef = useRef(inspect);
  inspectRef.current = inspect;

  const camera = useQrCamera((payload, metrics) => {
    setPayloads([payload]);
    setSelected(payload);
    void inspectRef.current(payload, metrics);
  });

  useEffect(() => {
    if (mode !== 'camera') camera.stop();
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  useEffect(() => () => {
    if (previewUrl?.startsWith('blob:')) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const takeDecoded = (found: string[], emptyMessage: string) => {
    const unique = Array.from(new Set(found.map((f) => f.trim()).filter(Boolean)));
    setPayloads(unique);
    setSelected(unique[0] ?? '');
    if (unique.length === 0) setError(emptyMessage);
  };

  const onImage = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setError(null);
    setParsing(true);
    try {
      const { payloads: found, previewUrl: url } = await extractQrFromImageFile(file);
      setPreviewUrl(url);
      takeDecoded(found, 'No QR code found in that photo. Retake it closer, straight-on and in focus.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read that image.');
    } finally {
      setParsing(false);
    }
  };

  const onPdf = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setError(null);
    setPreviewUrl(null);
    setParsing(true);
    try {
      takeDecoded(await extractQrFromPdfFile(file), 'No QR codes found on pages 1–5 of that PDF.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read that PDF.');
    } finally {
      setParsing(false);
    }
  };

  const clearDecoded = () => {
    setPayloads([]);
    setSelected('');
    setPreviewUrl(null);
    setError(null);
  };

  const activePayload = mode === 'text' ? manual : selected;
  const busy = parsing || analyzing;

  return (
    <div className="space-y-4">
      <SegmentedControl
        label="How do you want to scan?"
        value={mode}
        onChange={setMode}
        fill
        options={[
          { value: 'camera', label: 'Camera', icon: Camera },
          { value: 'image', label: 'Photo', icon: Image },
          { value: 'pdf', label: 'PDF', icon: FileUp },
          { value: 'text', label: 'Text', icon: TextField },
        ]}
      />

      {mode === 'camera' && (
        <div className="space-y-3">
          <div
            className={cx(
              'relative overflow-hidden rounded-3xl bg-[#05080f] mx-auto w-full',
              compact ? 'aspect-[4/3] max-w-md' : 'aspect-[3/4] sm:aspect-video max-w-xl'
            )}
          >
            <video ref={camera.videoRef} playsInline muted className={cx('absolute inset-0 size-full object-cover', camera.state !== 'scanning' && 'opacity-0')} />
            <canvas ref={camera.canvasRef} className="hidden" />

            {camera.state === 'scanning' ? (
              <>
                {/* Viewfinder */}
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none" aria-hidden="true">
                  <div className="relative size-[62%] max-w-72 max-h-72 aspect-square">
                    {['top-0 start-0 border-t-4 border-s-4 rounded-ss-3xl', 'top-0 end-0 border-t-4 border-e-4 rounded-se-3xl', 'bottom-0 start-0 border-b-4 border-s-4 rounded-es-3xl', 'bottom-0 end-0 border-b-4 border-e-4 rounded-ee-3xl'].map((c) => (
                      <span key={c} className={cx('absolute size-10 border-white', c)} />
                    ))}
                    <span className="absolute inset-x-4 top-1/2 h-0.5 bg-brand/80 animate-pulse" />
                  </div>
                </div>
                <p className="absolute top-4 inset-x-0 text-center text-[13px] font-medium text-white/90">Point at a QR code</p>
                <div className="absolute bottom-4 inset-x-0 flex items-center justify-center gap-3">
                  {camera.torchAvailable && (
                    <button
                      type="button"
                      onClick={() => void camera.toggleTorch()}
                      aria-pressed={camera.torchOn}
                      aria-label={camera.torchOn ? 'Turn torch off' : 'Turn torch on'}
                      className="size-12 rounded-full bg-white/15 backdrop-blur text-white flex items-center justify-center"
                    >
                      {camera.torchOn ? <FlashlightOn weight="bold" className="size-6" /> : <Flashlight className="size-6" />}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={camera.stop}
                    className="h-12 px-5 rounded-full bg-white/15 backdrop-blur text-white text-sm font-medium inline-flex items-center gap-2"
                  >
                    <X className="size-5" /> Stop
                  </button>
                </div>
              </>
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6">
                <span className="size-16 rounded-full bg-white/10 flex items-center justify-center mb-4">
                  <QrCode className="size-8 text-white" />
                </span>
                <p className="text-[15px] font-medium text-white">Scan without opening the link</p>
                <p className="text-[13px] text-white/60 mt-1 max-w-xs">The code is decoded on your device and checked before you visit it.</p>
                <Button variant="primary" size="lg" icon={Camera} loading={camera.state === 'starting'} onClick={() => void camera.start()} className="mt-5" disabled={analyzing}>
                  {camera.state === 'starting' ? 'Starting camera…' : 'Start camera'}
                </Button>
              </div>
            )}
          </div>
          {camera.error && (
            <Notice tone="elevated" icon={AlertCircle} action={<Button size="sm" variant="ghost" onClick={() => setMode('image')}>Use a photo</Button>}>
              {camera.error}
            </Notice>
          )}
        </div>
      )}

      {mode === 'image' && (
        <Dropzone
          accept="image/png,image/jpeg,image/webp"
          onFiles={(f) => void onImage(f)}
          busy={parsing}
          icon={Image}
          compact={compact}
          title={parsing ? 'Reading QR code…' : 'Choose or take a photo'}
          hint="A screenshot or photo of the QR code. It's decoded on your device."
        />
      )}

      {mode === 'pdf' && (
        <Dropzone
          accept="application/pdf,.pdf"
          onFiles={(f) => void onPdf(f)}
          busy={parsing}
          icon={FileUp}
          compact={compact}
          title={parsing ? 'Scanning pages…' : 'Choose a PDF'}
          hint="Invoices, letters or certificates. Pages 1–5 are scanned for QR codes."
        />
      )}

      {mode === 'text' && (
        <Field label="QR content" htmlFor="qr-text" hint="Paste the text a QR reader showed you, e.g. a link, upi://pay?… or WIFI:…">
          <Textarea
            id="qr-text"
            rows={3}
            value={manual}
            maxLength={4096}
            autoCapitalize="off"
            spellCheck={false}
            onChange={(e) => setManual(e.target.value)}
            className="font-mono"
          />
        </Field>
      )}

      {mode !== 'text' && payloads.length > 0 && (
        <div className="rounded-2xl border border-line">
          <div className="flex items-center justify-between gap-3 px-4 pt-3">
            <h3 className="text-[13px] font-medium text-ink">
              {payloads.length === 1 ? 'QR code found' : `${payloads.length} QR codes found. Choose one`}
            </h3>
            <button type="button" onClick={clearDecoded} className="text-[13px] font-medium text-ink-muted hover:text-ink">
              Clear
            </button>
          </div>
          <div className="p-2 flex gap-3 items-start">
            {previewUrl && (
              <img src={previewUrl} alt="Uploaded QR" className="size-16 rounded-xl object-contain bg-white border border-line m-2 shrink-0" />
            )}
            <ul className="flex-1 min-w-0 space-y-1" role="radiogroup" aria-label="Decoded QR codes">
              {payloads.map((p) => {
                const info = describePayload(p);
                const isSel = p === selected;
                return (
                  <li key={p}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={isSel}
                      onClick={() => setSelected(p)}
                      className={cx('w-full text-start px-3 py-2.5 rounded-xl transition-colors', isSel ? 'bg-brand-soft' : 'hover:bg-sunken')}
                    >
                      <span className="block text-xs font-medium text-ink-muted">
                        {info.kind} · {info.display}
                      </span>
                      <span className="block font-mono text-[13px] text-ink break-all line-clamp-2">{p}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}

      <ContextDisclosure
        title="What is this QR code for?"
        description="Optional. ChekueIT flags codes whose destination doesn't match what they claim."
        filledCount={[effectivePurpose, expectedDomain].filter((v) => v.trim()).length}
      >
        <div className="sm:col-span-2 -mx-1">
          <div className="relative flex gap-2 overflow-x-auto scrollbar-none px-1 pb-1" role="radiogroup" aria-label="Stated purpose">
            {[...QR_PURPOSE_PRESETS, '__custom'].map((p) => {
              const active = purpose === p;
              return (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setPurpose(active ? '' : p)}
                  className={cx(
                    'h-9 px-3.5 rounded-full text-[13px] whitespace-nowrap border transition-colors shrink-0',
                    active ? 'bg-brand text-brand-ink border-transparent' : 'border-line-strong text-ink hover:bg-sunken'
                  )}
                >
                  {p === '__custom' ? 'Something else…' : p}
                </button>
              );
            })}
          </div>
        </div>
        {purpose === '__custom' && (
          <div className="sm:col-span-2">
            <Field label="Describe it" htmlFor="qr-custom">
              <Input id="qr-custom" value={customPurpose} maxLength={300} onChange={(e) => setCustomPurpose(e.target.value)} placeholder="e.g. Pay for parking at Ikeja City Mall" />
            </Field>
          </div>
        )}
        <div className="sm:col-span-2">
          <Field label="Official domain" htmlFor="qr-domain">
            <Input id="qr-domain" value={expectedDomain} maxLength={200} autoCapitalize="off" spellCheck={false} onChange={(e) => setExpectedDomain(e.target.value)} placeholder="e.g. unilorin.edu.ng" className="font-mono" />
          </Field>
        </div>
      </ContextDisclosure>

      {error && mode !== 'camera' && (
        <Notice tone="critical" icon={AlertCircle}>
          {error}
        </Notice>
      )}
      {error && mode === 'camera' && !camera.error && (
        <Notice tone="critical" icon={AlertCircle}>
          {error}
        </Notice>
      )}

      {info && <Notice tone="neutral">{info}</Notice>}

      {issuerCode && (
        <div className="rounded-2xl border border-line p-4 space-y-3" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-medium text-ink-faint">Issuer verification code</div>
            <Badge tone={ISSUER_CODE_COPY[issuerCode.status].tone} icon={issuerCode.status === 'valid' ? ShieldCheck : ShieldAlert}>
              {ISSUER_CODE_COPY[issuerCode.status].title}
            </Badge>
          </div>
          <p className="text-sm text-ink leading-6">{ISSUER_CODE_COPY[issuerCode.status].text(issuerCode)}</p>
          {issuerCode.claims && Object.keys(issuerCode.claims).length > 0 && (
            <div className="rounded-xl bg-sunken px-3.5 py-3">
              <div className="flex items-center gap-1.5 text-xs font-medium text-ink-muted">
                <KeyRound className="size-3.5" /> Signed details{issuerCode.profileName ? ` · ${issuerCode.profileName}` : ''} (key {issuerCode.kid})
              </div>
              <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
                {Object.entries(issuerCode.claims).map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-ink-faint font-mono">{k}</dt>
                    <dd className="text-ink font-mono break-all">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          <p className="text-xs text-ink-faint">To check the whole document against the issuer's rules, upload it under Check a document.</p>
        </div>
      )}

      {timing && (timing.scan || timing.assessMs !== undefined) && (
        <p className="text-xs text-ink-faint tabular-nums">
          {timing.scan?.cameraInitMs != null && `Camera ready in ${timing.scan.cameraInitMs} ms · `}
          {timing.scan?.timeToDecodeMs != null && `decoded in ${timing.scan.timeToDecodeMs} ms (${timing.scan.engine === 'native' ? 'built-in detector' : 'jsQR'}, ${timing.scan.attempts} frame${timing.scan.attempts === 1 ? '' : 's'}) · `}
          {timing.assessMs ? `checked in ${(timing.assessMs / 1000).toFixed(1)} s` : timing.assessMs === 0 ? 'reused a recent result' : ''}
        </p>
      )}

      {analyzing && <AnalysisProgress steps={QR_STEPS} />}

      {mode !== 'camera' || payloads.length > 0 ? (
        <Button variant="primary" size="lg" icon={QrCode} block loading={analyzing} disabled={!activePayload.trim() || busy} onClick={() => void inspect(activePayload)}>
          {analyzing ? 'Checking destination…' : 'Check this QR code'}
        </Button>
      ) : null}
    </div>
  );
}
