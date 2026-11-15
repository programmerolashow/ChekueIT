import jsQR from 'jsqr';
import { AlertCircle, Camera, CameraOff, FileUp, Loader2, QrCode, Upload } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { extractQrFromImageFile, extractQrFromPdfFile } from '../lib/clientMedia';
import type { UnifiedVerificationRecord, UrlAnalysisReport } from '../types/security';
import { ReportDetailView } from './ReportDetailView';

const PURPOSE_PRESETS = [
  'University Admission Verification',
  'Student Portal Access',
  'Certificate Verification',
  'Payment Confirmation',
  'Event Registration',
  'Official Institutional Website',
  'Custom Purpose',
];

type ScanMode = 'camera' | 'image' | 'pdf' | 'manual';

export function QrScannerView({
  authToken,
  onSaveReport,
}: {
  authToken: string | null;
  onSaveReport: (
    type: 'qr',
    subjectTitle: string,
    report: UrlAnalysisReport
  ) => Promise<UnifiedVerificationRecord>;
}) {
  const [mode, setMode] = useState<ScanMode>('image');
  const [purposePreset, setPurposePreset] = useState('University Admission Verification');
  const [customPurpose, setCustomPurpose] = useState('');
  const [expectedDomain, setExpectedDomain] = useState('');
  const [decodedPayloads, setDecodedPayloads] = useState<string[]>([]);
  const [selectedPayload, setSelectedPayload] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [latestRecord, setLatestRecord] = useState<UnifiedVerificationRecord | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const stopCamera = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  useEffect(() => {
    if (mode !== 'camera') {
      stopCamera();
    }
  }, [mode]);

  const effectivePurpose =
    purposePreset === 'Custom Purpose'
      ? customPurpose.trim() || 'General QR Verification'
      : purposePreset;

  const inspectPayload = async (payload: string) => {
    const trimmed = payload.trim();
    if (!trimmed) {
      setError('No QR payload available to inspect.');
      return;
    }
    setError(null);
    setAnalyzing(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const res = await fetch('/api/analyze/url', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          url: trimmed,
          intendedPurpose: effectivePurpose,
          expectedDomain: expectedDomain.trim() || undefined,
        }),
      });

      const data = (await res.json()) as { report?: UrlAnalysisReport; error?: string };
      if (!res.ok || !data.report) {
        throw new Error(data.error || 'Failed to analyze decoded QR destination.');
      }

      const saved = await onSaveReport('qr', `QR: ${data.report.destinationDomain || trimmed.slice(0, 60)}`, data.report);
      setLatestRecord(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'QR inspection failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  const startCamera = async () => {
    setError(null);
    setLatestRecord(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraActive(true);

      const scanFrame = () => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!video || !canvas || !streamRef.current) return;

        if (video.readyState === video.HAVE_ENOUGH_DATA) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const code = jsQR(imgData.data, canvas.width, canvas.height, { inversionAttempts: 'attemptBoth' });
            if (code?.data) {
              const decoded = code.data.trim();
              setDecodedPayloads([decoded]);
              setSelectedPayload(decoded);
              stopCamera();
              void inspectPayload(decoded);
              return;
            }
          }
        }
        rafRef.current = requestAnimationFrame(scanFrame);
      };

      rafRef.current = requestAnimationFrame(scanFrame);
    } catch (err) {
      setError(
        err instanceof Error
          ? `Camera access unavailable: ${err.message}. You can upload a QR image or PDF instead.`
          : 'Unable to access camera.'
      );
      stopCamera();
    }
  };

  const handleImageUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setLatestRecord(null);
    setParsing(true);
    try {
      const { payloads, previewUrl: url } = await extractQrFromImageFile(file);
      setPreviewUrl(url);
      setDecodedPayloads(payloads);
      if (payloads.length === 0) {
        setSelectedPayload('');
        setError('No readable QR code was detected in that image. Try cropping closer to the QR code.');
      } else {
        setSelectedPayload(payloads[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to decode QR image.');
    } finally {
      setParsing(false);
    }
  };

  const handlePdfUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setLatestRecord(null);
    setPreviewUrl(null);
    setParsing(true);
    try {
      const payloads = await extractQrFromPdfFile(file);
      setDecodedPayloads(payloads);
      if (payloads.length === 0) {
        setSelectedPayload('');
        setError('No QR codes were detected across the first 5 pages of the uploaded PDF.');
      } else {
        setSelectedPayload(payloads[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to extract QR codes from PDF.');
    } finally {
      setParsing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Scanner Input Panel */}
        <div className="lg:col-span-7 bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">QR Code Security Scanner</h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Decode QR payloads safely without opening them directly on your device.
              </p>
            </div>
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/90 rounded-md shrink-0">
              {(
                [
                  ['camera', 'Camera'],
                  ['image', 'Image'],
                  ['pdf', 'PDF'],
                  ['manual', 'Payload'],
                ] as Array<[ScanMode, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setMode(id);
                    setError(null);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    mode === id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Mode Body */}
          {mode === 'camera' && (
            <div className="space-y-3">
              <div className="relative bg-slate-950 rounded-lg overflow-hidden aspect-video flex items-center justify-center border border-slate-800">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
                />
                <canvas ref={canvasRef} className="hidden" />
                {!cameraActive && (
                  <div className="text-center p-6">
                    <Camera className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                    <p className="text-xs text-slate-300 mb-3">
                      Point your webcam or mobile camera at a QR code to decode and inspect its destination.
                    </p>
                    <button
                      type="button"
                      onClick={startCamera}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors"
                    >
                      <Camera className="w-4 h-4" />
                      <span>Start Camera Scanner</span>
                    </button>
                  </div>
                )}
              </div>
              {cameraActive && (
                <button
                  type="button"
                  onClick={stopCamera}
                  className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <CameraOff className="w-3.5 h-3.5" />
                  <span>Stop Camera</span>
                </button>
              )}
            </div>
          )}

          {mode === 'image' && (
            <div className="space-y-3">
              <label className="block border border-dashed border-slate-300 dark:border-slate-700 rounded-lg p-8 text-center bg-slate-50 dark:bg-[#11192C] hover:bg-slate-100/70 dark:hover:bg-slate-800/60 transition-colors cursor-pointer">
                <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleImageUpload} className="sr-only" />
                <Upload className="w-7 h-7 text-slate-500 dark:text-slate-400 mx-auto mb-2" />
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {parsing ? 'Decoding QR image...' : 'Upload PNG or JPEG containing a QR code'}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">Decodes locally in browser before sending payload for threat check</div>
              </label>
              {previewUrl && (
                <div className="flex items-center gap-4 p-3 bg-slate-50 dark:bg-[#11192C] border border-slate-200 dark:border-slate-800 rounded-md">
                  <img src={previewUrl} alt="Uploaded QR preview" className="w-20 h-20 object-contain bg-white border border-slate-200 dark:border-slate-700 rounded" />
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    <div className="font-medium text-slate-900 dark:text-slate-100">Image Decoded</div>
                    <div className="mt-0.5 font-mono">
                      {decodedPayloads.length} QR payload(s) found
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {mode === 'pdf' && (
            <label className="block border border-dashed border-slate-300 dark:border-slate-700 rounded-lg p-8 text-center bg-slate-50 dark:bg-[#11192C] hover:bg-slate-100/70 dark:hover:bg-slate-800/60 transition-colors cursor-pointer">
              <input type="file" accept="application/pdf,.pdf" onChange={handlePdfUpload} className="sr-only" />
              <FileUp className="w-7 h-7 text-slate-500 dark:text-slate-400 mx-auto mb-2" />
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {parsing ? 'Scanning PDF pages for QR codes...' : 'Upload a PDF notice, invoice, or certificate'}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">Automatically scans pages 1–5 for embedded QR codes</div>
            </label>
          )}

          {mode === 'manual' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Decoded QR Payload or URL</label>
              <textarea
                rows={3}
                value={selectedPayload}
                onChange={(e) => setSelectedPayload(e.target.value)}
                placeholder="Paste decoded QR string (e.g., https://portal-verify.example.com/login or upi://pay?...)"
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          )}

          {/* Decoded Payload Selector */}
          {decodedPayloads.length > 0 && mode !== 'manual' && (
            <div className="p-3 bg-slate-50 dark:bg-[#11192C] border border-slate-200 dark:border-slate-800 rounded-md space-y-2">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">Decoded Payload</div>
              {decodedPayloads.length > 1 ? (
                <select
                  value={selectedPayload}
                  onChange={(e) => setSelectedPayload(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded"
                >
                  {decodedPayloads.map((p, i) => (
                    <option key={i} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="text-xs font-mono text-slate-900 dark:text-slate-100 break-all">{selectedPayload}</div>
              )}
            </div>
          )}

          {error && (
            <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-md flex items-start gap-2.5 text-xs text-red-800 dark:text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Context & Destination Mismatch Configuration */}
        <div className="lg:col-span-5 bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <QrCode className="w-4 h-4 text-blue-700 dark:text-blue-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Intended Purpose & Mismatch Check</h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Specify what this QR code claims to do so ChekueIT can detect deceptive redirects, fake login portals, or unexpected destinations.
            </p>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Stated Purpose</label>
              <select
                value={purposePreset}
                onChange={(e) => setPurposePreset(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {PURPOSE_PRESETS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>

            {purposePreset === 'Custom Purpose' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Describe Expected Purpose</label>
                <input
                  type="text"
                  value={customPurpose}
                  onChange={(e) => setCustomPurpose(e.target.value)}
                  placeholder="e.g., UNILORIN student registration portal"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Expected Official Domain (Optional)
              </label>
              <input
                type="text"
                value={expectedDomain}
                onChange={(e) => setExpectedDomain(e.target.value)}
                placeholder="e.g., unilorin.edu.ng"
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={!selectedPayload.trim() || analyzing}
            onClick={() => void inspectPayload(selectedPayload)}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {analyzing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Inspecting Destination...</span>
              </>
            ) : (
              <span>Inspect QR Destination</span>
            )}
          </button>
        </div>
      </div>

      {latestRecord && <ReportDetailView record={latestRecord} authToken={authToken} />}
    </div>
  );
}
