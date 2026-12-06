import { useEffect, useRef, useState } from 'react';
import { describePayload, QR_PURPOSE_PRESETS, requestUrlAnalysis } from '../../lib/analysisApi';
import { extractQrFromImageFile, extractQrFromPdfFile } from '../../lib/clientMedia';
import type { UnifiedVerificationRecord } from '../../types/security';
import { AlertCircle, Camera, FileUp, Flashlight, FlashlightOn, Image, QrCode, TextField, X } from '../ui/icons';
import { Button, cx, Field, Input, Notice, SegmentedControl, Textarea } from '../ui/primitives';
import { AnalysisProgress, ContextDisclosure, Dropzone } from './ScanShared';
import { useQrCamera } from './useQrCamera';
import type { SaveReportFn } from './UrlScanPanel';

type Mode = 'camera' | 'image' | 'pdf' | 'text';

const QR_STEPS = ['Decoded on your device. Nothing was opened.', 'Tracing the destination and redirects', 'Comparing it with the stated purpose'];

function defaultMode(): Mode {
  const touch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
  return touch && Boolean(navigator.mediaDevices?.getUserMedia) ? 'camera' : 'image';
}

export function QrScanPanel({
  authToken,
  onSaveReport,
  onResult,
  compact,
}: {
  authToken: string | null;
  onSaveReport: SaveReportFn;
  onResult: (record: UnifiedVerificationRecord) => void;
  compact?: boolean;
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

  const effectivePurpose = purpose === '__custom' ? customPurpose.trim() : purpose;

  const inspect = async (payload: string) => {
    const p = payload.trim();
    if (!p) return;
    setError(null);
    setAnalyzing(true);
    try {
      const report = await requestUrlAnalysis(p, { intendedPurpose: effectivePurpose, expectedDomain, source: 'qr' }, authToken);
      const saved = await onSaveReport('qr', `QR: ${report.destinationDomain || p.slice(0, 60)}`, report);
      onResult(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'QR inspection failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  // Always call the latest `inspect` (with the latest purpose/domain) from the camera.
  const inspectRef = useRef(inspect);
  inspectRef.current = inspect;

  const camera = useQrCamera((payload) => {
    setPayloads([payload]);
    setSelected(payload);
    void inspectRef.current(payload);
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
                    {['top-0 left-0 border-t-4 border-l-4 rounded-tl-3xl', 'top-0 right-0 border-t-4 border-r-4 rounded-tr-3xl', 'bottom-0 left-0 border-b-4 border-l-4 rounded-bl-3xl', 'bottom-0 right-0 border-b-4 border-r-4 rounded-br-3xl'].map((c) => (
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
                      className={cx('w-full text-left px-3 py-2.5 rounded-xl transition-colors', isSel ? 'bg-brand-soft' : 'hover:bg-sunken')}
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

      {analyzing && <AnalysisProgress steps={QR_STEPS} />}

      {mode !== 'camera' || payloads.length > 0 ? (
        <Button variant="primary" size="lg" icon={QrCode} block loading={analyzing} disabled={!activePayload.trim() || busy} onClick={() => void inspect(activePayload)}>
          {analyzing ? 'Checking destination…' : 'Check this QR code'}
        </Button>
      ) : null}
    </div>
  );
}
