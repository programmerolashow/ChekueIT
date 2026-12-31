import { dateLocale, inZone } from '../i18n';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Download,
  FileText,
  Globe,
  Link2,
  Lock,
  Printer,
  QrCode,
  Share2,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { cleanStoredText } from '../lib/labels';
import { exportVerificationReportToPdf } from '../lib/pdfExport';
import { draftFromRecord } from '../lib/reportDraft';
import { publishSharedReport } from '../lib/storageService';
import type {
  DocumentAnalysisReport,
  UnifiedVerificationRecord,
  UrlAnalysisReport,
} from '../types/security';
import { linkOrigin } from '../shared/site';
import { ReportPrompt } from './community/ReportPrompt';
import { DestinationPanel, destinationOf, LegitimateWebsite } from './destination/DestinationPanel';
import { RiskScorePill, VerificationStatusBadge } from './StatusBadge';
import { DocumentIntelligencePanel } from './DocumentIntelligencePanel';
import { IssuerEvidencePanel } from './issuer/IssuerEvidencePanel';

/** Plain words for threat-intelligence check outcomes. */
const INTEL_STATUS_LABEL: Record<string, string> = {
  clean: 'Nothing found',
  malicious: 'Dangerous',
  suspicious: 'Suspicious',
  unconfigured: 'Not set up',
  unavailable: 'Not checked',
  unknown: 'No opinion',
};

function isDocumentReport(
  payload: UrlAnalysisReport | DocumentAnalysisReport
): payload is DocumentAnalysisReport {
  return 'sha256Hash' in payload;
}

export function ReportDetailView({
  record,
  authToken,
  onBack,
}: {
  record: UnifiedVerificationRecord | null;
  authToken?: string | null;
  onBack?: () => void;
}) {
  const [showOcrText, setShowOcrText] = useState(false);
  const [shareState, setShareState] = useState<'idle' | 'sharing' | 'copied' | 'error'>('idle');
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);

  useEffect(() => {
    setShareState('idle');
    setShareUrl(null);
    setShareError(null);
  }, [record?.id, record?.referenceId]);

  if (!record) {
    return (
      <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-12 text-center">
        <FileText className="w-10 h-10 text-slate-400 mx-auto mb-3" />
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 mb-1">No Report Selected</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto mb-6">
          Run a Document Verification, QR Scan, or URL Security Check, or select an entry from Verification History to inspect its full forensic breakdown.
        </p>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="px-4 py-2 text-sm font-medium text-white bg-slate-900 dark:bg-blue-700 rounded-md hover:bg-slate-800 dark:hover:bg-blue-600 transition-colors"
          >
            Open Verification History
          </button>
        )}
      </div>
    );
  }

  const payload = record.reportPayload;
  const isDoc = isDocumentReport(payload);

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${record.referenceId}-report.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportPdf = () => {
    exportVerificationReportToPdf(record);
  };

  const handleShare = async () => {
    if (shareState === 'sharing') return;
    setShareState('sharing');
    setShareError(null);
    try {
      const shareId = await publishSharedReport(record, authToken);
      const url = `${linkOrigin(window.location.origin)}/?share=${encodeURIComponent(shareId)}`;
      setShareUrl(url);

      let copied = false;
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
          await navigator.clipboard.writeText(url);
          copied = true;
        } catch {
          copied = false;
        }
      }

      if (!copied) {
        const textarea = document.createElement('textarea');
        textarea.value = url;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(textarea);
      }

      setShareState(copied ? 'copied' : 'error');
      if (!copied) {
        setShareError('Clipboard permission blocked. Copy the permanent link below manually.');
      } else {
        window.setTimeout(() => {
          setShareState((curr) => (curr === 'copied' ? 'idle' : curr));
        }, 2500);
      }
    } catch (err) {
      setShareState('error');
      setShareError(err instanceof Error ? err.message : 'Unable to create permanent share link.');
    }
  };

  return (
    <div className="space-y-6 chekueit-report-print-root">
      <style>{`
        @media print {
          @page {
            size: A4;
            margin: 14mm;
          }
          html, body {
            background: #ffffff !important;
            color: #0f172a !important;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
          aside,
          header,
          .chekueit-no-print {
            display: none !important;
          }
          main {
            padding: 0 !important;
            margin: 0 !important;
            max-width: 100% !important;
            width: 100% !important;
          }
          .chekueit-print-header {
            display: flex !important;
          }
          .chekueit-print-card {
            break-inside: avoid;
            page-break-inside: avoid;
            background: #ffffff !important;
            color: #0f172a !important;
            border-color: #cbd5e1 !important;
          }
          .chekueit-report-print-root table {
            page-break-inside: auto;
          }
          .chekueit-report-print-root thead {
            display: table-header-group;
          }
          .chekueit-report-print-root tr {
            break-inside: avoid;
            page-break-inside: avoid;
          }
        }
      `}</style>

      {/* Print-only masthead for paper output */}
      <div className="hidden chekueit-print-header items-center justify-between border-b-2 border-slate-900 pb-3 mb-4">
        <div>
          <div className="text-base font-bold text-slate-900">ChekueIT — Digital Trust & Verification Report</div>
          <div className="text-xs text-slate-600">Forensic Security & Authenticity Audit Record</div>
        </div>
        <div className="text-end font-mono text-xs text-slate-700 tabular-nums">
          <div>{record.referenceId}</div>
          <div>{new Date(record.createdAtIso).toUTCString()}</div>
        </div>
      </div>

      {/* Shared Snapshot Banner */}
      {record.ownerUid === 'shared' && (
        <div className="chekueit-no-print print:hidden bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-sky-900 dark:text-sky-200">
          <div className="flex items-center gap-2 font-medium">
            <Link2 className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" />
            <span>Viewing a permanent shared verification report snapshot ({record.referenceId}).</span>
          </div>
          <span className="font-mono text-sky-700 dark:text-sky-300">{record.id}</span>
        </div>
      )}

      {record.ownerUid === 'shared' && record.sharedIntegrity === 'legacy_unverified' && (
        <div
          role="alert"
          className="bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 rounded-lg px-4 py-3 flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
          <span>
            <strong className="font-semibold">Integrity not verifiable.</strong> This link was created before ChekueIT
            began signing reports, so the contents below cannot be confirmed as server-issued. Do not rely on its verdict;
            ask the sender to re-run the verification and share a new link.
          </span>
        </div>
      )}

      {record.sharedUpdate && (
        <div
          role="alert"
          className="bg-red-50 dark:bg-red-950/60 border border-red-300 dark:border-red-800 rounded-lg px-4 py-3 flex items-start gap-2 text-xs text-red-900 dark:text-red-200"
        >
          <AlertTriangle className="w-4 h-4 text-red-700 dark:text-red-400 shrink-0 mt-0.5" />
          {record.sharedUpdate === 'issuer_revoked' ? (
            <span>The issuer has revoked this document since this report was made. Do not rely on the result below.</span>
          ) : (
            <span>This website has been confirmed as a scam since this report was made. Do not rely on the result below.</span>
          )}
        </div>
      )}

      <ReportPrompt draft={draftFromRecord(record)} className="chekueit-no-print" />

      {/* Top Report Header */}
      <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-6 chekueit-print-card">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              <span>{record.referenceId}</span>
              <span aria-hidden="true">·</span>
              <span className="uppercase">{record.type}</span>
              <span aria-hidden="true">·</span>
              <span>{new Date(record.createdAtIso).toLocaleString(dateLocale(), inZone())}</span>
            </div>
            <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100 break-words">{record.subjectTitle}</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-3xl">{record.summary}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <VerificationStatusBadge status={record.verificationStatus} />
            <RiskScorePill score={record.riskScore} classification={record.riskClassification} />
            <button
              type="button"
              onClick={handleShare}
              disabled={shareState === 'sharing'}
              className={`chekueit-no-print print:hidden inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                shareState === 'copied'
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700'
                  : 'text-slate-700 dark:text-slate-200 bg-white dark:bg-[#11192C] border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              } disabled:opacity-60`}
            >
              {shareState === 'copied' ? (
                <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              ) : (
                <Share2 className="w-3.5 h-3.5" />
              )}
              <span>
                {shareState === 'sharing'
                  ? 'Sharing...'
                  : shareState === 'copied'
                  ? 'Link Copied'
                  : 'Share'}
              </span>
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              className="chekueit-no-print print:hidden inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-blue-700 rounded-md hover:bg-slate-800 dark:hover:bg-blue-600 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export to PDF</span>
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="chekueit-no-print print:hidden inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#11192C] border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export JSON</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="chekueit-no-print print:hidden inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#11192C] border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>
          </div>
        </div>

        {(shareUrl || shareError) && (
          <div
            className={`chekueit-no-print print:hidden mt-4 px-3.5 py-2.5 rounded-md border text-xs flex flex-wrap items-center justify-between gap-2 ${
              shareError
                ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                : 'bg-slate-50 dark:bg-[#11192C] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
            }`}
          >
            <div className="min-w-0 flex-1">
              {shareError && <div className="font-medium mb-1">{shareError}</div>}
              {shareUrl && (
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-slate-500 dark:text-slate-400 shrink-0">Permanent Link:</span>
                  <span className="font-mono text-slate-900 dark:text-slate-100 truncate select-all">{shareUrl}</span>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setShareUrl(null);
                setShareError(null);
              }}
              className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Recommended Actions */}
        <div className="pt-5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-2.5">Recommended Actions</h3>
          <ul className="space-y-2">
            {payload.recommendedActions.map((action, idx) => (
              <li key={idx} className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-300">
                <ArrowRight className="w-4 h-4 text-blue-700 dark:text-blue-400 mt-0.5 shrink-0" />
                <span className="min-w-0 wrap-anywhere">{action}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* Document-Specific Forensic Details */}
      {isDoc ? (
        <div className="space-y-6">
          {payload.issuerVerification && <IssuerEvidencePanel evaluation={payload.issuerVerification} />}
          {payload.documentIntelligence && <DocumentIntelligencePanel report={payload.documentIntelligence} />}
          {(payload.limitations?.length ?? 0) > 0 && (
            <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-2.5">What this check could not confirm</h3>
              <ul className="space-y-1.5 list-disc ps-4 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {payload.limitations!.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* File & Hash Metadata */}
            <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Cryptographic & File Metadata</h3>
              <dl className="space-y-2.5 text-xs">
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Detected Category</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">{payload.detectedCategory}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">MIME Type & Size</dt>
                  <dd className="font-mono text-slate-800 dark:text-slate-200 mt-0.5 tabular-nums">
                    {payload.mimeType} · {(payload.fileSizeBytes / 1024).toFixed(1)} KB · {payload.pageCount} page(s)
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">SHA-256 Fingerprint</dt>
                  <dd className="font-mono text-[11px] text-slate-800 dark:text-slate-200 wrap-anywhere mt-0.5 bg-slate-50 dark:bg-[#11192C] p-2 rounded border border-slate-200 dark:border-slate-800">
                    {payload.sha256Hash}
                  </dd>
                </div>
                {payload.inputBinding && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">What was analysed</dt>
                    <dd className="text-slate-800 dark:text-slate-200 mt-0.5 leading-relaxed">
                      {payload.inputBinding === 'exact_file'
                        ? 'The fingerprinted file itself.'
                        : 'Pages rendered from this PDF in the submitter’s browser. The fingerprint is of the original file.'}
                    </dd>
                  </div>
                )}
              </dl>
            </div>

            {/* Authoritative & Duplicate Check */}
            <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Authoritative Source & Integrity</h3>
              <div className="space-y-3 text-xs">
                <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#11192C]">
                  <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100 mb-1">
                    {payload.authoritativeMatch.matched ? (
                      <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                    ) : (
                      <ShieldAlert className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                    )}
                    <span>
                      {payload.authoritativeMatch.matched
                        ? `Matched Registry (${payload.authoritativeMatch.status?.toUpperCase()})`
                        : 'No Authoritative Registry Match'}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                    {payload.authoritativeMatch.matched
                      ? `Issued by ${payload.authoritativeMatch.organizationName || 'Registered Institution'} · Ref: ${payload.authoritativeMatch.referenceNumber || 'N/A'}`
                      : 'Document hash was not found in an authoritative issuing ledger. Visual quality alone does not establish authenticity.'}
                  </p>
                  {payload.authoritativeMatch.matched && payload.authoritativeMatch.issuerVerified !== undefined && (
                    <p className="mt-1 text-slate-600 dark:text-slate-400">
                      {payload.authoritativeMatch.issuerVerified ? 'Issuer verified by ChekueIT.' : 'Issuer not verified by ChekueIT.'}
                    </p>
                  )}
                  {(payload.authoritativeMatch.unverifiedIssuerClaims ?? 0) > 0 && (
                    <p className="mt-1 text-amber-800 dark:text-amber-300">
                      {payload.authoritativeMatch.unverifiedIssuerClaims} record(s) for this file come from organisations ChekueIT has not verified. They are not treated as proof.
                    </p>
                  )}
                </div>

                <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#11192C]">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mb-1">Duplicate Identifier Check</div>
                  <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{payload.duplicateIndicator.details}</p>
                </div>
              </div>
            </div>

            {/* Extracted Fields */}
            <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Extracted Document Fields</h3>
              {payload.extractedFields.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">No structured fields extracted.</p>
              ) : (
                <dl className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                  {payload.extractedFields.slice(0, 8).map((field, idx) => (
                    <div key={idx} className="py-2 flex flex-col gap-0.5 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                      <dt className="text-slate-500 dark:text-slate-400 sm:shrink-0 sm:max-w-[45%]">{field.label}</dt>
                      <dd className="min-w-0 font-medium text-slate-900 dark:text-slate-100 sm:text-end wrap-anywhere">{field.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          </div>

          {/* Inconsistencies & Editing Signals */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">Detected Inconsistencies</h3>
              {payload.inconsistencies.length === 0 ? (
                <p className="text-sm text-slate-600 dark:text-slate-400">No structural or field inconsistencies flagged by OCR inspection.</p>
              ) : (
                <div className="space-y-3">
                  {payload.inconsistencies.map((inc, idx) => (
                    <div key={idx} className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#11192C]">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="min-w-0 text-sm font-semibold text-slate-900 dark:text-slate-100">{inc.title}</span>
                        <span className="shrink-0 text-xs font-mono uppercase text-amber-800 dark:text-amber-300 font-semibold">{inc.severity}</span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{inc.description}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">Visual Editing & Forensic Notes</h3>
              {payload.editingIndicators.length > 0 && (
                <ul className="space-y-1.5 mb-3">
                  {payload.editingIndicators.map((ind, idx) => (
                    <li key={idx} className="flex items-start gap-2 text-xs text-red-800 dark:text-red-300">
                      <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                      <span>{ind}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {payload.aiForensicNotes || 'No additional forensic remarks.'}
              </p>
            </div>
          </div>

          {/* Embedded QR Analyses */}
          {payload.qrAnalyses.length > 0 && (
            <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
              <div className="flex items-center gap-2 mb-4">
                <QrCode className="w-4 h-4 text-slate-700 dark:text-slate-300" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Embedded QR Code Analysis ({payload.qrAnalyses.length})
                </h3>
              </div>
              <div className="space-y-4">
                {payload.qrAnalyses.map((qr, idx) => (
                  <UrlReportSection key={idx} report={qr} compact />
                ))}
              </div>
            </div>
          )}

          {/* OCR Extracted Text */}
          <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5 chekueit-print-card">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Extracted OCR Text Layer</h3>
              <button
                type="button"
                onClick={() => setShowOcrText((v) => !v)}
                className="chekueit-no-print print:hidden text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300"
              >
                {showOcrText ? 'Hide OCR Text' : 'View Extracted Text'}
              </button>
            </div>
            {showOcrText && (
              <pre className="mt-3 p-4 bg-slate-50 dark:bg-[#11192C] border border-slate-200 dark:border-slate-800 rounded-md text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap max-h-72 print:max-h-none overflow-y-auto print:overflow-visible">
                {payload.ocrText || 'No text recognized.'}
              </pre>
            )}
          </div>
        </div>
      ) : (
        <UrlReportSection report={payload} record={record} />
      )}

      {/* Evidence-Based Risk Score Breakdown */}
      <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Evidence-Based Risk Score Breakdown</h3>
        </div>
        {/* Phones: stacked rows so nothing is squeezed */}
        <ul className="md:hidden divide-y divide-slate-100 dark:divide-slate-800/70">
          {payload.scoreFactors.length === 0 ? (
            <li className="py-4 px-5 text-xs text-slate-500 dark:text-slate-400 text-center">No risk-increasing factors recorded.</li>
          ) : (
            payload.scoreFactors.map((factor, idx) => (
              <li key={idx} className="px-5 py-3.5 space-y-1.5">
                <div className="flex items-start justify-between gap-3">
                  <span className="min-w-0 text-sm font-medium text-slate-900 dark:text-slate-100">{factor.factor}</span>
                  <span className="shrink-0 font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-slate-100">+{factor.impact}</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                  <span className="text-slate-600 dark:text-slate-400">{factor.category}</span>
                  <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                  <span className="font-mono uppercase text-slate-700 dark:text-slate-300">{factor.severity}</span>
                </div>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">{factor.evidence}</p>
              </li>
            ))
          )}
        </ul>
        <div className="hidden md:block relative overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="bg-slate-50 dark:bg-[#11192C] border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300">
                <th className="py-2.5 px-4">Indicator / Factor</th>
                <th className="py-2.5 px-4">Category</th>
                <th className="py-2.5 px-4">Severity</th>
                <th className="py-2.5 px-4 text-end">Score Impact</th>
                <th className="py-2.5 px-4">Supporting Evidence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
              {payload.scoreFactors.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-4 px-4 text-slate-500 dark:text-slate-400 text-center">
                    No risk-increasing factors recorded.
                  </td>
                </tr>
              ) : (
                payload.scoreFactors.map((factor, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">{factor.factor}</td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-400">{factor.category}</td>
                    <td className="py-3 px-4 font-mono uppercase text-slate-700 dark:text-slate-300">{factor.severity}</td>
                    <td className="py-3 px-4 text-end font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                      +{factor.impact}
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300 max-w-md">{factor.evidence}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

const QR_VERDICT: Record<NonNullable<UrlAnalysisReport['qrVerdict']>, { label: string; text: string; tone: string }> = {
  no_known_threats: {
    label: 'No known threats detected',
    text: 'None of the checks that answered found a threat. That is not a guarantee of safety: confirm the destination is who you expect.',
    tone: 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-900 dark:text-emerald-200',
  },
  suspicious_destination: {
    label: 'Suspicious destination',
    text: 'The checks found warning signs. Do not enter details or pay until you have confirmed it another way.',
    tone: 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200',
  },
  known_malicious: {
    label: 'Known malicious destination',
    text: 'A threat-intelligence source lists this destination as dangerous. Do not open it.',
    tone: 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-900 dark:text-red-200',
  },
  redirect_needs_inspection: {
    label: 'Redirect requires further inspection',
    text: 'The link kept redirecting past the safe inspection limit, so the final destination was not reached. Treat it as unverified.',
    tone: 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200',
  },
  unsupported_payload: {
    label: 'Unsupported QR payload',
    text: 'This code holds content ChekueIT cannot verify against threat sources. Read it carefully before acting on it.',
    tone: 'bg-slate-50 dark:bg-[#11192C] border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-200',
  },
  unable_to_verify: {
    label: 'Unable to verify',
    text: 'Not enough checks could answer to reach a conclusion. Confirm it through an official channel.',
    tone: 'bg-slate-50 dark:bg-[#11192C] border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-200',
  },
};

function QrInsights({ report, showDetails }: { report: UrlAnalysisReport; showDetails: boolean }) {
  const verdict = report.qrVerdict ? QR_VERDICT[report.qrVerdict] : null;
  const details = report.payloadDetails;
  const look = report.forensics.lookalike;
  if (!verdict && !details && !look) return null;
  return (
    <div className="space-y-3">
      {verdict && (
        <div className={`rounded-lg border p-4 ${verdict.tone}`}>
          <div className="text-sm font-semibold">{verdict.label}</div>
          <p className="text-xs mt-1 leading-relaxed opacity-90">{verdict.text}</p>
        </div>
      )}
      {look && (
        <div className="rounded-lg border p-4 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900">
          <div className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4" /> Looks like {look.brand}, but is not its official site
          </div>
          <p className="text-xs mt-1 text-amber-900/90 dark:text-amber-200/90 leading-relaxed wrap-anywhere">{look.evidence}</p>
          <p className="text-xs mt-1 text-amber-900/80 dark:text-amber-200/80">
            This is evidence of imitation, not proof of fraud. Reach {look.brand} only through{' '}
            <span className="font-mono">{look.officialDomains.join(', ')}</span>.
          </p>
        </div>
      )}
      {showDetails && details && details.kind !== 'url' && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1220] p-4">
          <div className="flex items-center gap-2 mb-2">
            <QrCode className="w-4 h-4 text-slate-700 dark:text-slate-300" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">What the code contains: {details.label}</h3>
          </div>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-xs">
            {details.fields.map((f) => (
              <div key={f.label} className="flex justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">{f.label}</dt>
                <dd className="font-medium text-slate-900 dark:text-slate-100 text-end wrap-anywhere">{f.value}</dd>
              </div>
            ))}
          </dl>
          {details.notes.length > 0 && (
            <ul className="mt-3 space-y-1 text-xs text-slate-700 dark:text-slate-300 list-disc ps-4">
              {details.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export function UrlReportSection({ report, record, compact = false }: { report: UrlAnalysisReport; record?: UnifiedVerificationRecord; compact?: boolean }) {
  // An unsigned shared report could be made up, so its "official" link is never shown.
  const trusted = record?.sharedIntegrity !== 'legacy_unverified';
  return (
    <div className="space-y-6">
      {trusted && <LegitimateWebsite destination={destinationOf(report)} />}
      {!compact && <DestinationPanel report={report} isQr={record?.type === 'qr'} shared={Boolean(record?.sharedIntegrity)} />}
      <QrInsights report={report} showDetails={compact} />
      {/* Context & Destination Mismatch Highlight */}
      {report.contextMismatch && (
        <div
          className={`rounded-lg border p-5 ${
            report.contextMismatch.matchAssessment === 'deceptive_mismatch'
              ? 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-900'
              : report.contextMismatch.matchAssessment === 'unverified_mismatch'
              ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-900'
              : 'bg-white dark:bg-[#0B1220] border-slate-200 dark:border-slate-800'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">QR Context & Destination Mismatch Analysis</h3>
            <span className="text-xs font-mono font-semibold uppercase text-slate-800 dark:text-slate-200">
              {report.contextMismatch.matchAssessment.replace('_', ' ')}
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs mb-2">
            <div>
              <span className="text-slate-500 dark:text-slate-400">Intended Purpose: </span>
              <span className="font-medium text-slate-900 dark:text-slate-100">{report.contextMismatch.intendedPurpose}</span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400">Expected Domain: </span>
              <span className="font-mono text-slate-900 dark:text-slate-100 wrap-anywhere">{report.contextMismatch.expectedDomain || 'Not specified'}</span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400">Actual Destination: </span>
              <span className="font-mono text-slate-900 dark:text-slate-100 wrap-anywhere">{report.contextMismatch.destinationDomain}</span>
            </div>
          </div>
          <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">{cleanStoredText(report.contextMismatch.explanation)}</p>
        </div>
      )}

      {!compact && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Destination & Forensics */}
          <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-slate-700 dark:text-slate-300" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">URL & Domain Forensics</h3>
            </div>
            <dl className="space-y-2 text-xs">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Input Payload</dt>
                <dd className="font-mono text-slate-900 dark:text-slate-100 wrap-anywhere mt-0.5">{report.inputUrl}</dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Final Destination</dt>
                <dd className="font-mono text-slate-900 dark:text-slate-100 wrap-anywhere mt-0.5">{report.finalUrl}</dd>
              </div>
              <div className="flex justify-between gap-3 pt-1">
                <dt className="text-slate-500 dark:text-slate-400">Domain Age (RDAP)</dt>
                <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {report.forensics.domainAgeDays !== null && report.forensics.domainAgeDays !== undefined
                    ? `${report.forensics.domainAgeDays} days`
                    : 'Unavailable'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">Punycode / Homograph</dt>
                <dd className="font-medium text-slate-900 dark:text-slate-100">
                  {report.forensics.hasPunycode || report.forensics.hasUnicodeHomoglyph ? 'Detected' : 'None'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">URL Shortener</dt>
                <dd className="font-medium text-slate-900 dark:text-slate-100">{report.forensics.isShortener ? 'Yes' : 'No'}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">Password Input Observed</dt>
                <dd className="font-medium text-slate-900 dark:text-slate-100">{report.forensics.hasPasswordField ? 'Yes' : 'No'}</dd>
              </div>
            </dl>
          </div>

          {/* TLS & Redirect Chain */}
          <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-slate-700 dark:text-slate-300" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">TLS & Redirect Chain</h3>
            </div>
            <div className="text-xs space-y-2">
              <div className="p-2.5 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#11192C]">
                <div className="font-medium text-slate-900 dark:text-slate-100">
                  {report.tls.checked
                    ? report.tls.valid
                      ? `Valid TLS (${report.tls.protocol || 'HTTPS'})`
                      : `Connection warning: ${report.tls.error ? (report.tls.error.startsWith('TLS connection failed') ? 'a secure connection could not be made, or the certificate is not trusted.' : cleanStoredText(report.tls.error)) : 'not trusted'}`
                    : 'TLS Not Applicable'}
                </div>
                {report.tls.issuer && (
                  <div className="text-slate-600 dark:text-slate-400 mt-0.5">
                    Issuer: {report.tls.issuer}
                    {report.tls.daysRemaining !== undefined ? ` · ${report.tls.daysRemaining}d remaining` : ''}
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="text-slate-500 dark:text-slate-400 font-medium">Redirect Hops ({report.redirectChain.length})</div>
                {report.redirectChain.length === 0 ? (
                  <p className="text-slate-500 dark:text-slate-400">{report.ssrfReason || 'No HTTP hops executed.'}</p>
                ) : (
                  report.redirectChain.map((hop) => (
                    <div key={hop.step} className="flex items-center justify-between gap-2 p-2 rounded bg-slate-50 dark:bg-[#11192C] border border-slate-200 dark:border-slate-800">
                      <span className="font-mono truncate text-slate-800 dark:text-slate-200">
                        {hop.step}. {hop.host}
                      </span>
                      <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400 shrink-0">
                        HTTP {hop.statusCode || 'ERR'}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Threat Intelligence Providers */}
          <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Threat Intelligence Providers</h3>
            {report.threatIntel.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">External provider queries skipped for non-HTTP or blocked destination.</p>
            ) : (
              <div className="space-y-2.5 text-xs">
                {report.threatIntel.map((ti, idx) => (
                  <div key={idx} className="p-2.5 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#11192C]">
                    <div className="flex items-center justify-between gap-2 mb-0.5">
                      <span className="min-w-0 font-semibold text-slate-900 dark:text-slate-100">{ti.provider}</span>
                      <span
                        className={`shrink-0 font-semibold ${
                          ti.status === 'malicious'
                            ? 'text-red-700 dark:text-red-400'
                            : ti.status === 'suspicious'
                            ? 'text-amber-700 dark:text-amber-400'
                            : ti.status === 'clean'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {INTEL_STATUS_LABEL[ti.status] ?? ti.status}
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-400 leading-snug">{cleanStoredText(ti.details)}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {compact && (
        <div className="p-3 bg-slate-50 dark:bg-[#11192C] border border-slate-200 dark:border-slate-800 rounded-md flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="min-w-0">
            <div className="font-mono text-slate-900 dark:text-slate-100 break-all">{report.inputUrl}</div>
            <div className="text-slate-600 dark:text-slate-400 mt-0.5">{report.summary}</div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <VerificationStatusBadge status={report.verificationStatus} />
            <RiskScorePill score={report.riskScore} classification={report.riskClassification} />
          </div>
        </div>
      )}
    </div>
  );
}
