import { jsPDF } from 'jspdf';
import JSZip from 'jszip';
import type {
  DocumentAnalysisReport,
  UnifiedVerificationRecord,
  UrlAnalysisReport,
} from '../types/security';
import { cleanStoredText } from './labels';

const INTEL_LABEL: Record<string, string> = {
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

export function buildVerificationReportPdfDoc(record: UnifiedVerificationRecord): jsPDF {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 44;
  const maxLineWidth = pageWidth - margin * 2;
  let y = 48;

  const ensureSpace = (neededHeight: number) => {
    if (y + neededHeight > pageHeight - 48) {
      doc.addPage();
      y = 48;
    }
  };

  const addSectionHeading = (title: string) => {
    ensureSpace(28);
    y += 8;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(title, margin, y);
    y += 5;
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, y, pageWidth - margin, y);
    y += 14;
  };

  const addWrappedText = (text: string, fontSize = 9.5, isMono = false, color: [number, number, number] = [51, 65, 85]) => {
    doc.setFont(isMono ? 'courier' : 'helvetica', 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(color[0], color[1], color[2]);
    const lines = doc.splitTextToSize(text, maxLineWidth) as string[];
    const lineHeight = fontSize * 1.4;
    for (const line of lines) {
      ensureSpace(lineHeight + 4);
      doc.text(line, margin, y);
      y += lineHeight;
    }
  };

  const addKeyValue = (label: string, value: string, isMonoValue = false) => {
    const labelText = `${label}: `;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(71, 85, 105);
    const labelWidth = doc.getTextWidth(labelText);

    doc.setFont(isMonoValue ? 'courier' : 'helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    const valueLines = doc.splitTextToSize(value, Math.max(120, maxLineWidth - labelWidth)) as string[];
    const lineHeight = 13.5;
    ensureSpace(valueLines.length * lineHeight + 4);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(71, 85, 105);
    doc.text(labelText, margin, y);

    doc.setFont(isMonoValue ? 'courier' : 'helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    valueLines.forEach((line, index) => {
      doc.text(line, margin + (index === 0 ? labelWidth : 0), y);
      y += lineHeight;
    });
    y += 2;
  };

  // Header Banner
  doc.setFillColor(11, 18, 32);
  doc.rect(0, 0, pageWidth, 68, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(255, 255, 255);
  doc.text('ChekueIT Security Verification Report', margin, 32);
  doc.setFont('courier', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(148, 163, 184);
  doc.text(
    `Ref: ${record.referenceId}  |  Type: ${record.type.toUpperCase()}  |  Generated: ${new Date(record.createdAtIso).toUTCString()}`,
    margin,
    50
  );

  y = 92;

  // Overview
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  const titleLines = doc.splitTextToSize(record.subjectTitle, maxLineWidth) as string[];
  for (const line of titleLines) {
    doc.text(line, margin, y);
    y += 17;
  }
  y += 4;

  addKeyValue('Verification Status', record.verificationStatus, true);
  addKeyValue('Risk Assessment', `${record.riskScore}/100 (${record.riskClassification})`, true);
  addWrappedText(record.summary, 10, false, [51, 65, 85]);
  y += 4;
  const warn = (text: string) => addWrappedText(text, 10, false, [185, 28, 28]);
  if (record.sharedIntegrity === 'legacy_unverified') warn('Integrity not verifiable: this report was shared before ChekueIT signed its reports. Do not rely on its verdict.');
  if (record.sharedUpdate === 'issuer_revoked') warn('The issuer has revoked this document since this report was made. Do not rely on the result below.');
  if (record.sharedUpdate === 'confirmed_scam') warn('This website has been confirmed as a scam since this report was made. Do not rely on the result below.');

  const payload = record.reportPayload;

  // Recommended Actions
  addSectionHeading('Recommended Actions');
  if (payload.recommendedActions.length === 0) {
    addWrappedText('No specific actions recorded.');
  } else {
    payload.recommendedActions.forEach((action, idx) => {
      addWrappedText(`${idx + 1}. ${action}`);
      y += 2;
    });
  }

  // Type-Specific Details
  if (isDocumentReport(payload)) {
    addSectionHeading('Document Cryptographic & Forensic Metadata');
    addKeyValue('File Name', payload.fileName);
    addKeyValue('Detected Category', payload.detectedCategory);
    addKeyValue('MIME Type & Size', `${payload.mimeType} (${(payload.fileSizeBytes / 1024).toFixed(1)} KB, ${payload.pageCount} page(s))`);
    addKeyValue('SHA-256 Fingerprint', payload.sha256Hash, true);
    addKeyValue(
      'Authoritative Match',
      payload.authoritativeMatch.matched
        ? `Matched (${payload.authoritativeMatch.status?.toUpperCase()}) · ${payload.authoritativeMatch.organizationName || 'Registered Org'} · Ref ${payload.authoritativeMatch.referenceNumber || 'N/A'}`
        : 'No authoritative registry match found'
    );
    if (payload.inputBinding) {
      addKeyValue('What was analysed', payload.inputBinding === 'exact_file' ? 'The fingerprinted file itself.' : 'Pages rendered from this PDF in the submitter’s browser. The fingerprint is of the original file.');
    }
    const issuer = payload.issuerVerification;
    if (issuer) {
      addKeyValue('Issuer Check', issuer.headline);
      addWrappedText(issuer.explanation);
    }
    addKeyValue('Duplicate Check', payload.duplicateIndicator.details);

    if (payload.extractedFields.length > 0) {
      addSectionHeading('Extracted Document Fields');
      payload.extractedFields.forEach((f) => {
        addKeyValue(f.label, `${f.value} (${f.confidence} confidence)`);
      });
    }

    const second = payload.documentIntelligence;
    if (second) {
      addSectionHeading(`Second Reading by ${second.provider}`);
      second.fields.forEach((f) => addKeyValue(f.label, f.value));
      second.signals.forEach((s) => addWrappedText(`${s.title}: ${s.detail}`));
      second.limitations.forEach((l) => addWrappedText(l));
      y += 2;
    }

    if (payload.inconsistencies.length > 0) {
      addSectionHeading('Detected Inconsistencies');
      payload.inconsistencies.forEach((inc) => {
        addWrappedText(`[${inc.severity.toUpperCase()}] ${inc.title}: ${inc.description}`);
        y += 2;
      });
    }

    if (payload.editingIndicators.length > 0 || payload.aiForensicNotes) {
      addSectionHeading('Visual Editing & Forensic Notes');
      payload.editingIndicators.forEach((ind) => {
        addWrappedText(`• ${ind}`);
      });
      if (payload.aiForensicNotes) {
        addWrappedText(payload.aiForensicNotes);
      }
    }

    if (payload.qrAnalyses.length > 0) {
      addSectionHeading(`Embedded QR Code Analyses (${payload.qrAnalyses.length})`);
      payload.qrAnalyses.forEach((qr, idx) => {
        addWrappedText(
          `${idx + 1}. ${qr.inputUrl} -> ${qr.destinationDomain} | ${qr.verificationStatus} (${qr.riskScore}/100)`,
          9,
          true
        );
        addWrappedText(`   ${qr.summary}`);
        y += 2;
      });
    }
  } else {
    addSectionHeading('URL & Domain Security Forensics');
    addKeyValue('Input URL / Payload', payload.inputUrl, true);
    addKeyValue('Final Destination', payload.finalUrl, true);
    addKeyValue('Destination Domain', payload.destinationDomain, true);
    addKeyValue(
      'TLS Certificate',
      payload.tls.checked
        ? payload.tls.valid
          ? `Valid (${payload.tls.protocol || 'HTTPS'}) · Issuer: ${payload.tls.issuer || 'Unknown'}`
          : `Not trusted: ${payload.tls.error ? cleanStoredText(payload.tls.error) : 'the certificate could not be verified'}`
        : 'Not checked / Not applicable'
    );
    addKeyValue(
      'Domain Age (RDAP)',
      payload.forensics.domainAgeDays !== null && payload.forensics.domainAgeDays !== undefined
        ? `${payload.forensics.domainAgeDays} days`
        : 'Unavailable'
    );
    addKeyValue(
      'Punycode / Homograph',
      payload.forensics.hasPunycode || payload.forensics.hasUnicodeHomoglyph ? 'Detected' : 'None'
    );

    if (payload.contextMismatch) {
      addSectionHeading('QR Context & Destination Mismatch');
      addKeyValue('Intended Purpose', payload.contextMismatch.intendedPurpose);
      addKeyValue('Expected Domain', payload.contextMismatch.expectedDomain || 'Not specified', true);
      addKeyValue('Assessment', payload.contextMismatch.matchAssessment.replace('_', ' ').toUpperCase(), true);
      addWrappedText(cleanStoredText(payload.contextMismatch.explanation));
    }

    if (payload.redirectChain.length > 0) {
      addSectionHeading('Redirect Hop Chain');
      payload.redirectChain.forEach((hop) => {
        addWrappedText(`${hop.step}. [HTTP ${hop.statusCode || 'ERR'}] ${hop.url}`, 8.5, true);
      });
    }

    if (payload.threatIntel.length > 0) {
      addSectionHeading('Threat Intelligence Providers');
      payload.threatIntel.forEach((ti) => {
        addWrappedText(`${ti.provider} (${INTEL_LABEL[ti.status] ?? ti.status}, ${new Date(ti.checkedAt).toUTCString()}): ${cleanStoredText(ti.details)}`);
        y += 2;
      });
    }
  }

  // Score Breakdown
  addSectionHeading('Evidence-Based Risk Score Breakdown');
  if (payload.scoreFactors.length === 0) {
    addWrappedText('No risk-increasing factors recorded.');
  } else {
    payload.scoreFactors.forEach((factor) => {
      addWrappedText(
        `+${factor.impact} pts [${factor.severity.toUpperCase()} · ${factor.category}] ${factor.factor}`,
        9.5,
        false,
        [15, 23, 42]
      );
      addWrappedText(`   Evidence: ${factor.evidence}`, 9);
      y += 3;
    });
  }

  // What a clean result does not say, so the PDF never claims more than the page.
  const limits = isDocumentReport(payload)
    ? [...(payload.limitations ?? []), ...(payload.issuerVerification?.notVerified ?? [])]
    : (payload.destination?.limitations ?? []);
  if (limits.length > 0) {
    addSectionHeading('What this check could not confirm');
    Array.from(new Set(limits)).forEach((l) => addWrappedText(`• ${l}`));
  }

  // Footer on each page
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `ChekueIT Digital Trust & Verification Platform  ·  ${record.referenceId}  ·  Page ${i} of ${pageCount}`,
      margin,
      pageHeight - 24
    );
  }

  return doc;
}

export function exportVerificationReportToPdf(record: UnifiedVerificationRecord): void {
  const doc = buildVerificationReportPdfDoc(record);
  doc.save(`${record.referenceId}-report.pdf`);
}

function sanitizeZipFilenamePart(value: string): string {
  return value
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
}

export async function exportBulkVerificationReportsZip(
  records: UnifiedVerificationRecord[],
  onProgress?: (completed: number, total: number) => void
): Promise<void> {
  if (records.length === 0) return;

  const zip = new JSZip();
  const usedFilenames = new Set<string>();

  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    const doc = buildVerificationReportPdfDoc(rec);
    const pdfBuffer = doc.output('arraybuffer');

    const safeRef = sanitizeZipFilenamePart(rec.referenceId || rec.id) || `report-${i + 1}`;
    const safeTitle = sanitizeZipFilenamePart(rec.subjectTitle || rec.type);
    const baseName = safeTitle ? `${safeRef}-${safeTitle}` : safeRef;
    let fileName = `${baseName}.pdf`;
    let suffix = 2;
    while (usedFilenames.has(fileName.toLowerCase())) {
      fileName = `${baseName}-${suffix}.pdf`;
      suffix += 1;
    }
    usedFilenames.add(fileName.toLowerCase());

    zip.file(fileName, pdfBuffer);
    onProgress?.(i + 1, records.length);
  }

  const zipBlob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const url = URL.createObjectURL(zipBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `chekueit-reports-bulk-${new Date().toISOString().slice(0, 10)}.zip`;
  a.click();
  URL.revokeObjectURL(url);
}

