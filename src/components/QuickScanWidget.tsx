import jsQR from 'jsqr';
import {
  AlertCircle,
  ArrowUpRight,
  Camera,
  CameraOff,
  FileSearch,
  FileText,
  FileUp,
  Loader2,
  QrCode,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  extractQrFromImageFile,
  extractQrFromPdfFile,
  processDocumentFile,
  type ProcessedDocumentClientResult,
} from '../lib/clientMedia';
import type {
  DocumentAnalysisReport,
  UnifiedVerificationRecord,
  UrlAnalysisReport,
} from '../types/security';
import { RiskScorePill, VerificationStatusBadge } from './StatusBadge';

type QuickTab = 'document' | 'qr';
type QuickQrMode = 'image' | 'pdf' | 'camera' | 'payload';

export function QuickScanWidget({
  authToken,
  onSaveReport,
  onSelectReport,
  onOpenFullTool,
  onStartBulkDocumentUpload,
}: {
  authToken: string | null;
  onSaveReport: (
    type: 'document' | 'qr',
    subjectTitle: string,
    report: DocumentAnalysisReport | UrlAnalysisReport
  ) => Promise<UnifiedVerificationRecord>;
  onSelectReport: (record: UnifiedVerificationRecord) => void;
  onOpenFullTool: (page: 'documents' | 'qr') => void;
  onStartBulkDocumentUpload: (
    files: File[],
    options?: { expectedIssuer?: string }
  ) => void;
}) {
  const [activeTab, setActiveTab] = useState<QuickTab>('document');

  // Document state
  const [processedDoc, setProcessedDoc] = useState<ProcessedDocumentClientResult | null>(null);
  const [bulkFiles, setBulkFiles] = useState<File[]>([]);
  const [expectedIssuer, setExpectedIssuer] = useState('');
  const [docStage, setDocStage] = useState<'idle' | 'parsing' | 'analyzing'>('idle');

  // QR state
  const [qrMode, setQrMode] = useState<QuickQrMode>('image');
  const [qrPayload, setQrPayload] = useState('');
  const [qrPurpose, setQrPurpose] = useState('University Admission Verification');
  const [qrParsing, setQrParsing] = useState(false);
  const [qrAnalyzing, setQrAnalyzing] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [latestResult, setLatestResult] = useState<UnifiedVerificationRecord | null>(null);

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
    return () => stopCamera();
  }, []);

  useEffect(() => {
    if (activeTab !== 'qr' || qrMode !== 'camera') {
      stopCamera();
    }
  }, [activeTab, qrMode]);

  const handleDocFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setError(null);
    setLatestResult(null);

    if (files.length > 1) {
      setProcessedDoc(null);
      setBulkFiles(files.slice(0, 10));
      return;
    }

    setBulkFiles([]);
    setDocStage('parsing');
    try {
      const parsed = await processDocumentFile(files[0]);
      setProcessedDoc(parsed);
    } catch (err) {
      setProcessedDoc(null);
      setError(err instanceof Error ? err.message : 'Unable to process selected document.');
    } finally {
      setDocStage('idle');
    }
  };

  const handleAnalyzeDoc = async () => {
    if (!processedDoc) return;
    setError(null);
    setDocStage('analyzing');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const res = await fetch('/api/analyze/document', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          fileName: processedDoc.fileName,
          mimeType: processedDoc.mimeType,
          fileSizeBytes: processedDoc.fileSizeBytes,
          rawBase64: processedDoc.rawBase64,
          pageImagesBase64: processedDoc.pageImagesBase64,
          extractedPdfText: processedDoc.extractedPdfText,
          pageCount: processedDoc.pageCount,
          embeddedQrPayloads: processedDoc.embeddedQrPayloads,
          expectedIssuer: expectedIssuer.trim() || undefined,
        }),
      });

      const data = (await res.json()) as { report?: DocumentAnalysisReport; error?: string };
      if (!res.ok || !data.report) {
        throw new Error(data.error || 'Document analysis failed.');
      }

      const saved = await onSaveReport('document', processedDoc.fileName, data.report);
      setLatestResult(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Document verification failed.');
    } finally {
      setDocStage('idle');
    }
  };

  const handleInspectQr = async (payloadOverride?: string) => {
    const target = (payloadOverride ?? qrPayload).trim();
    if (!target) {
      setError('Decode or enter a QR payload before inspecting.');
      return;
    }
    setError(null);
    setQrAnalyzing(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const res = await fetch('/api/analyze/url', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          url: target,
          intendedPurpose: qrPurpose,
        }),
      });

      const data = (await res.json()) as { report?: UrlAnalysisReport; error?: string };
      if (!res.ok || !data.report) {
        throw new Error(data.error || 'QR destination inspection failed.');
      }

      const saved = await onSaveReport(
        'qr',
        `QR: ${data.report.destinationDomain || target.slice(0, 56)}`,
        data.report
      );
      setLatestResult(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to inspect QR destination.');
    } finally {
      setQrAnalyzing(false);
    }
  };

  const handleQrImageChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setLatestResult(null);
    setQrParsing(true);
    try {
      const { payloads } = await extractQrFromImageFile(file);
      if (payloads.length === 0) {
        setQrPayload('');
        setError('No readable QR code detected in that image.');
      } else {
        setQrPayload(payloads[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to decode QR image.');
    } finally {
      setQrParsing(false);
    }
  };

  const handleQrPdfChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setLatestResult(null);
    setQrParsing(true);
    try {
      const payloads = await extractQrFromPdfFile(file);
      if (payloads.length === 0) {
        setQrPayload('');
        setError('No QR codes found in the uploaded PDF.');
      } else {
        setQrPayload(payloads[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to scan PDF for QR codes.');
    } finally {
      setQrParsing(false);
    }
  };

  const startCamera = async () => {
    setError(null);
    setLatestResult(null);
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
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const code = jsQR(img.data, canvas.width, canvas.height, { inversionAttempts: 'attemptBoth' });
            if (code?.data) {
              const decoded = code.data.trim();
              setQrPayload(decoded);
              stopCamera();
              void handleInspectQr(decoded);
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
          ? `Camera unavailable: ${err.message}. Try uploading a QR image or PDF instead.`
          : 'Unable to access camera.'
      );
      stopCamera();
    }
  };

  const handleDocDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleDocFiles(e.dataTransfer.files);
    }
  };

  return (
    <section className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Quick Scan</h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            Run a document authenticity check or decode and inspect a QR code directly from the dashboard.
          </p>
        </div>

        <div className="flex items-center gap-3 self-start sm:self-auto">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-md">
            <button
              type="button"
              onClick={() => {
                setActiveTab('document');
                setError(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'document'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <FileSearch className="w-3.5 h-3.5" />
              <span>Document Uploader</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('qr');
                setError(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'qr'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>QR Scanner</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => onOpenFullTool(activeTab === 'document' ? 'documents' : 'qr')}
            className="hidden md:inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300 whitespace-nowrap shrink-0"
          >
            <span>Full Tool</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {activeTab === 'document' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          <div className="lg:col-span-7">
            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDocDrop}
              className="h-full min-h-40 flex flex-col items-center justify-center border border-dashed border-slate-300 dark:border-slate-700 rounded-lg p-6 text-center bg-slate-50 dark:bg-[#11192C] hover:bg-slate-100/80 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
            >
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    void handleDocFiles(e.target.files);
                  }
                }}
                className="sr-only"
              />
              <Upload className="w-7 h-7 text-slate-500 dark:text-slate-400 mb-2" />
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {docStage === 'parsing'
                  ? 'Computing SHA-256 & extracting text...'
                  : bulkFiles.length > 1
                  ? `Bulk Batch Ready: ${bulkFiles.length} documents selected`
                  : processedDoc
                  ? `Staged: ${processedDoc.fileName}`
                  : 'Drop one or multiple PDF, PNG, or JPEG documents here'}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
                {bulkFiles.length > 1
                  ? `${bulkFiles.map((f) => f.name).slice(0, 3).join(', ')}${bulkFiles.length > 3 ? ` +${bulkFiles.length - 3} more` : ''}`
                  : processedDoc
                  ? `${(processedDoc.fileSizeBytes / 1024).toFixed(1)} KB · ${processedDoc.pageCount} page(s) · ${processedDoc.embeddedQrPayloads.length} QR(s)`
                  : 'Single file or up to 10 documents for bulk upload'}
              </div>
            </label>
          </div>

          <div className="lg:col-span-5 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Expected Issuing Organization (Optional)
                </label>
                <input
                  type="text"
                  value={expectedIssuer}
                  onChange={(e) => setExpectedIssuer(e.target.value)}
                  placeholder="e.g., University of Ilorin"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              {processedDoc && (
                <div className="p-2.5 bg-slate-50 dark:bg-[#11192C] border border-slate-200 dark:border-slate-800 rounded-md flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <FileText className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0" />
                  <span className="font-mono truncate">SHA-256: {processedDoc.sha256Hash.slice(0, 20)}...</span>
                </div>
              )}

              {bulkFiles.length > 1 && (
                <div className="p-2.5 bg-slate-50 dark:bg-[#11192C] border border-slate-200 dark:border-slate-800 rounded-md flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-medium tabular-nums">{bulkFiles.length} documents queued for batch run</span>
                  <button
                    type="button"
                    onClick={() => setBulkFiles([])}
                    className="text-blue-700 dark:text-blue-400 hover:underline font-medium shrink-0"
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>

            {bulkFiles.length > 1 ? (
              <button
                type="button"
                onClick={() => {
                  onStartBulkDocumentUpload(bulkFiles, {
                    expectedIssuer: expectedIssuer.trim() || undefined,
                  });
                  setBulkFiles([]);
                }}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap"
              >
                <span>Queue {bulkFiles.length} Documents for Verification</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!processedDoc || docStage !== 'idle'}
                onClick={() => void handleAnalyzeDoc()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
              >
                {docStage === 'analyzing' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Analysing Document...</span>
                  </>
                ) : (
                  <span>Run Document Verification</span>
                )}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          <div className="lg:col-span-7 space-y-3">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-md">
              {(
                [
                  ['image', 'Image'],
                  ['pdf', 'PDF'],
                  ['camera', 'Camera'],
                  ['payload', 'Payload'],
                ] as Array<[QuickQrMode, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setQrMode(id);
                    setError(null);
                  }}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    qrMode === id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {qrMode === 'image' && (
              <label className="block border border-dashed border-slate-300 dark:border-slate-700 rounded-lg p-6 text-center bg-slate-50 dark:bg-[#11192C] hover:bg-slate-100/80 dark:hover:bg-slate-800/60 transition-colors cursor-pointer">
                <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleQrImageChange} className="sr-only" />
                <Upload className="w-6 h-6 text-slate-500 dark:text-slate-400 mx-auto mb-2" />
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {qrParsing ? 'Decoding QR image...' : 'Upload PNG or JPEG containing a QR code'}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Decoded locally before threat inspection
                </div>
              </label>
            )}

            {qrMode === 'pdf' && (
              <label className="block border border-dashed border-slate-300 dark:border-slate-700 rounded-lg p-6 text-center bg-slate-50 dark:bg-[#11192C] hover:bg-slate-100/80 dark:hover:bg-slate-800/60 transition-colors cursor-pointer">
                <input type="file" accept="application/pdf,.pdf" onChange={handleQrPdfChange} className="sr-only" />
                <FileUp className="w-6 h-6 text-slate-500 dark:text-slate-400 mx-auto mb-2" />
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {qrParsing ? 'Scanning PDF pages for QR codes...' : 'Upload a PDF to extract embedded QR codes'}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Scans pages 1–5 automatically
                </div>
              </label>
            )}

            {qrMode === 'camera' && (
              <div className="space-y-2.5">
                <div className="relative bg-slate-950 rounded-lg overflow-hidden h-44 flex items-center justify-center border border-slate-800">
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
                  />
                  <canvas ref={canvasRef} className="hidden" />
                  {!cameraActive && (
                    <button
                      type="button"
                      onClick={startCamera}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors"
                    >
                      <Camera className="w-4 h-4" />
                      <span>Start Camera Scanner</span>
                    </button>
                  )}
                </div>
                {cameraActive && (
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <CameraOff className="w-3.5 h-3.5" />
                    <span>Stop Camera</span>
                  </button>
                )}
              </div>
            )}

            {qrMode === 'payload' && (
              <textarea
                rows={3}
                value={qrPayload}
                onChange={(e) => setQrPayload(e.target.value)}
                placeholder="Paste decoded QR string or URL (e.g., https://portal-verify.example.com/login)"
                className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            )}

            {qrPayload && qrMode !== 'payload' && (
              <div className="p-2.5 bg-slate-50 dark:bg-[#11192C] border border-slate-200 dark:border-slate-800 rounded-md text-xs font-mono text-slate-800 dark:text-slate-200 break-all">
                Decoded: {qrPayload}
              </div>
            )}
          </div>

          <div className="lg:col-span-5 flex flex-col justify-between gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Stated QR Purpose (Mismatch Check)
              </label>
              <select
                value={qrPurpose}
                onChange={(e) => setQrPurpose(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="University Admission Verification">University Admission Verification</option>
                <option value="Student Portal Access">Student Portal Access</option>
                <option value="Certificate Verification">Certificate Verification</option>
                <option value="Payment Confirmation">Payment Confirmation</option>
                <option value="Event Registration">Event Registration</option>
                <option value="Official Institutional Website">Official Institutional Website</option>
              </select>
            </div>

            <button
              type="button"
              disabled={!qrPayload.trim() || qrAnalyzing}
              onClick={() => void handleInspectQr()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            >
              {qrAnalyzing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Inspecting QR Destination...</span>
                </>
              ) : (
                <span>Inspect QR Destination</span>
              )}
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-md flex items-start gap-2 text-xs text-red-800 dark:text-red-300">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {latestResult && (
        <div className="p-4 bg-slate-50 dark:bg-[#11192C] border border-slate-200 dark:border-slate-800 rounded-lg flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">{latestResult.referenceId}</span>
              <VerificationStatusBadge status={latestResult.verificationStatus} />
              <RiskScorePill score={latestResult.riskScore} classification={latestResult.riskClassification} />
            </div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {latestResult.subjectTitle}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">{latestResult.summary}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onSelectReport(latestResult)}
              className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-blue-700 rounded-md hover:bg-slate-800 dark:hover:bg-blue-600 transition-colors whitespace-nowrap"
            >
              View Full Report
            </button>
            <button
              type="button"
              onClick={() => setLatestResult(null)}
              className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
