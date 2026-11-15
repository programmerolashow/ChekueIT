import { AlertCircle, CheckCircle2, FileText, Loader2, ShieldAlert, Upload } from 'lucide-react';
import { useState, type ChangeEvent, type DragEvent } from 'react';
import { processDocumentFile, type ProcessedDocumentClientResult } from '../lib/clientMedia';
import type { DocumentAnalysisReport, UnifiedVerificationRecord } from '../types/security';
import { ReportDetailView } from './ReportDetailView';

const DOCUMENT_CATEGORIES = [
  'Auto-Detect Category',
  'Academic Transcript',
  'University Certificate / Diploma',
  'Admission Letter',
  'Student Identification Card',
  'Government-Issued ID',
  'Employment Letter',
  'Business Registration Document',
  'Invoice / Financial Receipt',
  'Other Digital Credential',
];

export function DocumentVerificationView({
  authToken,
  onSaveReport,
  onStartBulkDocumentUpload,
}: {
  authToken: string | null;
  onSaveReport: (
    type: 'document',
    subjectTitle: string,
    report: DocumentAnalysisReport
  ) => Promise<UnifiedVerificationRecord>;
  onStartBulkDocumentUpload: (
    files: File[],
    options?: {
      claimedCategory?: string;
      expectedIssuer?: string;
      expectedDomain?: string;
    }
  ) => void;
}) {
  const [processed, setProcessed] = useState<ProcessedDocumentClientResult | null>(null);
  const [bulkFiles, setBulkFiles] = useState<File[]>([]);
  const [claimedCategory, setClaimedCategory] = useState('Auto-Detect Category');
  const [expectedIssuer, setExpectedIssuer] = useState('');
  const [expectedDomain, setExpectedDomain] = useState('');
  const [stage, setStage] = useState<'idle' | 'parsing' | 'analyzing'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [latestRecord, setLatestRecord] = useState<UnifiedVerificationRecord | null>(null);
  const [bulkQueuedNotice, setBulkQueuedNotice] = useState<string | null>(null);

  const handleFilesSelected = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setError(null);
    setBulkQueuedNotice(null);
    setLatestRecord(null);

    if (files.length > 1) {
      setProcessed(null);
      setBulkFiles(files.slice(0, 10));
      return;
    }

    setBulkFiles([]);
    setStage('parsing');
    try {
      const result = await processDocumentFile(files[0]);
      setProcessed(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse uploaded file.');
      setProcessed(null);
    } finally {
      setStage('idle');
    }
  };

  const handleFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void handleFilesSelected(e.target.files);
    }
  };

  const handleDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleFilesSelected(e.dataTransfer.files);
    }
  };

  const handleAnalyze = async () => {
    if (!processed) return;
    setError(null);
    setStage('analyzing');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const res = await fetch('/api/analyze/document', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          fileName: processed.fileName,
          mimeType: processed.mimeType,
          fileSizeBytes: processed.fileSizeBytes,
          rawBase64: processed.rawBase64,
          pageImagesBase64: processed.pageImagesBase64,
          extractedPdfText: processed.extractedPdfText,
          pageCount: processed.pageCount,
          embeddedQrPayloads: processed.embeddedQrPayloads,
          claimedCategory: claimedCategory === 'Auto-Detect Category' ? undefined : claimedCategory,
          expectedIssuer: expectedIssuer.trim() || undefined,
          expectedDomain: expectedDomain.trim() || undefined,
        }),
      });

      const data = (await res.json()) as { report?: DocumentAnalysisReport; error?: string };
      if (!res.ok || !data.report) {
        throw new Error(data.error || 'Document forensic analysis failed.');
      }

      const saved = await onSaveReport('document', processed.fileName, data.report);
      setLatestRecord(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification request failed.');
    } finally {
      setStage('idle');
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Upload & Context Panel */}
        <div className="lg:col-span-7 bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Upload Document for Forensic Inspection</h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Supports PDF, JPEG, and PNG up to 10 MB. Extracts OCR text, checks embedded QR codes, detects visual anomalies, and verifies against institutional SHA-256 registries.
            </p>
          </div>

          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleDrop}
            className="block border border-dashed border-slate-300 dark:border-slate-700 rounded-lg p-8 text-center bg-slate-50 dark:bg-[#11192C] hover:bg-slate-100/70 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
          >
            <input
              type="file"
              multiple
              accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
              onChange={handleFileInput}
              className="sr-only"
            />
            <Upload className="w-8 h-8 text-slate-500 dark:text-slate-400 mx-auto mb-2.5" />
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {stage === 'parsing'
                ? 'Rendering pages & computing SHA-256...'
                : bulkFiles.length > 1
                ? `${bulkFiles.length} documents staged for bulk verification`
                : 'Drop one or multiple documents here or click to browse'}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              PDF, PNG, or JPEG · Maximum 10 MB per file (up to 10 files per batch)
            </div>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Claimed Document Category</label>
              <select
                value={claimedCategory}
                onChange={(e) => setClaimedCategory(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {DOCUMENT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Expected Issuing Organization</label>
              <input
                type="text"
                value={expectedIssuer}
                onChange={(e) => setExpectedIssuer(e.target.value)}
                placeholder="e.g., University of Ilorin"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Expected Official Verification Domain (Optional)
            </label>
            <input
              type="text"
              value={expectedDomain}
              onChange={(e) => setExpectedDomain(e.target.value)}
              placeholder="e.g., unilorin.edu.ng"
              className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          {error && (
            <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-md flex items-start gap-2.5 text-xs text-red-800 dark:text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {bulkQueuedNotice && (
            <div className="p-3 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 rounded-md flex items-start gap-2.5 text-xs text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{bulkQueuedNotice}</span>
            </div>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Visual quality alone never marks a file VERIFIED.
            </div>
            {bulkFiles.length > 1 ? (
              <button
                type="button"
                onClick={() => {
                  const count = bulkFiles.length;
                  onStartBulkDocumentUpload(bulkFiles, {
                    claimedCategory: claimedCategory === 'Auto-Detect Category' ? undefined : claimedCategory,
                    expectedIssuer: expectedIssuer.trim() || undefined,
                    expectedDomain: expectedDomain.trim() || undefined,
                  });
                  setBulkFiles([]);
                  setBulkQueuedNotice(`Queued ${count} documents for background verification. Track live progress on the Dashboard.`);
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
              >
                <span>Queue Bulk Verification ({bulkFiles.length})</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!processed || stage !== 'idle'}
                onClick={handleAnalyze}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
              >
                {stage === 'analyzing' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Analysing Document...</span>
                  </>
                ) : (
                  <span>Run Verification</span>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Live Pre-Analysis Preview & Fingerprint Panel */}
        <div className="lg:col-span-5 bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Document Staging & Pre-Scan</h3>
          {bulkFiles.length > 1 ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                <span className="font-semibold">{bulkFiles.length} Files Staged for Batch Upload</span>
                <button
                  type="button"
                  onClick={() => setBulkFiles([])}
                  className="text-blue-700 dark:text-blue-400 hover:underline font-medium"
                >
                  Clear Batch
                </button>
              </div>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md bg-slate-50 dark:bg-[#11192C] max-h-64 overflow-y-auto text-xs">
                {bulkFiles.map((file, idx) => (
                  <li key={`${file.name}-${idx}`} className="px-3 py-2 flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-800 dark:text-slate-200 truncate">{file.name}</span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                      {(file.size / 1024).toFixed(1)} KB
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : !processed ? (
            <div className="py-16 text-center text-xs text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-800 rounded-md bg-slate-50 dark:bg-[#11192C]">
              <FileText className="w-8 h-8 text-slate-400 mx-auto mb-2" />
              Select a document to compute its SHA-256 fingerprint and extract embedded QR codes before server inspection.
            </div>
          ) : (
            <div className="space-y-4">
              {processed.previewDataUrl && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden bg-slate-100 dark:bg-[#11192C] max-h-60 flex items-center justify-center">
                  <img
                    src={processed.previewDataUrl}
                    alt={`Preview of ${processed.fileName}`}
                    className="max-h-60 w-auto object-contain"
                  />
                </div>
              )}

              <dl className="space-y-2 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500 dark:text-slate-400">File Name</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100 truncate">{processed.fileName}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500 dark:text-slate-400">Size · Pages</dt>
                  <dd className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                    {(processed.fileSizeBytes / 1024).toFixed(1)} KB · {processed.pageCount} page(s)
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400 mb-1">Client SHA-256 Fingerprint</dt>
                  <dd className="font-mono text-[11px] bg-slate-50 dark:bg-[#11192C] border border-slate-200 dark:border-slate-800 rounded p-2 break-all text-slate-800 dark:text-slate-200">
                    {processed.sha256Hash}
                  </dd>
                </div>
                <div className="pt-1">
                  <dt className="text-slate-500 dark:text-slate-400 mb-1">Embedded QR Codes Detected</dt>
                  <dd>
                    {processed.embeddedQrPayloads.length === 0 ? (
                      <span className="text-slate-600 dark:text-slate-400">None detected in visual pages</span>
                    ) : (
                      <ul className="space-y-1">
                        {processed.embeddedQrPayloads.map((q, i) => (
                          <li key={i} className="flex items-center gap-1.5 font-mono text-[11px] text-blue-800 dark:text-blue-400 break-all">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>{q}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </dd>
                </div>
              </dl>
            </div>
          )}
        </div>
      </div>

      {/* Inline Completed Report */}
      {latestRecord && (
        <div className="pt-2">
          <div className="flex items-center gap-2 mb-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <ShieldAlert className="w-4 h-4 text-blue-700 dark:text-blue-400" />
            <span>Verification Report Generated</span>
          </div>
          <ReportDetailView record={latestRecord} authToken={authToken} />
        </div>
      )}
    </div>
  );
}
